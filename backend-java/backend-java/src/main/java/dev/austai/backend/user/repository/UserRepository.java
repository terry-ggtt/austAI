package dev.austai.backend.user.repository;

import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.user.dto.UserResponse;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.UUID;

@Repository
public class UserRepository {
    private final JdbcTemplate jdbc;

    /**
     * @param jdbc transactional database access
     */
    public UserRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Atomic upsert serializes concurrent first logins without reviving disabled accounts.
     *
     * @param studentId school-verified identity
     * @param name school-verified display name
     * @return active internal user
     * @throws AuthFailure if disabled
     */
    public UserResponse login(String studentId, String name) {
        var rows =
                jdbc.query(
                        """
INSERT INTO users(id, auth_provider, student_id, display_name, account_status, last_login_at)
VALUES (?, 'aust', ?, ?, 'ACTIVE', CURRENT_TIMESTAMP)
ON CONFLICT (auth_provider, student_id) DO UPDATE
SET display_name=EXCLUDED.display_name, updated_at=CURRENT_TIMESTAMP,
    last_login_at=CURRENT_TIMESTAMP
WHERE users.account_status='ACTIVE'
RETURNING id, student_id, display_name
""",
                        (rs, n) ->
                                new UserResponse(rs.getString(1), rs.getString(2), rs.getString(3)),
                        UUID.randomUUID().toString(),
                        studentId,
                        name);
        if (rows.isEmpty()) {
            throw new AuthFailure(403, "ACCOUNT_DISABLED");
        }
        return rows.getFirst();
    }
}
