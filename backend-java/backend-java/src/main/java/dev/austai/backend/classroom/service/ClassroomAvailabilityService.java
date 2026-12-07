package dev.austai.backend.classroom.service;

import dev.austai.backend.academic.model.*;
import dev.austai.backend.classroom.config.ClassroomTimetable;
import dev.austai.backend.classroom.dto.RoomOccupancyResponse;
import dev.austai.backend.classroom.model.AvailabilityEvidence;
import dev.austai.backend.classroom.model.UnitAvailabilityQuery;

import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.*;

@Service
public class ClassroomAvailabilityService {
    public enum Status {
        AVAILABLE,
        OCCUPIED,
        UNKNOWN
    }

    public record Result(AcademicRoom room, Status status, String reason) {}

    /**
     * Applies the confirmed bitmap rule to one returned building/day batch in memory.
     *
     * @param day normalized school batch
     * @param query validated date, building, unit and metadata filters
     * @param timetable server-controlled semantics and actual slot times
     * @param queriedAt completion time of this school query, never a cache timestamp
     * @return candidates for a unit range, or all-day states when no range; unknowns separate
     * @throws IllegalArgumentException on mismatched dates or invalid normalized batch
     */
    public RoomOccupancyResponse calculateUnits(
            DailyRoomOccupancy day,
            UnitAvailabilityQuery query,
            ClassroomTimetable timetable,
            Instant queriedAt) {
        if (day == null
                || query == null
                || timetable == null
                || queriedAt == null
                || !query.date().equals(day.date())
                || day.rooms() == null) {
            throw new IllegalArgumentException("Invalid daily occupancy batch");
        }
        var results = new ArrayList<RoomOccupancyResponse.RoomState>();
        var unknown = new ArrayList<RoomOccupancyResponse.RoomState>();
        int missingMetadata = 0;
        for (var room : day.rooms()) {
            if ((query.floor() != null && room.floor() == null)
                    || (query.minCapacity() != null && room.capacity() == null)
                    || (query.roomType() != null && room.type() == null)) {
                missingMetadata++;
                continue;
            }
            if ((query.floor() != null && !query.floor().equals(room.floor()))
                    || (query.minCapacity() != null && room.capacity() < query.minCapacity())
                    || (query.roomType() != null && !query.roomType().equals(room.type()))) {
                continue;
            }
            boolean known =
                    timetable.semanticsVerified()
                            && Integer.valueOf(ClassroomTimetable.UNIT_COUNT).equals(day.maxUnit())
                            && room.encodingStatus() == DailyRoomOccupancy.EncodingStatus.VALID
                            && room.occupyUnits() != null
                            && room.occupyUnits()
                                    .matches("[01]{" + ClassroomTimetable.UNIT_COUNT + "}");
            var units = new ArrayList<RoomOccupancyResponse.UnitState>();
            var free = new ArrayList<RoomOccupancyResponse.UnitState>();
            for (var time : timetable.units()) {
                var state =
                        !known
                                ? RoomOccupancyResponse.Status.UNKNOWN
                                : room.occupyUnits().charAt(time.unit() - 1)
                                                == timetable.freeCharacter()
                                        ? RoomOccupancyResponse.Status.AVAILABLE
                                        : RoomOccupancyResponse.Status.OCCUPIED;
                var unit =
                        new RoomOccupancyResponse.UnitState(
                                time.unit(),
                                timetable.timesVerified() ? time.start() : null,
                                timetable.timesVerified() ? time.end() : null,
                                state);
                units.add(unit);
                if (state == RoomOccupancyResponse.Status.AVAILABLE) {
                    free.add(unit);
                }
            }
            RoomOccupancyResponse.Status state = RoomOccupancyResponse.Status.UNKNOWN;
            if (known && query.startUnit() != null) {
                // Inclusive one-based bounds -> zero-based start, exclusive end.
                boolean allFree = true;
                for (int index = query.startUnit() - 1; index < query.endUnit(); index++) {
                    if (room.occupyUnits().charAt(index) != timetable.freeCharacter()) {
                        allFree = false;
                        break;
                    }
                }
                state =
                        allFree
                                ? RoomOccupancyResponse.Status.AVAILABLE
                                : RoomOccupancyResponse.Status.OCCUPIED;
            } else if (known) {
                state =
                        free.size() == ClassroomTimetable.UNIT_COUNT
                                ? RoomOccupancyResponse.Status.AVAILABLE
                                : free.isEmpty()
                                        ? RoomOccupancyResponse.Status.OCCUPIED
                                        : RoomOccupancyResponse.Status.MIXED;
            }
            var result =
                    new RoomOccupancyResponse.RoomState(
                            room, state, List.copyOf(free), List.copyOf(units));
            if (state == RoomOccupancyResponse.Status.UNKNOWN) {
                unknown.add(result);
            } else if (query.startUnit() == null
                    || state == RoomOccupancyResponse.Status.AVAILABLE) {
                results.add(result);
            }
        }
        var names =
                day.rooms().stream()
                        .map(DailyRoomOccupancy.Room::buildingName)
                        .filter(Objects::nonNull)
                        .distinct()
                        .toList();
        return new RoomOccupancyResponse(
                query.date(),
                query.buildingId(),
                names.size() == 1 ? names.getFirst() : null,
                day.maxUnit(),
                query.startUnit(),
                query.endUnit(),
                queriedAt,
                timetable.timezone().getId(),
                "AUST_ACADEMIC",
                "SCHOOL_REPORTED_ONLY",
                "仅反映查询时学校系统返回的节次状态，不保证教室物理开放；临时变化、考试及特殊预约的覆盖完整性未确认。连续空闲仅指所选节次，不包含课间开放保证。",
                day.rooms().isEmpty() ? "EMPTY" : "DATA",
                timetable.semanticsVerified(),
                timetable.timesVerified(),
                day.rooms().size(),
                missingMetadata,
                List.copyOf(results),
                List.copyOf(unknown));
    }

