package dev.austai.backend.security.service;

import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.model.AuthenticatedUser;
import dev.austai.backend.security.repository.AuthSessionRepository;
import dev.austai.backend.user.dto.UserResponse;
import dev.austai.backend.user.repository.UserRepository;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.UUID;

@Service
public class AppSessionService {
    private final UserRepository users;
    private final AuthSessionRepository sessions;
    private final TokenCodec tokens;
    private final Clock clock;
    // Keep expiresAt parseable by already-installed app releases.
    private static final Instant COMPATIBILITY_EXPIRY = Instant.parse("9999-12-31T23:59:59Z");

    public record Issued(String accessToken, Instant expiresAt, AuthenticatedUser principal) {
        /**
         * @return credential-free diagnostic
         */
        @Override
        public String toString() {
            return "Issued[REDACTED]";
        }
    }

    /**
     * @param users user store
     * @param sessions session store
     * @param tokens secure token codec
     * @param clock expiry clock
     */
    public AppSessionService(
            UserRepository users,
            AuthSessionRepository sessions,
            TokenCodec tokens,
            Clock clock) {
        this.users = users;
        this.sessions = sessions;
        this.tokens = tokens;
        this.clock = clock;
    }

    /**
     * Commits user and session together; no external network inside this transaction.
     *
     * @param studentId verified identity
     * @param name verified name
     * @param device device label
     * @return one-time plaintext token and committed identity
     */
    @Transactional
    public Issued issue(String studentId, String name, String device) {
        UserResponse user = users.login(studentId, name);
        String token = tokens.generate();
        UUID id = UUID.randomUUID();
        Instant now = clock.instant();
        sessions.insert(id, user.id(), tokens.hash(token), device, now);
        return new Issued(token, COMPATIBILITY_EXPIRY, new AuthenticatedUser(user, id));
    }

    /** Reuses the device session after its owner renews a separate school authorization. */
    @Transactional(readOnly = true)
    public Issued reuse(String token, String studentId) {
        var user = authenticate(token);
        if (!studentId.equals(user.user().studentId())) {
            throw new AuthFailure(401, "IDENTITY_MISMATCH");
        }
        return new Issued(token, COMPATIBILITY_EXPIRY, user);
    }

    /**
     * @param token request bearer value
     * @return active principal
     * @throws AuthFailure if invalid
     */
    @Transactional(readOnly = true)
    public AuthenticatedUser authenticate(String token) {
        if (!token.matches("[A-Za-z0-9_-]{43}")) {
            throw new AuthFailure(401, "INVALID_TOKEN");
        }
        return sessions.find(tokens.hash(token), clock.instant())
                .orElseThrow(() -> new AuthFailure(401, "INVALID_TOKEN"));
    }

    /**
     * @param user current authenticated session; revokes only this device
     */
    @Transactional
    public void revoke(AuthenticatedUser user) {
        sessions.revoke(user.sessionId(), user.id(), clock.instant());
    }
}
