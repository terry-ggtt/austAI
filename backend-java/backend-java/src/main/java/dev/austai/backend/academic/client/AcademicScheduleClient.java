package dev.austai.backend.academic.client;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;

import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.util.Map;

@Service
public class AcademicScheduleClient {

    private final AcademicHttpClient http;
    private final dev.austai.backend.academic.adapter.AcademicSemesterAdapter semesters;

    /**
     * @param http controlled transport
     * @param semesters shared semester adapter
     */
    public AcademicScheduleClient(
            AcademicHttpClient http,
            dev.austai.backend.academic.adapter.AcademicSemesterAdapter semesters) {
        this.http = http;
        this.semesters = semesters;
    }

    /**
     * @param session paired credentials
     * @param requested optional project choice
     * @return authorized project ID
     */
    public String project(AcademicSession session, String requested) {
        if (requested != null && session.projects().contains(requested)) {
            return requested;
        }
        if (requested == null && session.projects().size() == 1) {
            return session.projects().getFirst();
        }
        throw new AcademicFailure("PROJECT_SELECTION_REQUIRED");
    }

    /**
     * Resolves the source's current semester, unless the user explicitly supplied one.
     *
     * @param session credentials
     * @param project selected teaching project
     * @param explicit optional validated semester
     * @return semester ID
     */
    public String semester(AcademicSession session, String project, String explicit) {
        if (explicit != null) {
            return explicit;
        }
        return semesters(session, project).currentSemesterId();
    }

    /**
     * @param session verified school session
     * @param project allowed teaching project
     * @return observed current semester and allowed semester identifiers
     */
    public dev.austai.backend.academic.dto.AcademicSemesterResponse semesters(
            AcademicSession session, String project) {
        return semesters.adapt(
                http.data(
                        http.postSession(
                                AcademicOperation.SEMESTERS,
                                session,
                                Map.of("biz_type_id", project))));
    }

    /**
     * @param session credentials
     * @param project teaching project
     * @param semester semester
     * @param start inclusive start
     * @param end inclusive end
     * @return raw envelope for the existing adapter
     */
    public JsonNode fetch(
            AcademicSession session,
            String project,
            String semester,
            LocalDate start,
            LocalDate end) {
        return http.postSession(
                AcademicOperation.SCHEDULE,
                session,
                Map.of(
                        "biz_type_id",
                        project,
                        "semester_id",
                        semester,
                        "start_date",
                        start.toString(),
                        "end_date",
                        end.toString()));
    }
}
