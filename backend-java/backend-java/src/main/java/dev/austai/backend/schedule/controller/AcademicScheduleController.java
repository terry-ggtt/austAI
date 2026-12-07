package dev.austai.backend.schedule.controller;

import dev.austai.backend.academic.adapter.ScheduleSourceAdapter;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.schedule.service.ScheduleSyncService;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import tools.jackson.databind.JsonNode;

@Profile("local")
@RestController
@RequestMapping("/api/v1/schedule/import/academic")
public class AcademicScheduleController {

    public record ImportRequest(
            @NotBlank @Size(max = 32) String semesterId, @NotNull JsonNode response) {}

    private final ScheduleSourceAdapter adapter;

    private final ScheduleSyncService sync;

    private final AcademicSessionService sessions;

    /**
     * @param adapter source-specific parser
     * @param sync standard-model transactional writer
     * @param sessions verified browser identity resolver
     */
    public AcademicScheduleController(
            ScheduleSourceAdapter adapter,
            ScheduleSyncService sync,
            AcademicSessionService sessions) {
        this.adapter = adapter;
        this.sync = sync;
        this.sessions = sessions;
    }

    /**
     * Imports an already acquired response; no external requests are made.
     *
     * @param http local browser identity scope
     * @param request semester and raw envelope; client cannot select owner
     * @return inserted, updated and unchanged occurrence counts
     */
    @PostMapping
    public ScheduleSyncService.SyncResult importAcademic(
            @Valid @RequestBody ImportRequest request, HttpServletRequest http) {
        return sync.sync(
                sessions.currentOwner(http),
                request.semesterId(),
                adapter.parse(request.semesterId(), request.response()));
    }
}
