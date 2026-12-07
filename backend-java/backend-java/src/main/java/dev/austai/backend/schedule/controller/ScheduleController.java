package dev.austai.backend.schedule.controller;

import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.service.ScheduleService;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

/** Every operation resolves its owner from the authenticated SecurityContext. */
@RestController
@org.springframework.context.annotation.Profile("local")
@RequestMapping("/api/v1/schedule")
public class ScheduleController {

    private final ScheduleService service;

    private final AcademicSessionService sessions;

    /**
     * Wires business operations.
     *
     * @param service transactional schedule service
     * @param sessions verified browser identity resolver
     */
    public ScheduleController(ScheduleService service, AcademicSessionService sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    /**
     * @param id occurrence ID
     * @param course validated DTO
     * @param request authenticated request
     * @return updated course belonging to current user
     */
    @org.springframework.web.bind.annotation.PutMapping("/{id}")
    public CourseSession update(
            @org.springframework.web.bind.annotation.PathVariable Long id,
            @jakarta.validation.Valid @RequestBody CourseSession course,
            HttpServletRequest request) {
        return service.updateOwned(sessions.currentOwner(request), id, course);
    }

    /**
     * @param id occurrence ID
     * @param request authenticated request
     * @return deletion acknowledgement
     */
    @org.springframework.web.bind.annotation.DeleteMapping("/{id}")
    public Map<String, Boolean> delete(
            @org.springframework.web.bind.annotation.PathVariable Long id,
            HttpServletRequest request) {
        service.deleteOwned(sessions.currentOwner(request), id);
        return Map.of("deleted", true);
    }

    /**
     * Imports a partial schedule without deleting existing dates.
     *
     * @param semesterId semester scope
     * @param request local browser identity scope
     * @param courses input records; owner cannot be supplied by the client
     * @return count of distinct accepted occurrences
     */
    @PostMapping("/import")
    public Map<String, Integer> importSchedule(
            @RequestParam String semesterId,
            @RequestBody List<CourseSession> courses,
            HttpServletRequest request) {
        return Map.of(
                "imported",
                service.importCourses(sessions.currentOwner(request), semesterId, courses));
    }

    /**
     * Queries local demo courses.
     *
     * @param request local browser identity scope
     * @param start inclusive first date
     * @param end inclusive last date
     * @return courses sorted by date and time
     */
    @GetMapping
    public List<CourseSession> getSchedule(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
                    LocalDate start,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
                    LocalDate end,
            HttpServletRequest request) {
        if (start == null && end == null) {
            start =
                    LocalDate.now(ZoneId.of("Asia/Shanghai"))
                            .with(
                                    java.time.temporal.TemporalAdjusters.previousOrSame(
                                            java.time.DayOfWeek.MONDAY));
            end = start.plusDays(6);
        }
        return service.findBetween(sessions.currentOwner(request), start, end);
    }

    /**
     * Queries today's classes in the campus timezone.
     *
     * @param request local browser identity scope
     * @return today's sorted courses
     */
    @GetMapping("/today")
    public List<CourseSession> getTodaySchedule(HttpServletRequest request) {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Shanghai"));
        return service.findBetween(sessions.currentOwner(request), today, today);
    }
}
