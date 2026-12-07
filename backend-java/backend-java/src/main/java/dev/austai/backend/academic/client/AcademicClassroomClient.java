package dev.austai.backend.academic.client;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;

import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.util.Map;

@Service
public class AcademicClassroomClient {
    private final AcademicHttpClient http;

    /**
     * @param http existing signed, bounded, trusted-origin transport
     */
    public AcademicClassroomClient(AcademicHttpClient http) {
        this.http = http;
    }

    /**
     * Shared classroom transport. Only reviewed buildings/daily occupancy permit real access;
     * legacy room/page operations retain their evidence gate.
     *
     * @param operation one of four classroom operations
     * @param session current verified school session
     * @param fields request fields excluding token
     * @return decoded envelope; never returned raw to App
     */
    public JsonNode query(
            AcademicOperation operation, AcademicSession session, Map<String, String> fields) {
        if (operation == null
                || (!operation.classroomDraft()
                        && operation != AcademicOperation.CLASSROOM_BUILDINGS
                        && operation != AcademicOperation.CLASSROOM_SEARCH)) {
            throw new AcademicFailure("UNSUPPORTED_OPERATION");
        }
        return http.data(http.postSession(operation, session, fields));
    }

    /**
     * Fetches the whole returned building batch once, never once per room.
     *
     * @param session current user's school credentials
     * @param buildingId school building ID, not its display code
     * @param date required local school date
     * @return decoded daily array; the observed single-day end_date is exactly empty
     */
    public JsonNode dailyOccupancy(AcademicSession session, String buildingId, LocalDate date) {
        if (date == null
                || buildingId == null
                || buildingId.isBlank()
                || buildingId.length() > 100) {
            throw new IllegalArgumentException("Invalid daily occupancy request");
        }
        return query(
                AcademicOperation.CLASSROOM_SEARCH,
                session,
                Map.of("building_id", buildingId, "start_date", date.toString(), "end_date", ""));
    }
}
