package dev.austai.backend.user.controller;

import dev.austai.backend.academic.dto.AcademicLoginRequest;
import dev.austai.backend.academic.dto.AcademicSyncRequest;
import dev.austai.backend.schedule.service.CurrentScheduleSync;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.security.model.AuthenticatedUser;
import dev.austai.backend.security.service.AppSessionService;
import dev.austai.backend.user.dto.LoginResponse;
import dev.austai.backend.user.dto.UserResponse;
import dev.austai.backend.user.service.LoginService;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
public class AuthController {
    private final LoginService login;
    private final AppSessionService apps;
    private final AcademicSessionService school;
    private final CurrentScheduleSync sync;

    /**
     * @param login login orchestrator
     * @param apps persistent app sessions
     * @param school ephemeral school sessions
     * @param sync existing sync
     */
    public AuthController(
            LoginService login,
            AppSessionService apps,
            AcademicSessionService school,
            CurrentScheduleSync sync) {
        this.login = login;
        this.apps = apps;
        this.school = school;
        this.sync = sync;
    }

    /**
     * @param input validated credentials
     * @param device optional label
     * @param request HTTP scope
     * @return independent application session and synchronization result
     */
    @PostMapping("/api/v1/auth/login")
    public LoginResponse login(
            @Valid @RequestBody AcademicLoginRequest input,
            @RequestHeader(value = "X-Device-Name", defaultValue = "unspecified") @Size(max = 100)
                    String device,
            HttpServletRequest request) {
        return login.login(input, device, request);
    }

    /**
     * @param user authenticated principal
     * @return current user only
     */
    @GetMapping("/api/v1/auth/me")
    public UserResponse me(@AuthenticationPrincipal AuthenticatedUser user) {
        return user.user();
    }

    /**
     * @param user authenticated principal
     * @return revocation acknowledgement
     */
    @PostMapping("/api/v1/auth/logout")
    public Map<String, Boolean> logout(@AuthenticationPrincipal AuthenticatedUser user) {
        apps.revoke(user);
        school.clear(user);
        return Map.of("loggedOut", true);
    }

    /**
     * @param input optional selections
     * @param request authenticated request
     * @return staged sync result
     */
    @PostMapping("/api/v1/schedule/sync")
    @ResponseStatus(org.springframework.http.HttpStatus.ACCEPTED)
    public CurrentScheduleSync.Status sync(
            @Valid @RequestBody AcademicSyncRequest input, HttpServletRequest request) {
        if (input.semesterId() != null || input.startDate() != null || input.endDate() != null) {
            throw new AuthFailure(400, "ONLY_CURRENT_TERM_SUPPORTED");
        }
        return sync.submit(school.require(request), input.bizTypeId(), true);
    }
}
