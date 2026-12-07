package dev.austai.backend.academic.service;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.model.AuthenticatedUser;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class AcademicSessionService {
    private final Clock clock;
    private final ConcurrentHashMap<UUID, AcademicSession> values = new ConcurrentHashMap<>();

    /**
     * @param clock absolute expiry clock
     */
    public AcademicSessionService(Clock clock) {
        this.clock = clock;
    }

    /**
     * Associates verified school credentials with exactly one committed app session.
     *
     * @param user committed app identity
     * @param school verified credentials
     * @throws AuthFailure on mismatched identities or cache capacity
     */
    public synchronized void bind(AuthenticatedUser user, AcademicSession school) {
        if (!user.user().studentId().equals(school.studentId())) {
            throw new AuthFailure(401, "IDENTITY_MISMATCH");
        }
        purge();
        if (values.size() >= 10000 && !values.containsKey(user.sessionId())) {
            throw new AuthFailure(503, "SCHOOL_SESSION_CAPACITY");
        }
        values.put(
                user.sessionId(),
                new AcademicSession(
                        school.studentId(),
                        school.name(),
                        user.id(),
                        school.token(),
                        school.secret(),
                        school.projects(),
                        school.expires()));
    }

    /**
     * @param request unused; identity is exclusively from SecurityContext
     * @return paired school credentials
     */
    public AcademicSession require(HttpServletRequest request) {
        var user = current();
        var school = values.get(user.sessionId());
        if (school == null || !clock.instant().isBefore(school.expires())) {
            if (school != null) values.remove(user.sessionId(), school);
            throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
        }
        if (!school.owner().equals(user.id())) {
            throw new AuthFailure(403, "SESSION_OWNER_MISMATCH");
        }
        return school;
    }

    /**
     * @param request unused legacy call parameter
     * @return authenticated internal ownership key
     */
    public String currentOwner(HttpServletRequest request) {
        return current().id();
    }

    /**
     * @return current principal
     * @throws AuthFailure when no Bearer authentication exists
     */
    public AuthenticatedUser current() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof AuthenticatedUser user)) {
            throw new AuthFailure(401, "AUTHENTICATION_REQUIRED");
        }
        return user;
    }

    /**
     * @param request current request; removes only this device's school credentials
     */
    public void clear(HttpServletRequest request) {
        clear(current());
    }

    /**
     * @param user current app identity; does not invalidate other devices
     */
    public void clear(AuthenticatedUser user) {
        values.remove(user.sessionId());
    }

    /** Invalidate only the authorization that produced the rejected read. */
    public void clear(AcademicSession school) {
        values.remove(current().sessionId(), school);
    }

    /** Reports whether the current device has usable credentials without making a school request. */
    public boolean connected(AuthenticatedUser user) {
        var school = values.get(user.sessionId());
        return school != null && school.owner().equals(user.id()) && clock.instant().isBefore(school.expires());
    }

    /** Removes expired secrets even when the client never makes another request. */
    @Scheduled(fixedDelay = 60000)
    public void purge() {
        values.entrySet().removeIf(e -> !clock.instant().isBefore(e.getValue().expires()));
    }
}
