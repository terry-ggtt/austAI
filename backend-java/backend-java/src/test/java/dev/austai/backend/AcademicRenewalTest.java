package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import dev.austai.backend.academic.client.AcademicAuthClient;
import dev.austai.backend.academic.dto.AcademicLoginRequest;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.academic.service.AcademicSessionStore;
import dev.austai.backend.schedule.service.CurrentScheduleSync;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.model.AuthenticatedUser;
import dev.austai.backend.security.service.AppSessionService;
import dev.austai.backend.user.dto.UserResponse;
import dev.austai.backend.user.service.LoginService;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.core.context.SecurityContextHolder;

class AcademicRenewalTest {
    private final AuthenticatedUser owner = new AuthenticatedUser(
            new UserResponse("owner", "student", "Test"), UUID.randomUUID());
    private final AcademicSessionService sessions =
            new AcademicSessionService(Clock.systemUTC(), mock(AcademicSessionStore.class));
    private final AcademicSession verified = new AcademicSession(
            "student", "Test", owner.id(), "synthetic", "fixture", List.of(), Instant.MAX);

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void renewsOnlyTheExistingDeviceAfterAuthenticatingItsOwner() {
        var apps = mock(AppSessionService.class);
        var auth = mock(AcademicAuthClient.class);
        var sync = mock(CurrentScheduleSync.class);
        var login = new LoginService(auth, apps, sessions, sync);
        var request = new MockHttpServletRequest();
        request.addHeader("Authorization", "Bearer device");
        var input = new AcademicLoginRequest("student", "fixture", null, null, null, null);
        when(apps.reuse("device", "student")).thenReturn(new AppSessionService.Issued("device", Instant.MAX, owner));
        when(auth.login("student", "fixture")).thenReturn(verified);
        when(sync.submit(any(), isNull(), eq(false)))
                .thenReturn(new CurrentScheduleSync.Status("SUCCESS", null, null, null, true));
        var response = login.login(input, "test", request);
        assertEquals("device", response.accessToken());
        assertEquals(owner.user(), response.user());
        assertTrue(sessions.connected(owner));
        verify(apps, never()).issue(any(), any(), any());
        when(apps.reuse("device", "other")).thenThrow(new AuthFailure(401, "IDENTITY_MISMATCH"));
        assertThrows(AuthFailure.class, () -> login.login(
                new AcademicLoginRequest("other", "fixture", null, null, null, null), "test", request));
        verify(auth, never()).login(eq("other"), any());
    }

    @Test
    void disconnectDuringSchoolRequestPreventsLateBinding() {
        sessions.bind(owner, verified);
        var failure = assertThrows(AuthFailure.class, () -> sessions.renew(owner, () -> {
            sessions.clear(owner);
            return verified;
        }));
        assertEquals("AUTHORIZATION_CANCELLED", failure.getMessage());
        assertFalse(sessions.connected(owner));
        sessions.renew(owner, () -> verified);
        assertTrue(sessions.connected(owner));
    }
}
