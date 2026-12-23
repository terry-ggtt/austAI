package dev.austai.backend.academic.service;

import dev.austai.backend.academic.adapter.*;
import dev.austai.backend.academic.client.*;
import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.function.Function;

@Service
public class AcademicReadService {
    private final AcademicSessionService sessions;
    private final AcademicAuthClient auth;
    private final AcademicScheduleClient selection;
    private final AcademicReadClient client;
    private final AcademicBuildingAdapter buildings;
    private final AcademicTrainingPlanAdapter plans;
    private final AcademicCalendarAdapter calendar;
    private final AcademicGradeAdapter grades;

    /**
     * @param sessions current-user session resolver
     * @param auth school session verifier
     * @param selection verified project selection
     * @param client protocol calls
     * @param buildings campus adapter
     * @param plans plan adapter
     * @param calendar raw calendar adapter
     * @param grades sensitive grade adapter
     */
    public AcademicReadService(
            AcademicSessionService sessions,
            AcademicAuthClient auth,
            AcademicScheduleClient selection,
            AcademicReadClient client,
            AcademicBuildingAdapter buildings,
            AcademicTrainingPlanAdapter plans,
            AcademicCalendarAdapter calendar,
            AcademicGradeAdapter grades) {
        this.sessions = sessions;
        this.auth = auth;
        this.selection = selection;
        this.client = client;
        this.buildings = buildings;
        this.plans = plans;
        this.calendar = calendar;
        this.grades = grades;
    }

    /**
     * @param request current authenticated request
     * @return campus data; no cross-user cache
     */
    public List<Campus> campuses(HttpServletRequest request) {
        return buildings.adapt(read(request, client::campuses));
    }

    /**
     * @param request current user
     * @param campus optional exact campus ID
     * @return buildings, not rooms
     */
    public List<Building> buildings(HttpServletRequest request, String campus) {
        var selected =
                campuses(request).stream()
                        .filter(item -> campus == null || item.id().equals(campus))
                        .toList();
        if (selected.stream().anyMatch(item -> !item.buildingsAvailable())) {
            throw new AcademicFailure("SCHOOL_BUILDING_DATA_INCOMPLETE");
        }
        return selected.stream().flatMap(item -> item.buildings().stream()).toList();
    }

    /**
     * @param request current user
     * @param project optional authorized project
     * @return personal plan on demand
     */
    public TrainingPlan plan(HttpServletRequest request, String project) {
        return plans.adapt(
                read(request, school -> client.plan(school, selection.project(school, project))));
    }

    /**
     * @param request current user
     * @param project optional authorized project
     * @param courseId requested plan-course ID, never course code
     * @return details only after membership verification using the same current school session
     * @throws AcademicFailure if course not in own plan or school response is unusable
     */
    public List<CourseDetailNode> courseDetail(
            HttpServletRequest request, String project, String courseId) {
        if (courseId == null || !courseId.matches("[A-Za-z0-9_-]{1,100}")) {
            throw new IllegalArgumentException("Invalid plan course ID");
        }
        return plans.details(
                read(
                        request,
                        school -> {
                            var plan =
                                    plans.adapt(
                                            client.plan(
                                                    school, selection.project(school, project)));
                            if (!containsCourse(plan.courses(), plan.courseTree(), courseId)) {
                                throw new AcademicFailure("PLAN_COURSE_FORBIDDEN");
                            }
                            if (plan.planType() == null
                                    || !plan.planType().isString()
                                    || !plan.planType().asString().matches("[A-Za-z0-9_-]{1,64}")) {
                                throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
                            }
                            return client.courseDetail(
                                    school, courseId, plan.planType().asString());
                        }));
    }

    /**
     * @param courses direct courses
     * @param groups nested groups
     * @param id requested ID
     * @return membership without interpreting course codes
     */
    private boolean containsCourse(List<PlanCourse> courses, List<PlanGroup> groups, String id) {
        for (var course : courses) {
            var source = course.id();
            if (source != null
                    && (source.isString() || source.isIntegralNumber())
                    && id.equals(source.isString() ? source.asString() : source.toString())) {
                return true;
            }
        }
        for (var group : groups) {
            if (containsCourse(group.courses(), group.groups(), id)) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param request current user
     * @param project optional project
     * @param semester validated explicit semester
     * @return raw calendar array; semester is never hardcoded
     */
    public JsonNode holidays(HttpServletRequest request, String project, String semester) {
        return calendar.adapt(
                read(
                        request,
                        school ->
                                client.holidays(
                                        school, selection.project(school, project), semester)));
    }

    /**
     * @param request current user
     * @param project optional authorized project
     * @return sensitive grades, no storage
     */
    public Grades grades(HttpServletRequest request, String project) {
        return grades.adapt(
                read(request, school -> client.grades(school, selection.project(school, project))));
    }

    public dev.austai.backend.academic.dto.AcademicMaxUnit maxUnit(HttpServletRequest request, String project) {
        var value = read(request, school -> client.maxUnit(school, selection.project(school, project))).path("max_unit");
        try {
            int max = Integer.parseInt(value.isIntegralNumber() ? value.toString() : value.asString(""));
            if (max < 1) throw new NumberFormatException();
            return new dev.austai.backend.academic.dto.AcademicMaxUnit(max);
        } catch (NumberFormatException e) {
            throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        }
    }

    public dev.austai.backend.academic.dto.AcademicSemesterLessons semesterLessons(
            HttpServletRequest request, String project, String semester) {
        return read(request, school -> {
            String selected = selection.project(school, project);
            String term = selection.semesters(school, selected).select(semester);
            var data = client.semesterLessons(school, selected, term);
            return new dev.austai.backend.academic.dto.AcademicSemesterLessons(term,
                    lessonRows(data.path("arrange_lessons")), lessonRows(data.path("unarrange_lessons")));
        });
    }

    private List<JsonNode> lessonRows(JsonNode items) {
        if (!items.isArray()) throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        var rows = new java.util.ArrayList<JsonNode>();
        for (var item : items) {
            if (!item.isObject()) throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
            rows.add(item);
        }
        return List.copyOf(rows);
    }

    /**
     * @param request current request
     * @param operation stateless call using only this user's session
     * @return decoded data
     * @throws AcademicFailure on upstream failure; rejected session is cleared
     */
    private <T> T read(
            HttpServletRequest request, Function<AcademicSession, T> operation) {
        var school = sessions.require(request);
        try {
            return operation.apply(school);
        } catch (AcademicFailure e) {
            if (auth.authorizationRejected(school, e)) {
                sessions.clear(school);
                throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
            }
            throw e;
        }
    }
}
