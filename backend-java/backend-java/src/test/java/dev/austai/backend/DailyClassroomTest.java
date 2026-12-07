package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import dev.austai.backend.academic.adapter.AcademicClassroomAdapter;
import dev.austai.backend.academic.client.AcademicClassroomClient;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.*;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.classroom.config.ClassroomTimetable;
import dev.austai.backend.classroom.dto.RoomOccupancyResponse;
import dev.austai.backend.classroom.model.UnitAvailabilityQuery;
import dev.austai.backend.classroom.service.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.time.*;
import java.util.List;

class DailyClassroomTest {
    final LocalDate date = LocalDate.of(2026, 11, 17);
    final Instant now = Instant.parse("2026-11-17T05:00:00Z");
    final AcademicClassroomAdapter adapter = new AcademicClassroomAdapter();
    final ClassroomAvailabilityService calculator = new ClassroomAvailabilityService();

    /**
     * @param start optional first unit
     * @param end optional last unit
     * @return default test query
     */
    UnitAvailabilityQuery query(Integer start, Integer end) {
        return new UnitAvailabilityQuery(
                "building-id-different-from-21", date, start, end, null, null, null);
    }

    /**
     * @param source decoded fixture
     * @param query validated filters
     * @return calculated response
     * @throws Exception config read failure
     */
    RoomOccupancyResponse result(JsonNode source, UnitAvailabilityQuery query) throws Exception {
        return calculator.calculateUnits(
                adapter.dailyOccupancy(source, date), query, ClassroomFixtures.timetable(), now);
    }

    /**
     * Parses the supplied example and a clearly synthetic 63-room/5-floor batch.
     *
     * @throws Exception fixture failure
     */
    @Test
    void parsesExampleAndSyntheticBatchWithoutConflatingCodes() throws Exception {
        var data = result(ClassroomFixtures.example(), query(null, null));
        var room = data.rooms().getFirst().room();
        assertEquals("521", room.id());
        assertEquals("046101", room.code());
        assertEquals("21", room.buildingCode());
        assertEquals("building-id-different-from-21", data.buildingId());
        assertEquals("明理南楼", data.buildingName());
        assertEquals(89, room.capacity());
        assertEquals("1", room.floor());
        assertEquals("多媒体教室", room.type());
        assertEquals("4", room.campusCode());
        assertEquals(now, data.queriedAt());
        assertEquals("SCHOOL_REPORTED_ONLY", data.coverage());
        var batch = adapter.dailyOccupancy(ClassroomFixtures.syntheticBatch(), date);
        assertEquals(63, batch.rooms().size());
        assertEquals(
                5, batch.rooms().stream().map(DailyRoomOccupancy.Room::floor).distinct().count());
        assertTrue(
                batch.rooms().stream().allMatch(roomItem -> roomItem.occupyUnits().length() == 12));
    }

    /**
     * @param start first one-based unit
     * @param end last inclusive unit
     * @param free expected candidate
     * @throws Exception fixture failure
     */
    @ParameterizedTest
    @CsvSource({
        "5,6,true",
        "5,7,false",
        "9,9,true",
        "1,4,false",
        "1,1,false",
        "12,12,false",
        "6,6,true"
    })
    void inclusiveRanges(int start, int end, boolean free) throws Exception {
        var response = result(ClassroomFixtures.example(), query(start, end));
        assertEquals(free ? 1 : 0, response.rooms().size());
        assertTrue(response.unknownRooms().isEmpty());
        if (free) {
            assertEquals(
                    RoomOccupancyResponse.Status.AVAILABLE, response.rooms().getFirst().status());
        }
    }

    /**
     * Checks all-day, all occupied, individual slots and exact configured times.
     *
     * @throws Exception fixture failure
     */
    @Test
    void allDayAndTimes() throws Exception {
        var source = ClassroomFixtures.example();
        var response = result(source, query(null, null));
        var mixed = response.rooms().getFirst();
        assertEquals(RoomOccupancyResponse.Status.MIXED, mixed.status());
        assertEquals(
                List.of(5, 6, 9),
                mixed.freeUnits().stream().map(RoomOccupancyResponse.UnitState::unit).toList());
        assertEquals(LocalTime.of(14, 0), mixed.freeUnits().getFirst().start());
        assertEquals(LocalTime.of(15, 40), mixed.freeUnits().get(1).end());
        assertEquals(LocalTime.of(8, 0), mixed.units().getFirst().start());
        assertEquals(LocalTime.of(21, 55), mixed.units().getLast().end());
        var room = (ObjectNode) source.get(0).get("rooms").get(0);
        room.put("occupy_units", "000000000000");
        assertEquals(
                RoomOccupancyResponse.Status.AVAILABLE,
                result(source, query(null, null)).rooms().getFirst().status());
        assertEquals(12, result(source, query(1, 12)).rooms().getFirst().freeUnits().size());
        room.put("occupy_units", "111111111111");
        assertEquals(
                RoomOccupancyResponse.Status.OCCUPIED,
                result(source, query(null, null)).rooms().getFirst().status());
        assertTrue(result(source, query(1, 12)).rooms().isEmpty());
        assertEquals(9, query(9, null).endUnit());
    }

