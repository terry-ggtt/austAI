package dev.austai.backend.academic.client;

import dev.austai.backend.academic.exception.AcademicFailure;

import java.util.Arrays;
import java.util.Set;

/**
 * Reviewed operations only. A discovered catalog entry never automatically grants network access.
 */
public enum AcademicOperation {
    CLASSROOM_BUILDINGS(
            "room/borrow/campus/building/search", Set.of("token", "authorized", "biz_type_id")),
    CLASSROOM_ROOMS("room/borrow/room/search", Set.of("token", "room_name")),
    CLASSROOM_PAGE(
            "room/borrow/occupancy/page-search",
            Set.of(
                    "token",
                    "start_date",
                    "end_date",
                    "room_id",
                    "room_name",
                    "page_no",
                    "page_size")),
    CLASSROOM_SEARCH(
            "room/borrow/occupancy/search",
            Set.of("token", "start_date", "end_date", "building_id")),
    TRAINING_PLAN("student/course/plan/my-plan", Set.of("token", "biz_type_id")),
    COURSE_DETAIL(
            "student/course/plan/course-detail", Set.of("token", "plan_course_id", "plan_type")),
    HOLIDAYS("school/calendar/holiday", Set.of("token", "biz_type_id", "semester_id")),
    GRADES("student/exam/grade/get-grades", Set.of("token", "biz_type_id", "kind")),
    EXAMS("student/exam/schedule/lesson/get-exam-tasks", Set.of("token", "biz_type_id", "semester_id")),
    MAX_UNIT("course/schedule/get-max-unit", Set.of("token", "biz_type_id")),
    SEMESTER_LESSONS("student/course/schedule/get-unscheduled-lessons", Set.of("token", "biz_type_id", "semester_id")),
    VERIFY_CODE("verify-code", Set.of()),
    LOGIN("login", Set.of("user_code", "passwd")),
    CHECK_TOKEN("check-token", Set.of("token")),
    BUSINESS_TYPES("common/get-biz-types", Set.of("token", "identity")),
    SEMESTERS("common/get-semester", Set.of("token", "biz_type_id")),
    SCHEDULE(
            "student/course/schedule/get-course-tables",
            Set.of("token", "biz_type_id", "semester_id", "start_date", "end_date"));
    private final String path;
    private final Set<String> fields;

    /**
     * @param path fixed relative path
     * @param fields exact reviewed protocol fields
     */
    AcademicOperation(String path, Set<String> fields) {
        this.path = path;
        this.fields = fields;
    }

    /**
     * @return fixed protocol path
     */
    public String path() {
        return path;
    }

    /**
     * @return required field names
     */
    public Set<String> fields() {
        return fields;
    }

    /**
     * @return whether this is a request-only classroom draft with live access blocked
     */
    public boolean classroomDraft() {
        return this == CLASSROOM_ROOMS || this == CLASSROOM_PAGE;
    }

    /**
     * @param params signed business fields
     * @return whether fields fit the known request evidence Classroom requiredness beyond
     *     token/conditional project is still unknown.
     */
    public boolean accepts(java.util.Map<String, String> params) {
        if (this == CLASSROOM_BUILDINGS) {
            if (!fields.containsAll(params.keySet()) || !params.containsKey("token")) {
                return false;
            }
            String authorized = params.get("authorized");
            return ("true".equals(authorized) && params.containsKey("biz_type_id"))
                    || ("false".equals(authorized) && !params.containsKey("biz_type_id"));
        }
        if (!classroomDraft()) {
            return params.keySet().equals(fields);
        }
        return fields.containsAll(params.keySet()) && params.containsKey("token");
    }

    /**
     * @param path fixed operation path
     * @return reviewed operation
     * @throws AcademicFailure for unreviewed paths
     */
    public static AcademicOperation fromPath(String path) {
        return Arrays.stream(values())
                .filter(value -> value.path.equals(path))
                .findFirst()
                .orElseThrow(() -> new AcademicFailure("UNSUPPORTED_OPERATION"));
    }
}
