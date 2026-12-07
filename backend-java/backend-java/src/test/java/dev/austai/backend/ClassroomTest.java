package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import dev.austai.backend.academic.adapter.*;
import dev.austai.backend.academic.client.*;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.*;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.classroom.model.*;
import dev.austai.backend.classroom.service.*;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;

import java.time.*;
import java.util.*;

/** Synthetic internal-contract tests. None of these field names assert a school response schema. */
class ClassroomTest {
    final LocalDateTime start = LocalDateTime.of(2026, 11, 17, 8, 0);
    final List<AcademicRoom> rooms = List.of(new AcademicRoom("R1", "Demo room", "B1"));

    /**
     * @param complete whether all coverage evidence is present
     * @return synthetic coverage
     */
    AvailabilityEvidence evidence(boolean complete) {
        return new AvailabilityEvidence(
                complete,
                complete,
                complete,
                complete,
                complete,
                complete,
                start,
                start.plusHours(4));
    }

    /** Parses only AUST's deliberately synthetic fixture, never a purported upstream sample. */
    static class DemoDecoder implements ClassroomResponseDecoder {
        /**
         * @param data internal fixture
         * @return building models
         */
        public List<AcademicBuilding> buildings(JsonNode data) {
            var rows = new ArrayList<AcademicBuilding>();
            for (var row : data.get("demoBuildings")) {
                rows.add(new AcademicBuilding(value(row, "id"), value(row, "name")));
            }
            return rows;
        }

        /**
         * @param data internal fixture
         * @return room models
         */
        public List<AcademicRoom> rooms(JsonNode data) {
            var rows = new ArrayList<AcademicRoom>();
            for (var row : data.get("demoRooms")) {
                rows.add(
                        new AcademicRoom(
                                value(row, "id"), value(row, "name"), value(row, "buildingId")));
            }
            return rows;
        }

        /**
         * @param data internal fixture
         * @return normalized page
         */
        public OccupancyPage occupancy(JsonNode data) {
            var rows = new ArrayList<RoomOccupancy>();
            for (var row : data.get("demoOccupancy")) {
                rows.add(
                        new RoomOccupancy(
                                value(row, "roomId"),
                                LocalDateTime.parse(value(row, "start")),
                                LocalDateTime.parse(value(row, "end"))));
            }
            return new OccupancyPage(
                    data.get("demoPage").intValue(),
                    data.get("demoSize").intValue(),
                    data.get("demoTotal").longValue(),
                    data.get("demoHasNext").booleanValue(),
                    rows);
        }

        /**
         * @param node fixture object
         * @param key synthetic key
         * @return optional text
         */
        static String value(JsonNode node, String key) {
            return node.has(key) ? node.get(key).asString() : null;
        }
    }

    /**
     * @return explicit synthetic fixture
     * @throws Exception fixture read failure
     */
    JsonNode fixture() throws Exception {
        try (var stream = getClass().getResourceAsStream("/classroom/aust-model.synthetic.json")) {
            return AcademicFixtures.JSON.readTree(stream);
        }
    }

    /**
     * Checks building, room, occupancy mapping plus pagination using explicitly synthetic data.
     *
     * @throws Exception fixture failure
     */
    @Test
    void parsesInternalFixture() throws Exception {
        var adapter = new AcademicClassroomAdapter(new DemoDecoder());
        var fixture = fixture();
        assertEquals("B1", adapter.buildings(fixture).getFirst().id());
        assertEquals("B1", adapter.rooms(fixture).getFirst().buildingId());
        assertEquals("R1", adapter.occupancy(fixture, 1, 2).items().getFirst().roomId());
        assertThrows(AcademicFailure.class, () -> adapter.occupancy(fixture, 2, 2));
        ((tools.jackson.databind.node.ObjectNode) fixture.get("demoRooms").get(0))
                .remove("buildingId");
        assertEquals(
                "CLASSROOM_RESPONSE_INVALID",
                assertThrows(AcademicFailure.class, () -> adapter.rooms(fixture)).code());
    }

    /** Proves no accidental free verdict from empty, partial, or unverified data. */
    @Test
    void uncertaintyAndBoundaryRules() {
        var engine = new ClassroomAvailabilityService();
        assertEquals(
                ClassroomAvailabilityService.Status.UNKNOWN,
                engine.calculate(rooms, List.of(), start, start.plusHours(1), evidence(false))
                        .getFirst()
                        .status());
        assertEquals(
                ClassroomAvailabilityService.Status.AVAILABLE,
                engine.calculate(rooms, List.of(), start, start.plusHours(1), evidence(true))
                        .getFirst()
                        .status());
        var clash = List.of(new RoomOccupancy("R1", start.plusMinutes(30), start.plusHours(2)));
        assertEquals(
                ClassroomAvailabilityService.Status.OCCUPIED,
                engine.calculate(rooms, clash, start, start.plusHours(1), evidence(false))
                        .getFirst()
                        .status());
        var adjacent = List.of(new RoomOccupancy("R1", start.minusHours(1), start));
        assertEquals(
                ClassroomAvailabilityService.Status.AVAILABLE,
                engine.calculate(rooms, adjacent, start, start.plusHours(1), evidence(true))
                        .getFirst()
                        .status());
        var noExams =
                new AvailabilityEvidence(
                        true, true, true, false, true, true, start, start.plusHours(2));
        assertEquals(
                ClassroomAvailabilityService.Status.UNKNOWN,
                engine.calculate(rooms, List.of(), start, start.plusHours(1), noExams)
                        .getFirst()
                        .status());
        assertEquals(
                ClassroomAvailabilityService.Status.UNKNOWN,
                engine.calculate(rooms, List.of(), start, start.plusHours(5), evidence(true))
                        .getFirst()
                        .status());
        assertTrue(
                engine.calculate(List.of(), List.of(), start, start.plusHours(1), evidence(false))
                        .isEmpty());
    }

