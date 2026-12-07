package dev.austai.backend.classroom.service;

import dev.austai.backend.academic.adapter.AcademicClassroomAdapter;
import dev.austai.backend.academic.client.*;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.*;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.classroom.config.ClassroomTimetable;
import dev.austai.backend.classroom.dto.RoomOccupancyResponse;
import dev.austai.backend.classroom.model.*;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.*;

@Service
public class ClassroomService {
    private final AcademicSessionService sessions;
    private final AcademicClassroomClient client;
    private final AcademicClassroomAdapter adapter;
    private final ClassroomAvailabilityService availability;
    private final ClassroomTimetable timetable;
    private final Clock clock;

    public record AvailabilityResponse(
            String completeness, List<ClassroomAvailabilityService.Result> rooms) {}

    /**
     * @param sessions current user school credentials
     * @param client existing transport wrapper
     * @param adapter reviewed mapping gate
     * @param availability conservative interval engine
     * @param timetable centrally configured school slots and bitmap semantics
     * @param clock query timestamp source
     */
    public ClassroomService(
            AcademicSessionService sessions,
            AcademicClassroomClient client,
            AcademicClassroomAdapter adapter,
            ClassroomAvailabilityService availability,
            ClassroomTimetable timetable,
            Clock clock) {
        this.sessions = sessions;
        this.client = client;
        this.adapter = adapter;
        this.availability = availability;
        this.timetable = timetable;
        this.clock = clock;
    }

    /**
     * Reads a single date/building once with the current user's school session; no result cache.
     *
     * @param request current authenticated application request
     * @param query validated request; no unit range means all-day states
     * @return standardized raw occupancy and/or candidate states with source timestamp
     * @throws AcademicFailure on school failure; never converts a failed query to an empty list
     */
    public RoomOccupancyResponse dailyOccupancy(
            HttpServletRequest request, UnitAvailabilityQuery query) {
        sessions.current();
        var school = sessions.require(request);
        try {
            var data = client.dailyOccupancy(school, query.buildingId(), query.date());
            var day = adapter.dailyOccupancy(data, query.date());
            return availability.calculateUnits(day, query, timetable, clock.instant());
        } catch (AcademicFailure error) {
            if (error.code().equals("SCHOOL_SESSION_REJECTED")) {
                sessions.clear(request);
                throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
            }
            throw error;
        }
    }

    /**
     * Checks current app identity before any school contract or network work.
     *
     * @param request authenticated request
     * @return live current-user school session
     */
    private AcademicSession session(HttpServletRequest request) {
        sessions.current();
        adapter.requireContract();
        return sessions.require(request);
    }

    /**
     * @param request current user
     * @param authorized draft authorized selection
     * @param project conditional project
     * @return minimal buildings; production blocked until source/response review
     */
    public List<AcademicBuilding> buildings(
            HttpServletRequest request, boolean authorized, String project) {
        if (authorized != (project != null && !project.isBlank())) {
            throw new IllegalArgumentException(
                    "Project must be supplied exactly when authorized is true");
        }
        var school = session(request);
        var fields = new HashMap<String, String>();
        fields.put("authorized", Boolean.toString(authorized));
        if (authorized) {
            fields.put("biz_type_id", project);
        }
        return adapter.buildings(
                read(request, AcademicOperation.CLASSROOM_BUILDINGS, school, fields));
    }

    /**
     * @param request current user
     * @param query validated filters
     * @return locally filtered verified room relations
     */
    public List<AcademicRoom> rooms(HttpServletRequest request, ClassroomQuery query) {
        var school = session(request);
        var fields = new HashMap<String, String>();
        optional(fields, "room_name", query.roomName());
        return adapter
                .rooms(read(request, AcademicOperation.CLASSROOM_ROOMS, school, fields))
                .stream()
                .filter(
                        room ->
                                query.buildingId() == null
                                        || query.buildingId().equals(room.buildingId()))
                .filter(room -> query.roomId() == null || query.roomId().equals(room.id()))
                .filter(room -> query.roomName() == null || room.name().contains(query.roomName()))
                .toList();
    }

