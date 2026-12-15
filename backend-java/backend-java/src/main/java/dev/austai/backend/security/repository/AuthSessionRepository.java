package dev.austai.backend.security.repository;

import dev.austai.backend.security.model.AuthenticatedUser;
import dev.austai.backend.user.dto.UserResponse;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Repository
public class AuthSessionRepository {
    private final JdbcTemplate jdbc;

    /**
     * @param jdbc transaction-aware SQL access
     */
    public AuthSessionRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param id session UUID
     * @param user internal owner
     * @param hash digest only
     * @param device descriptive label, never identity proof
     * @param now creation
     */
    public void insert(
            UUID id, String user, String hash, String device, Instant now) {
        jdbc.update(
                "INSERT INTO"
                        + " auth_sessions(id,user_id,token_hash,device_label,created_at,expires_at)"
                        + " VALUES (?,?,?,?,?,'infinity'::timestamptz)",
                id,
                user,
                hash,
                device,
                Timestamp.from(now));
    }

    /**
     * @param hash token digest
     * @param now current instant
     * @return active session and active user
     */
    public Optional<AuthenticatedUser> find(String hash, Instant now) {
        return jdbc
                .query(
                        """
SELECT u.id,u.student_id,u.display_name,s.id AS session_id FROM auth_sessions s
JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL
AND s.expires_at>? AND u.account_status='ACTIVE'
""",
                        (rs, n) ->
                                new AuthenticatedUser(
                                        new UserResponse(
                                                rs.getString("id"),
                                                rs.getString("student_id"),
                                                rs.getString("display_name")),
                                        rs.getObject("session_id", UUID.class)),
                        hash,
                        Timestamp.from(now))
                .stream()
                .findFirst();
    }

    /**
     * @param id current session
     * @param user current owner
     * @param now revocation time
     */
    public void revoke(UUID id, String user, Instant now) {
        jdbc.update(
                "UPDATE auth_sessions SET revoked_at=?, academic_generation=NULL, academic_ciphertext=NULL"
                        + " WHERE id=? AND user_id=? AND revoked_at IS"
                        + " NULL",
                Timestamp.from(now),
                id,
                user);
    }
}