    /** Invalid ranges fail before school requests. */
    @Test
    void invalidRangesAndMetadata() {
        for (int[] range : new int[][] {{0, 1}, {1, 13}, {7, 5}, {-1, 3}, {13, 13}}) {
            assertThrows(IllegalArgumentException.class, () -> query(range[0], range[1]));
        }
        assertThrows(IllegalArgumentException.class, () -> query(null, 6));
        assertThrows(
                IllegalArgumentException.class,
                () -> new UnitAvailabilityQuery("", date, null, null, null, null, null));
        assertThrows(
                IllegalArgumentException.class,
                () -> new UnitAvailabilityQuery("B", null, null, null, null, null, null));
        assertThrows(
                IllegalArgumentException.class,
                () -> new UnitAvailabilityQuery("B", date, null, null, null, -1, null));
    }

    /**
     * Invalid/missing bitmaps cannot yield any free unit or candidate.
     *
     * @throws Exception fixture failure
     */
    @Test
    void invalidBitmapsRemainUnknown() throws Exception {
        for (String value :
                new String[] {
                    null, "", "00000000000", "0000000000000", "000000X00000", " 00000000000"
                }) {
            JsonNode source = ClassroomFixtures.example();
            var room = (ObjectNode) source.get(0).get("rooms").get(0);
            if (value == null) {
                room.remove("occupy_units");
            } else {
                room.put("occupy_units", value);
            }
            var result = result(source, query(5, 6));
            assertTrue(result.rooms().isEmpty());
            assertEquals(
                    RoomOccupancyResponse.Status.UNKNOWN,
                    result.unknownRooms().getFirst().status());
            assertTrue(result.unknownRooms().getFirst().freeUnits().isEmpty());
        }
        JsonNode source = ClassroomFixtures.example();
        ((ObjectNode) source.get(0).get("rooms").get(0)).putNull("occupy_units");
        assertEquals(
                DailyRoomOccupancy.EncodingStatus.MISSING,
                result(source, query(5, 6)).unknownRooms().getFirst().room().encodingStatus());
    }

    /**
     * Date mismatch, unit-count changes and missing source identity fail closed.
     *
     * @throws Exception fixture failure
     */
    @Test
    void sourceStructuralBoundaries() throws Exception {
        for (String key : List.of("date", "max_unit", "rooms")) {
            JsonNode source = ClassroomFixtures.example();
            ((ObjectNode) source.get(0)).remove(key);
            assertEquals(
                    "CLASSROOM_RESPONSE_INVALID",
                    assertThrows(AcademicFailure.class, () -> adapter.dailyOccupancy(source, date))
                            .code());
        }
        JsonNode source = ClassroomFixtures.example();
        ((ObjectNode) source.get(0)).put("max_unit", 13);
        assertThrows(AcademicFailure.class, () -> adapter.dailyOccupancy(source, date));
        assertThrows(
                AcademicFailure.class,
                () -> adapter.dailyOccupancy(ClassroomFixtures.example(), date.plusDays(1)));
        assertThrows(
                AcademicFailure.class,
                () -> adapter.dailyOccupancy(AcademicFixtures.JSON.createObjectNode(), date));
    }