    /**
     * @param request current user
     * @param query one normalized page; building filter is not a school page parameter
     * @return raw-page metadata plus normalized records, never an availability assertion
     */
    public OccupancyPage occupancy(HttpServletRequest request, ClassroomQuery query) {
        if (query.buildingId() != null) {
            throw new IllegalArgumentException(
                    "Use roomId for occupancy pages; building filtering belongs to"
                            + " rooms/available");
        }
        var school = session(request);
        var fields = new HashMap<String, String>();
        fields.put("start_date", query.start().toString());
        fields.put("end_date", query.end().toString());
        fields.put("page_no", Integer.toString(query.page()));
        fields.put("page_size", Integer.toString(query.size()));
        optional(fields, "room_id", query.roomId());
        optional(fields, "room_name", query.roomName());
        return adapter.occupancy(
                read(request, AcademicOperation.CLASSROOM_PAGE, school, fields),
                query.page(),
                query.size());
    }

    /**
     * Follows normalized pagination with a hard budget and stable-count/repetition checks.
     *
     * @param request current user
     * @param query search filters
     * @return all observed records
     * @throws AcademicFailure on truncation, inconsistent pages or repeated rows
     */
    public List<RoomOccupancy> allOccupancy(HttpServletRequest request, ClassroomQuery query) {
        var rows = new LinkedHashSet<RoomOccupancy>();
        long expected = -1;
        for (int page = 1; page <= 20; page++) {
            var part =
                    occupancy(
                            request,
                            new ClassroomQuery(
                                    query.start(),
                                    query.end(),
                                    null,
                                    query.roomId(),
                                    query.roomName(),
                                    page,
                                    query.size()));
            if (expected < 0) {
                expected = part.total();
            }
            if (expected != part.total()) {
                throw new AcademicFailure("CLASSROOM_PAGINATION_UNCERTAIN");
            }
            for (var item : part.items()) {
                if (!rows.add(item)) {
                    throw new AcademicFailure("CLASSROOM_PAGINATION_UNCERTAIN");
                }
            }
            if (!part.hasNext()) {
                return List.copyOf(rows);
            }
        }
        throw new AcademicFailure("CLASSROOM_PAGINATION_LIMIT");
    }

    /**
     * @param request current user
     * @param query room filters
     * @param start campus-local interval start
     * @param end campus-local interval end
     * @return UNKNOWN unless occupancy proves a conflict; source coverage guarantees have not yet
     *     been verified
     */
    public AvailabilityResponse available(
            HttpServletRequest request,
            ClassroomQuery query,
            LocalDateTime start,
            LocalDateTime end) {
        // Validate before touching the school service.
        availability.calculate(
                List.of(),
                List.of(),
                start,
                end,
                new AvailabilityEvidence(false, false, false, false, false, false, null, null));
        if (!query.start().equals(start.toLocalDate()) || !query.end().equals(end.toLocalDate())) {
            throw new IllegalArgumentException("Interval and query dates differ");
        }
        var inventory = rooms(request, query);
        var occupied = allOccupancy(request, query);
        var evidence =
                new AvailabilityEvidence(false, true, false, false, false, false, start, end);
        return new AvailabilityResponse(
                "UNKNOWN", availability.calculate(inventory, occupied, start, end, evidence));
    }

    /**
     * @param fields request map
     * @param name known field
     * @param value optional filter; no blank-value guesses
     */
    private void optional(Map<String, String> fields, String name, String value) {
        if (value != null) {
            fields.put(name, value);
        }
    }

    /**
     * @param request current request
     * @param operation draft operation
     * @param school verified credentials
     * @param fields business fields
     * @return decoded data; releases rejected current-device credentials
     */
    private tools.jackson.databind.JsonNode read(
            HttpServletRequest request,
            AcademicOperation operation,
            AcademicSession school,
            Map<String, String> fields) {
        try {
            return client.query(operation, school, fields);
        } catch (AcademicFailure e) {
            if (e.code().equals("SCHOOL_SESSION_REJECTED")) {
                sessions.clear(request);
            }
            throw e;
        }
    }
}
