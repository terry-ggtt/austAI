package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.model.SecondClassroomSession;
import dev.austai.backend.secondclassroom.repository.SecondClassroomSessionRepository;
import dev.austai.backend.security.model.*;

import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.util.function.Function;

@Service
public class SecondClassroomSessionService {
    private final SecondClassroomSessionRepository repository;
    private final SecondClassroomTokenCipher cipher;

    /**
     * @param repository isolated persistence
     * @param cipher credential encryption
     */
    public SecondClassroomSessionService(
            SecondClassroomSessionRepository repository, SecondClassroomTokenCipher cipher) {
        this.repository = repository;
        this.cipher = cipher;
    }

    /**
     * @return existing app-authenticated identity; no caller-controlled owner parameter
     */
    public AuthenticatedUser current() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null
                || !auth.isAuthenticated()
                || !(auth.getPrincipal() instanceof AuthenticatedUser user))
            throw new AuthFailure(401, "AUTHENTICATION_REQUIRED");
        return user;
    }

    /**
     * @return active current-user session; no JWT expiry assumptions
     */
    public SecondClassroomSession require() {
        var user = current();
        var row =
                repository.find(user.id()).orElseThrow(() -> new SecondClassroomFailure(NOT_BOUND));
        if (!row.status().equals("ACTIVE")) throw new SecondClassroomFailure(UNAUTHORIZED);
        if (!row.userId().equals(user.id()) || !row.studentCode().equals(user.user().studentId()))
            throw new SecondClassroomFailure(ACCOUNT_MISMATCH);
        return row;
    }

    /**
     * @param row current session
     * @param action transient credential consumer
     * @param <T> result type
     * @return result; explicit HTTP 401 invalidates only this generation
     */
    public <T> T execute(SecondClassroomSession row, Function<String, T> action) {
        try {
            return action.apply(cipher.decrypt(row.userId(), row.encryptedToken()));
        } catch (SecondClassroomFailure e) {
            if (e.kind() == UNAUTHORIZED) repository.invalidate(row);
            throw e;
        }
    }

    /** Deletes current user's local session; does not revoke upstream JWT. */
    public void delete() {
        repository.delete(current().id());
    }

    /**
     * @return local binding state without exposing token or claiming live validity
     */
    public java.util.Map<String, Object> status() {
        var row = repository.find(current().id());
        var result = new java.util.LinkedHashMap<String, Object>(java.util.Map.of(
                "bound",
                row.isPresent(),
                "status",
                row.map(SecondClassroomSession::status).orElse("NOT_BOUND"),
                "verification",
                "LOCAL_ONLY"));
        row.ifPresent(session -> result.put("verifiedAt", session.verifiedAt()));
        return result;
    }

    /**
     * @param row failed credential generation; invalidates only that generation
     */
    public void invalidate(SecondClassroomSession row) {
        repository.invalidate(row);
    }
}
