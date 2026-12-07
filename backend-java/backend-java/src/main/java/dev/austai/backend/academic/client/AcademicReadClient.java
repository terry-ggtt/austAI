package dev.austai.backend.academic.client;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;

import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Academic reads using the existing signed session transport. */
@Service
public class AcademicReadClient {
    private final AcademicHttpClient http;

    private record BusinessType(String id, String name) {}

    public List<String> projects(AcademicSession session) {
        // AcademicAuthClient verifies the student identity before creating the session.
        var data = http.dataOrEmptyArray(http.postSession(AcademicOperation.BUSINESS_TYPES, session, Map.of("identity", "0")));
        if (!data.isArray()) throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        var projects = new ArrayList<BusinessType>();
        for (var row : data) {
            projects.add(new BusinessType(AcademicHttpClient.id(row.get("id")),
                    AcademicHttpClient.required(row, "name")));
        }
        return projects.stream().map(BusinessType::id).filter(session.projects()::contains).distinct().toList();
    }

    public JsonNode exams(AcademicSession session, String project, String semester) {
        return http.dataOrEmptyArray(http.postSession(AcademicOperation.EXAMS, session,
                Map.of("biz_type_id", project, "semester_id", semester)));
    }

    public JsonNode maxUnit(AcademicSession session, String project) {
        return http.data(http.postSession(AcademicOperation.MAX_UNIT, session, Map.of("biz_type_id", project)));
    }

    public JsonNode semesterLessons(AcademicSession session, String project, String semester) {
        return http.data(http.postSession(AcademicOperation.SEMESTER_LESSONS, session,
                Map.of("biz_type_id", project, "semester_id", semester)));
    }

    /**
     * @param http shared protocol transport
     */
    public AcademicReadClient(AcademicHttpClient http) {
        this.http = http;
    }

    /**
     * @param session current user credentials
     * @return observed campus array
     */
    public JsonNode campuses(AcademicSession session) {
        return http.data(
                http.postSession(
                        AcademicOperation.CLASSROOM_BUILDINGS,
                        session,
                        Map.of("authorized", "false")));
    }

    /**
     * @param session current user
     * @param project authorized teaching project
     * @return personal plan object
     */
    public JsonNode plan(AcademicSession session, String project) {
        return http.data(
                http.postSession(
                        AcademicOperation.TRAINING_PLAN, session, Map.of("biz_type_id", project)));
    }

    /**
     * @param session current user
     * @param courseId ownership-checked plan course ID
     * @param planType type obtained from that user's plan
     * @return decoded detail array
     */
    public JsonNode courseDetail(AcademicSession session, String courseId, String planType) {
        return http.data(
                http.postSession(
                        AcademicOperation.COURSE_DETAIL,
                        session,
                        Map.of("plan_course_id", courseId, "plan_type", planType)));
    }

    /**
     * @param session current user
     * @param project authorized project
     * @param semester requested semester
     * @return calendar array, including valid empty result
     */
    public JsonNode holidays(AcademicSession session, String project, String semester) {
        return http.data(
                http.postSession(
                        AcademicOperation.HOLIDAYS,
                        session,
                        Map.of("biz_type_id", project, "semester_id", semester)));
    }

    /**
     * @param session current user
     * @param project authorized project
     * @return personal grades; never cached
     */
    public JsonNode grades(AcademicSession session, String project) {
        return http.data(
                http.postSession(
                        AcademicOperation.GRADES,
                        session,
                        Map.of("biz_type_id", project, "kind", "all")));
    }
}
