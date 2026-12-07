package dev.austai.backend.classroom.controller;

import dev.austai.backend.academic.model.*;
import dev.austai.backend.classroom.dto.RoomOccupancyResponse;
import dev.austai.backend.classroom.model.ClassroomQuery;
import dev.austai.backend.classroom.model.UnitAvailabilityQuery;
import dev.austai.backend.classroom.service.ClassroomService;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.List;

@RestController
@RequestMapping("/api/v1/classrooms")
public class ClassroomController {
    private final ClassroomService service;

    /**
     * @param service current-user classroom operations
     */
    public ClassroomController(ClassroomService service) {
        this.service = service;
    }

    /**
     * @param request current identity
     * @param buildingId optional local filter
     * @param roomName optional name
     * @return normalized room list
     */
    @GetMapping("/rooms")
    public List<AcademicRoom> rooms(
            HttpServletRequest request,
            @RequestParam(required = false) String buildingId,
            @RequestParam(required = false) String roomName) {
        var today = LocalDate.now(ZoneId.of("Asia/Shanghai"));
        return service.rooms(
                request, new ClassroomQuery(today, today, buildingId, null, roomName, 1, 100));
    }

    /**
     * @param request current identity
     * @param start first day
     * @param end last day
     * @param roomId optional room
     * @param roomName optional name
     * @param page normalized one-based page
     * @param size page limit
     * @return a checked page, not a declaration of complete occupancy coverage
     */
    @GetMapping(value = "/occupancy", params = "!date")
    public OccupancyPage occupancy(
            HttpServletRequest request,
            @RequestParam LocalDate start,
            @RequestParam LocalDate end,
            @RequestParam(required = false) String roomId,
            @RequestParam(required = false) String roomName,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "100") int size) {
        return service.occupancy(
                request, new ClassroomQuery(start, end, null, roomId, roomName, page, size));
    }

    /**
     * @param request current user identity
     * @param buildingId selected school building ID
     * @param date explicit school-local day
     * @return every returned room and its twelve normalized unit states
     */
    @GetMapping(value = "/occupancy", params = "date")
    public RoomOccupancyResponse dailyOccupancy(
            HttpServletRequest request,
            @RequestParam String buildingId,
            @RequestParam LocalDate date) {
        return service.dailyOccupancy(
                request, new UnitAvailabilityQuery(buildingId, date, null, null, null, null, null));
    }

    /**
     * @param request current user identity
     * @param buildingId school building ID
     * @param date requested day
     * @param startUnit inclusive first unit; absent for all-day view
     * @param endUnit inclusive last unit; defaults to startUnit
     * @param floor optional exact school floor string
     * @param minCapacity optional inclusive seat threshold
     * @param roomType optional exact school room-type label
     * @return free candidates for a range, or all-day states, with unknown rooms separate
     */
    @GetMapping("/availability")
    public RoomOccupancyResponse availability(
            HttpServletRequest request,
            @RequestParam String buildingId,
            @RequestParam LocalDate date,
            @RequestParam(required = false) Integer startUnit,
            @RequestParam(required = false) Integer endUnit,
            @RequestParam(required = false) String floor,
            @RequestParam(required = false) Integer minCapacity,
            @RequestParam(required = false) String roomType) {
        return service.dailyOccupancy(
                request,
                new UnitAvailabilityQuery(
                        buildingId, date, startUnit, endUnit, floor, minCapacity, roomType));
    }

    /**
     * @param request current identity
     * @param start campus-local time
     * @param end exclusive end
     * @param buildingId optional building
     * @param roomName optional room name
     * @return conservative states
     */
    @GetMapping("/available")
    public ClassroomService.AvailabilityResponse available(
            HttpServletRequest request,
            @RequestParam LocalDateTime start,
            @RequestParam LocalDateTime end,
            @RequestParam(required = false) String buildingId,
            @RequestParam(required = false) String roomName) {
        var query =
                new ClassroomQuery(
                        start.toLocalDate(), end.toLocalDate(), buildingId, null, roomName, 1, 100);
        return service.available(request, query, start, end);
    }
}