    /** Rejects invalid intervals, incomplete dates and excessive pagination. */
    @Test
    void validatesInput() {
        var engine = new ClassroomAvailabilityService();
        assertThrows(
                IllegalArgumentException.class,
                () -> engine.calculate(rooms, List.of(), start, start, evidence(true)));
        assertThrows(
                IllegalArgumentException.class,
                () -> engine.calculate(rooms, List.of(), start, start.plusDays(2), evidence(true)));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        engine.calculate(
                                rooms,
                                List.of(),
                                start.plusSeconds(1),
                                start.plusHours(1),
                                evidence(true)));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        new ClassroomQuery(
                                start.toLocalDate(),
                                start.toLocalDate().minusDays(1),
                                null,
                                null,
                                null,
                                1,
                                10));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        new ClassroomQuery(
                                start.toLocalDate(),
                                start.toLocalDate(),
                                null,
                                null,
                                null,
                                0,
                                101));
        assertEquals(
                "CLASSROOM_CONTRACT_UNVERIFIED",
                assertThrows(
                                AcademicFailure.class,
                                () -> new AcademicClassroomAdapter().requireContract())
                        .code());
    }

    /** Collects pages, rejects count drift/repeated pages and never accepts a partial scan. */
    @Test
    void paginationAndSafetyBound() {
        var service = mock(ClassroomService.class, CALLS_REAL_METHODS);
        var query =
                new ClassroomQuery(
                        start.toLocalDate(), start.toLocalDate(), null, null, null, 1, 1);
        var a = new RoomOccupancy("R1", start, start.plusHours(1));
        var b = new RoomOccupancy("R1", start.plusHours(1), start.plusHours(2));
        doReturn(
                        new OccupancyPage(1, 1, 2, true, List.of(a)),
                        new OccupancyPage(2, 1, 2, false, List.of(b)))
                .when(service)
                .occupancy(isNull(), any());
        assertEquals(2, service.allOccupancy(null, query).size());
        doReturn(
                        new OccupancyPage(1, 1, 2, true, List.of(a)),
                        new OccupancyPage(2, 1, 3, true, List.of(b)))
                .when(service)
                .occupancy(isNull(), any());
        assertEquals(
                "CLASSROOM_PAGINATION_UNCERTAIN",
                assertThrows(AcademicFailure.class, () -> service.allOccupancy(null, query))
                        .code());
        doReturn(new OccupancyPage(1, 1, 2, true, List.of(a)))
                .when(service)
                .occupancy(isNull(), any());
        assertThrows(AcademicFailure.class, () -> service.allOccupancy(null, query));
        doAnswer(
                        call -> {
                            ClassroomQuery q = call.getArgument(1);
                            return new OccupancyPage(
                                    q.page(),
                                    1,
                                    100,
                                    true,
                                    List.of(
                                            new RoomOccupancy(
                                                    "R" + q.page(), start, start.plusHours(1))));
                        })
                .when(service)
                .occupancy(isNull(), any());
        assertEquals(
                "CLASSROOM_PAGINATION_LIMIT",
                assertThrows(AcademicFailure.class, () -> service.allOccupancy(null, query))
                        .code());
    }

    /**
     * Building selection does not become a fabricated upstream room parameter.
     *
     * @throws Exception fixture failure
     */
    @Test
    void localBuildingFilter() throws Exception {
        var sessions = mock(AcademicSessionService.class);
        var client = mock(AcademicClassroomClient.class);
        var school =
                new AcademicSession(
                        "s",
                        "n",
                        "o",
                        "token",
                        "secret",
                        List.of("p"),
                        Instant.now().plusSeconds(60));
        when(sessions.require(null)).thenReturn(school);
        when(client.query(
                        eq(AcademicOperation.CLASSROOM_ROOMS),
                        same(school),
                        eq(Map.of("room_name", "Demo"))))
                .thenReturn(fixture());
        var service =
                new ClassroomService(
                        sessions,
                        client,
                        new AcademicClassroomAdapter(new DemoDecoder()),
                        new ClassroomAvailabilityService(),
                        ClassroomFixtures.timetable(),
                        Clock.systemUTC());
        assertEquals(
                1,
                service.rooms(
                                null,
                                new ClassroomQuery(
                                        start.toLocalDate(),
                                        start.toLocalDate(),
                                        "B1",
                                        null,
                                        "Demo",
                                        1,
                                        100))
                        .size());
        assertEquals(
                0,
                service.rooms(
                                null,
                                new ClassroomQuery(
                                        start.toLocalDate(),
                                        start.toLocalDate(),
                                        "other",
                                        null,
                                        "Demo",
                                        1,
                                        100))
                        .size());
    }
}
