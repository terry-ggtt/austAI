package dev.austai.backend.classroom.controller;

import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.academic.service.AcademicReadService;
import dev.austai.backend.classroom.config.ClassroomTimetable;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Size;

import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/v1/classrooms")
public class CampusController {
    private final AcademicReadService service;
    private final ClassroomTimetable timetable;

    public record Periods(boolean verified, List<ClassroomTimetable.UnitTime> units) {}

    /**
     * @param service authenticated campus reads
     * @param timetable configured campus teaching periods
     */
    public CampusController(AcademicReadService service, ClassroomTimetable timetable) {
        this.service = service;
        this.timetable = timetable;
    }

    /**
     * @return the school's configured teaching periods, or an empty list if times are unverified
     */
    @GetMapping("/periods")
    public Periods periods() {
        return new Periods(timetable.timesVerified(), timetable.timesVerified() ? timetable.units() : List.of());
    }

    /**
     * @param request current user
     * @return campuses including building availability markers
     */
    @GetMapping("/campuses")
    public List<Campus> campuses(HttpServletRequest request) {
        return service.campuses(request);
    }

    /**
     * @param request current user
     * @param campusId optional campus ID, never campus code
     * @return buildings only; no assertion of empty classrooms
     */
    @GetMapping("/buildings")
    public List<Building> buildings(
            HttpServletRequest request,
            @RequestParam(required = false) @Size(min = 1, max = 100) String campusId) {
        return service.buildings(request, campusId);
    }
}