    /**
     * Classifies half-open intervals. Absence of a clash is insufficient evidence of availability.
     *
     * @param rooms known inventory
     * @param occupied normalized occupancy
     * @param start requested start
     * @param end requested end
     * @param evidence server-owned coverage evidence
     * @return status for every known room; never silently hides UNKNOWN
     */
    public List<Result> calculate(
            List<AcademicRoom> rooms,
            List<RoomOccupancy> occupied,
            LocalDateTime start,
            LocalDateTime end,
            AvailabilityEvidence evidence) {
        if (rooms == null
                || occupied == null
                || evidence == null
                || start == null
                || end == null
                || !start.isBefore(end)
                || end.isAfter(start.plusDays(1))
                || start.getSecond() != 0
                || end.getSecond() != 0
                || start.getNano() != 0
                || end.getNano() != 0) {
            throw new IllegalArgumentException("Invalid classroom interval");
        }
        var ids = new HashSet<String>();
        for (var room : rooms) {
            if (room == null || room.id() == null || room.id().isBlank() || !ids.add(room.id())) {
                throw new IllegalArgumentException("Invalid room inventory");
            }
        }
        for (var item : occupied) {
            if (item == null
                    || item.roomId() == null
                    || item.start() == null
                    || item.end() == null
                    || !item.start().isBefore(item.end())) {
                throw new IllegalArgumentException("Invalid occupancy");
            }
        }
        var results = new ArrayList<Result>();
        for (var room : rooms) {
            boolean clash =
                    occupied.stream()
                            .anyMatch(
                                    item ->
                                            item.roomId().equals(room.id())
                                                    && item.start().isBefore(end)
                                                    && start.isBefore(item.end()));
            Status status =
                    clash
                            ? Status.OCCUPIED
                            : evidence.covers(start, end) ? Status.AVAILABLE : Status.UNKNOWN;
            results.add(
                    new Result(
                            room,
                            status,
                            clash
                                    ? "OBSERVED_OCCUPANCY"
                                    : status == Status.AVAILABLE
                                            ? "COMPLETE_VERIFIED_COVERAGE"
                                            : "INCOMPLETE_OR_UNVERIFIED_COVERAGE"));
        }
        return List.copyOf(results);
    }
}
