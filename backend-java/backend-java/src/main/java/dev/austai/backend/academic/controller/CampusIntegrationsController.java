package dev.austai.backend.academic.controller;

import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.cpdaily.CpdailyService;
import dev.austai.backend.schedule.service.AcademicTimetableService;
import dev.austai.backend.schedule.service.CurrentScheduleSync;
import dev.austai.backend.security.model.AuthFailure;
import jakarta.servlet.http.HttpServletRequest;
import dev.austai.backend.secondclassroom.service.SecondClassroomSessionService;
import dev.austai.backend.security.model.AuthenticatedUser;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.time.LocalDate;

/** Private campus reads deriving all ownership from the authenticated application session. */
@RestController
@RequestMapping("/api/v1")
public class CampusIntegrationsController {
    public record AcademicState(String status, Instant lastSyncedAt, String syncStatus, String errorCode) {}
    public record Integrations(AcademicState academic, Object secondClassroom, CpdailyService.IntegrationState cpdaily) {}

    private final AcademicTimetableService timetable;
    private final AcademicSessionService academic;
    private final SecondClassroomSessionService second;
    private final CurrentScheduleSync sync;
    private final CpdailyService cpdaily;

    /** Connects the timetable and independent campus authorization stores. */
    public CampusIntegrationsController(AcademicTimetableService timetable, AcademicSessionService academic,
            SecondClassroomSessionService second, CurrentScheduleSync sync, CpdailyService cpdaily) {
        this.timetable = timetable;
        this.academic = academic;
        this.second = second;
        this.sync = sync;
        this.cpdaily = cpdaily;
    }

    /** Returns local connection and synchronization state for the current user. */
    @GetMapping("/integrations/status")
    public Integrations status(@AuthenticationPrincipal AuthenticatedUser user) {
        var snapshot = sync.status(user.id());
        var timestamp = snapshot.lastSyncedAt();
        var status = academic.connected(user) ? "CONNECTED" : timestamp == null ? "AUTH_REQUIRED" : "SESSION_EXPIRED";
        return new Integrations(
                new AcademicState(status, timestamp, snapshot.status(), snapshot.errorCode()),
                second.status(),
                cpdaily.status(user)
        );
    }

    /** Reads the authenticated user's inclusive calendar window and optional verified semester. */
    @GetMapping("/academic/timetable")
    public AcademicTimetableService.Window window(@AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam LocalDate start, @RequestParam LocalDate end,
            @RequestParam(required = false) @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String semesterId,
            @RequestHeader(name = "X-Aust-Require-Academic", defaultValue = "false") boolean requireAcademic) {
        if (requireAcademic) academic.require(null);
        var snapshot = sync.status(user.id());
        var term = snapshot.term();
        if (term == null) throw new AuthFailure(409, "CURRENT_TERM_UNAVAILABLE");
        if (semesterId != null && !semesterId.equals(term.id())) throw new AuthFailure(404, "CURRENT_TERM_ONLY");
        var window = timetable.currentWindow(user.id(), term, start, end);
        if (snapshot.weeklySnapshotVerified()) return window;
        return new AcademicTimetableService.Window("SYNC_STALE", window.semesterId(), null, window.courses());
    }

    /**
     * @param user authenticated owner
     * @return current-semester occurrences and verified-date coverage status
     */
    @GetMapping("/academic/timetable/current-semester")
    public AcademicTimetableService.Window semester(@AuthenticationPrincipal AuthenticatedUser user,
            @RequestHeader(name = "X-Aust-Require-Academic", defaultValue = "false") boolean requireAcademic) {
        if (requireAcademic) academic.require(null);
        var snapshot = sync.status(user.id());
        if (snapshot.term() == null) throw new AuthFailure(409, "CURRENT_TERM_UNAVAILABLE");
        var window = timetable.currentSemester(user.id(), snapshot.term());
        if (snapshot.weeklySnapshotVerified()) return window;
        return new AcademicTimetableService.Window("SYNC_STALE", window.semesterId(), null, window.courses());
    }

    /** Returns one owned occurrence without accepting an owner or student ID from the caller. */
    @GetMapping("/academic/timetable/{id}")
    public AcademicTimetableService.Occurrence detail(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable long id,
            @RequestHeader(name = "X-Aust-Require-Academic", defaultValue = "false") boolean requireAcademic) {
        if (requireAcademic) academic.require(null);
        var term = sync.requiredTerm(user.id());
        var occurrence = timetable.detail(user.id(), id);
        if (!term.id().equals(occurrence.course().semesterId())) throw new AuthFailure(404, "COURSE_NOT_FOUND");
        return occurrence;
    }

    /** Returns persisted current-term status for the authenticated user, without school I/O. */
    @GetMapping("/academic/schedule/sync-status")
    public CurrentScheduleSync.Status syncStatus(@AuthenticationPrincipal AuthenticatedUser user) {
        return sync.status(user.id());
    }

    /** Queues an explicit current-term sync using this device's school authorization. */
    @PostMapping("/academic/schedule/current/sync")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public CurrentScheduleSync.Status syncCurrent(HttpServletRequest request) {
        return sync.submit(academic.require(request), null, true);
    }

    /** Releases this app session's school credentials without revoking the independent app session. */
    @DeleteMapping("/academic/session")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void disconnect(@AuthenticationPrincipal AuthenticatedUser user) {
        academic.clear(user);
    }
}
