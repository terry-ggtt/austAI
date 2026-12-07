package dev.austai.backend.academic.controller;

import dev.austai.backend.academic.dto.AcademicLoginRequest;
import dev.austai.backend.academic.dto.AcademicSyncRequest;
import dev.austai.backend.academic.dto.AcademicSyncResponse;
import dev.austai.backend.academic.service.AcademicLoginSyncService;
import dev.austai.backend.academic.service.AcademicSessionService;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@Profile("local")
@RequestMapping("/api/v1/academic")
public class AcademicController {

    private final AcademicLoginSyncService flow;

    private final AcademicSessionService sessions;
    private final dev.austai.backend.security.service.AppSessionService apps;

    /**
     * @param flow orchestrator
     * @param sessions scoped credential store
     * @param apps current app session revocation
     */
    public AcademicController(
            AcademicLoginSyncService flow,
            AcademicSessionService sessions,
            dev.austai.backend.security.service.AppSessionService apps) {
        this.flow = flow;
        this.sessions = sessions;
        this.apps = apps;
    }

    /**
     * @param input validated credentials
     * @param request browser scope
     * @return authentication/sync result without school credentials
     */
    @PostMapping("/login-and-sync")
    public ResponseEntity<AcademicSyncResponse> login(
            @Valid @RequestBody AcademicLoginRequest input, HttpServletRequest request) {
        throw new dev.austai.backend.security.model.AuthFailure(410, "USE_APP_AUTH_LOGIN");
    }

    /**
     * Reuses the scoped token/secret without collecting or retaining a password.
     *
     * @param input optional selection and date overrides
     * @param request browser scope
     * @return sync result
     */
    @PostMapping("/sync")
    public ResponseEntity<AcademicSyncResponse> sync(
            @Valid @RequestBody AcademicSyncRequest input, HttpServletRequest request) {
        return result(
                flow.synchronize(
                        request,
                        sessions.require(request),
                        input.semesterId(),
                        input.bizTypeId(),
                        input.startDate(),
                        input.endDate()));
    }

    /**
     * @param value safe business result
     * @return status distinguishing outages from authentication rejection
     */
    private ResponseEntity<AcademicSyncResponse> result(AcademicSyncResponse value) {
        int status =
                value.synced()
                        ? 200
                        : switch (value.code()) {
                            case "LIVE_ACCESS_DISABLED",
                                            "SCHOOL_UNAVAILABLE",
                                            "DATABASE_WRITE_FAILED" ->
                                    503;
                            case "SCHOOL_TIMEOUT" -> 504;
                            case "ADDITIONAL_VERIFICATION_REQUIRED" -> 409;
                            default -> value.authenticated() ? 502 : 401;
                        };
        return ResponseEntity.status(status).body(value);
    }

    /**
     * @param request browser scope
     * @return local logout acknowledgement
     */
    @PostMapping("/logout")
    public Map<String, Boolean> logout(HttpServletRequest request) {
        apps.revoke(sessions.current());
        sessions.clear(request);
        return Map.of("loggedOut", true);
    }
}
