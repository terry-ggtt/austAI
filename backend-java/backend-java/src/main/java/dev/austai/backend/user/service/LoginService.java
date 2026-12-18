package dev.austai.backend.user.service;

import dev.austai.backend.academic.client.AcademicAuthClient;
import dev.austai.backend.academic.dto.AcademicLoginRequest;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.academic.dto.AcademicSyncResponse;
import dev.austai.backend.schedule.service.CurrentScheduleSync;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.service.AppSessionService;
import dev.austai.backend.user.dto.LoginResponse;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class LoginService {
    private final AcademicAuthClient auth;
    private final AppSessionService apps;
    private final AcademicSessionService school;
    private final CurrentScheduleSync sync;

    /**
     * @param auth existing school verifier
     * @param apps atomic user/session issuer
     * @param school ephemeral per-device secrets
     * @param sync existing synchronization flow
     */
    public LoginService(
            AcademicAuthClient auth,
            AppSessionService apps,
            AcademicSessionService school,
            CurrentScheduleSync sync) {
        this.auth = auth;
        this.apps = apps;
        this.school = school;
        this.sync = sync;
    }

    /**
     * Authenticates, commits app identity, then attempts synchronization separately.
     *
     * @param input validated school credentials
     * @param device descriptive device label
     * @param request request scope
     * @return app session even when synchronization fails
     */
    public LoginResponse login(
            AcademicLoginRequest input, String device, HttpServletRequest request) {
        if (input.startDate() != null || input.endDate() != null || input.semesterId() != null) {
            throw new AuthFailure(400, "ONLY_CURRENT_TERM_SUPPORTED");
        }
        String authorization = request.getHeader("Authorization");
        AppSessionService.Issued issued;
        if (authorization == null) {
            var verified = auth.login(input.studentId(), input.password());
            if (!verified.studentId().equals(input.studentId())) {
                throw new AuthFailure(401, "IDENTITY_MISMATCH");
            }
            issued = apps.issue(verified.studentId(), verified.name(), device);
            try {
                school.bind(issued.principal(), verified);
            } catch (RuntimeException e) {
                apps.revoke(issued.principal());
                throw e;
            }
        } else {
            issued = apps.reuse(authorization.substring("Bearer ".length()), input.studentId());
            school.renew(issued.principal(), () -> auth.login(input.studentId(), input.password()));
        }
        SecurityContextHolder.getContext()
                .setAuthentication(
                        new UsernamePasswordAuthenticationToken(
                                issued.principal(), null, List.of()));
        var state = sync.submit(school.require(request), input.bizTypeId(), false);
        var result = new AcademicSyncResponse(true, "SUCCESS".equals(state.status()), "background",
                state.errorCode() == null ? state.status() : state.errorCode(), null,
                state.term() == null ? null : state.term().id(), null, List.of());
        return new LoginResponse(
                issued.accessToken(),
                "Bearer",
                issued.expiresAt(),
                issued.principal().user(),
                result);
    }
}