    /**
     * Empty is successful, and metadata filters never guess missing capacity/floor/type.
     *
     * @throws Exception fixture failure
     */
    @Test
    void emptyAndFilters() throws Exception {
        var empty = result(AcademicFixtures.JSON.createArrayNode(), query(5, 6));
        assertEquals("EMPTY", empty.dataStatus());
        assertTrue(empty.rooms().isEmpty());
        assertNull(empty.maxUnit());
        JsonNode source = ClassroomFixtures.example();
        var match = new UnitAvailabilityQuery("B", date, 5, 6, "1", 89, "多媒体教室");
        assertEquals(1, result(source, match).rooms().size());
        assertTrue(
                result(source, new UnitAvailabilityQuery("B", date, 5, 6, "2", null, null))
                        .rooms()
                        .isEmpty());
        assertTrue(
                result(source, new UnitAvailabilityQuery("B", date, 5, 6, null, 90, null))
                        .rooms()
                        .isEmpty());
        assertTrue(
                result(source, new UnitAvailabilityQuery("B", date, 5, 6, null, null, "other"))
                        .rooms()
                        .isEmpty());
        ((ObjectNode) source.get(0).get("rooms").get(0)).remove("room_capacity");
        assertTrue(result(source, match).rooms().isEmpty());
        assertEquals(1, result(source, match).excludedUnknownMetadata());
        assertEquals(1, result(source, query(5, 6)).rooms().size());
    }

    /**
     * Unverified semantics never produce AVAILABLE; unverified times are never fabricated.
     *
     * @throws Exception fixture failure
     */
    @Test
    void unverifiedSemanticsAndConfig() throws Exception {
        var day = adapter.dailyOccupancy(ClassroomFixtures.example(), date);
        var response =
                calculator.calculateUnits(
                        day, query(5, 6), ClassroomFixtures.timetable(false, true, "0"), now);
        assertTrue(response.rooms().isEmpty());
        assertTrue(
                response.unknownRooms().getFirst().units().stream()
                        .allMatch(unit -> unit.status() == RoomOccupancyResponse.Status.UNKNOWN));
        response =
                calculator.calculateUnits(
                        day, query(5, 6), ClassroomFixtures.timetable(true, false, "0"), now);
        assertNull(response.rooms().getFirst().units().getFirst().start());
        assertFalse(response.timeMappingVerified());
        assertTrue(
                calculator
                        .calculateUnits(
                                day, query(5, 6), ClassroomFixtures.timetable(true, true, "1"), now)
                        .rooms()
                        .isEmpty());
        assertThrows(
                IllegalArgumentException.class,
                () -> new ClassroomTimetable("08:00-09:00", "0", true, true, "Asia/Shanghai"));
        assertThrows(
                IllegalArgumentException.class, () -> ClassroomFixtures.timetable(true, true, "x"));
    }

    /**
     * Requeries every date with the current session; failures propagate and rejected credentials
     * clear.
     *
     * @throws Exception fixture failure
     */
    @Test
    void serviceFreshnessAndFailures() throws Exception {
        var sessions = mock(AcademicSessionService.class);
        var client = mock(AcademicClassroomClient.class);
        var school =
                new AcademicSession(
                        "s",
                        "n",
                        "owner",
                        "test-token",
                        "test-secret",
                        List.of(),
                        now.plusSeconds(60));
        when(sessions.require(null)).thenReturn(school);
        when(client.dailyOccupancy(same(school), anyString(), any()))
                .thenReturn(ClassroomFixtures.example());
        var service =
                new ClassroomService(
                        sessions,
                        client,
                        adapter,
                        calculator,
                        ClassroomFixtures.timetable(),
                        Clock.fixed(now, ZoneOffset.UTC));
        assertEquals(1, service.dailyOccupancy(null, query(5, 6)).rooms().size());
        JsonNode tomorrow = ClassroomFixtures.example();
        ((ObjectNode) tomorrow.get(0)).put("date", date.plusDays(1).toString());
        when(client.dailyOccupancy(same(school), anyString(), eq(date.plusDays(1))))
                .thenReturn(tomorrow);
        var query = new UnitAvailabilityQuery("B", date.plusDays(1), 5, 6, null, null, null);
        assertEquals(date.plusDays(1), service.dailyOccupancy(null, query).date());
        verify(client).dailyOccupancy(school, "B", date.plusDays(1));
        doThrow(new AcademicFailure("SCHOOL_TIMEOUT"))
                .when(client)
                .dailyOccupancy(same(school), anyString(), any());
        assertEquals(
                "SCHOOL_TIMEOUT",
                assertThrows(AcademicFailure.class, () -> service.dailyOccupancy(null, query))
                        .code());
        doThrow(new AcademicFailure("SCHOOL_SESSION_REJECTED"))
                .when(client)
                .dailyOccupancy(same(school), anyString(), any());
        assertEquals(
                "SCHOOL_REAUTHENTICATION_REQUIRED",
                assertThrows(AcademicFailure.class, () -> service.dailyOccupancy(null, query))
                        .code());
        verify(sessions).clear((jakarta.servlet.http.HttpServletRequest) null);
    }
}
