package dev.austai.backend.academic.controller;

import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.academic.service.AcademicReadService;
import dev.austai.backend.academic.service.GradeCenter;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;

import org.springframework.web.bind.annotation.*;

import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/v1/academic")
public class AcademicReadController {
    private final AcademicReadService service;

    /**
     * @param service current-user read operations
     */
    public AcademicReadController(AcademicReadService service) {
        this.service = service;
    }

    /**
     * @param request current user
     * @param bizTypeId optional authorized project
     * @return own training plan
     */
    @GetMapping("/plan/me")
    public TrainingPlan plan(
            HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}")
                    String bizTypeId) {
        return service.plan(request, bizTypeId);
    }

    /**
     * @param request current identity
     * @param planCourseId own plan course ID
     * @param bizTypeId optional authorized project
     * @return recursive details; type is resolved server-side
     */
    @GetMapping("/plan/courses/{planCourseId}/detail")
    public java.util.List<CourseDetailNode> courseDetail(
            HttpServletRequest request,
            @PathVariable String planCourseId,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}")
                    String bizTypeId) {
        return service.courseDetail(request, bizTypeId, planCourseId);
    }

    /**
     * @param request current user
     * @param bizTypeId optional project
     * @param semesterId explicit semester
     * @return calendar array without guessed element DTOs
     */
    @GetMapping("/calendar/holidays")
    public JsonNode holidays(
            HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}")
                    String bizTypeId,
            @RequestParam @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String semesterId) {
        return service.holidays(request, bizTypeId, semesterId);
    }

    /**
     * @param request current user
     * @param bizTypeId optional authorized project
     * @return own grades only
     */
    @GetMapping("/grades/me")
    public Grades grades(
            HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}")
                    String bizTypeId) {
        return service.grades(request, bizTypeId);
    }

    /** Returns the current student's fresh official totals and available academic-year grouping. */
    @GetMapping("/grades/me/overview")
    public GradeCenter.Overview gradeOverview(HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String bizTypeId) {
        var grades = service.grades(request, bizTypeId);
        return GradeCenter.overview(grades, java.time.Instant.now());
    }

    /** Returns one current-user semester with optional course name search. */
    @GetMapping("/grades/me/semesters/{semesterId}")
    public GradeCenter.Semester gradeSemester(HttpServletRequest request, @PathVariable String semesterId,
            @RequestParam(required = false) @jakarta.validation.constraints.Size(max = 120) String keyword,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String bizTypeId) {
        return GradeCenter.semester(service.grades(request, bizTypeId), semesterId, keyword);
    }

    /** Returns one current-user course's official grade detail in its semester. */
    @GetMapping("/grades/me/semesters/{semesterId}/courses/{ordinal}")
    public LessonGrade gradeCourse(HttpServletRequest request, @PathVariable String semesterId,
            @PathVariable int ordinal,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String bizTypeId) {
        return GradeCenter.course(service.grades(request, bizTypeId), semesterId, ordinal);
    }
}
