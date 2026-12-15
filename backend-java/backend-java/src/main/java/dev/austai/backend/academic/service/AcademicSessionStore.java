package dev.austai.backend.academic.service;

import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.service.SecondClassroomTokenCipher;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.model.AuthenticatedUser;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Repository
public class AcademicSessionStore {
    private final JdbcTemplate jdbc;
    private final SecondClassroomTokenCipher cipher;
    private final ObjectMapper json;

    private record Credentials(String token, String secret, List<String> projects, String expires) {
        @Override public String toString() { return "Credentials[REDACTED]"; }
    }

    public AcademicSessionStore(JdbcTemplate jdbc, SecondClassroomTokenCipher cipher, ObjectMapper json) {
        this.jdbc = jdbc;
        this.cipher = cipher;
        this.json = json;
    }

    boolean enabled() { return cipher.configured(); }

    private String context(AuthenticatedUser user, UUID generation) {
        return "academic:" + user.id() + ":" + user.sessionId() + ":" + generation;
    }

    void save(AuthenticatedUser user, AcademicSession school) {
        var value = new Credentials(school.token(), school.secret(), school.projects(), school.expires().toString());
        var encrypted = cipher.encrypt(context(user, school.generation()), json.writeValueAsString(value));
        int changed = jdbc.update("""
                UPDATE auth_sessions SET academic_generation = ?, academic_ciphertext = ?
                WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
                """, school.generation(), encrypted, user.sessionId(), user.id());
        if (changed != 1) throw new AuthFailure(401, "INVALID_TOKEN");
    }

    AcademicSession find(AuthenticatedUser user) {
        return jdbc.query("""
                SELECT academic_generation, academic_ciphertext FROM auth_sessions
                WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
                AND academic_generation IS NOT NULL
                """, (rs, n) -> {
            var generation = rs.getObject("academic_generation", UUID.class);
            try {
                var value = json.readValue(cipher.decrypt(context(user, generation),
                        rs.getString("academic_ciphertext")), Credentials.class);
                return new AcademicSession(user.user().studentId(), user.user().displayName(), user.id(),
                        value.token(), value.secret(), value.projects(), Instant.parse(value.expires()), generation);
            } catch (SecondClassroomFailure | tools.jackson.core.JacksonException | java.time.DateTimeException e) {
                throw new AuthFailure(503, "AUTH_STORAGE_UNAVAILABLE");
            }
        }, user.sessionId(), user.id()).stream().findFirst().orElse(null);
    }

    void clear(AuthenticatedUser user, UUID generation) {
        var sql = """
                UPDATE auth_sessions SET academic_generation = NULL, academic_ciphertext = NULL
                WHERE id = ? AND user_id = ?
                """;
        if (generation == null) jdbc.update(sql, user.sessionId(), user.id());
        else jdbc.update(sql + " AND academic_generation = ?", user.sessionId(), user.id(), generation);
    }
}
