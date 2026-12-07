package dev.austai.backend.memory;

import dev.austai.backend.security.model.AuthFailure;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;

/** Explicitly authorized preferences; ownership is mandatory on every SQL statement. */
@Service
public class MemoryService {
    public record Input(String memoryType, String memoryKey, List<String> memoryValue,
                        Instant expiresAt, boolean confirmed) {}
    public record Memory(UUID memoryId, String memoryType, String memoryKey, List<String> memoryValue,
                         String source, double confidence, Instant createdAt, Instant updatedAt, Instant expiresAt) {}
    private static final Set<String> TYPES = Set.of("interest", "activity_preference", "reply_preference", "explicit_note");
    private static final Pattern SECRET = Pattern.compile("(?i)(密码|口令|密钥|token|password|api.?key|bearer|sk-[a-z0-9_-]+|eyJ[a-z0-9_-]+\\.|[a-z0-9_-]{32,})");
    private final JdbcTemplate jdbc;
    private final JsonMapper json = new JsonMapper();

    /** @param jdbc existing PostgreSQL pool; no separate database or credentials are introduced */
    public MemoryService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** @param owner verified application user @return only active owned memories, never other users' rows */
    public List<Memory> list(String owner) {
        return jdbc.query("SELECT * FROM user_memory WHERE user_id=? AND (expires_at IS NULL OR expires_at>now()) ORDER BY updated_at DESC LIMIT 100",
            (rs, row) -> new Memory(rs.getObject("memory_id", UUID.class), rs.getString("memory_type"),
                rs.getString("memory_key"), Arrays.asList(json.readValue(rs.getString("memory_value"), String[].class)),
                rs.getString("source"), rs.getDouble("confidence"), rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(), rs.getTimestamp("expires_at") == null ? null : rs.getTimestamp("expires_at").toInstant()), owner);
    }

    /**
     * @param owner authenticated user, never accepted from the request body
     * @param input explicit confirmed preference and optional expiry
     * @return stable memory ID, retaining original creation time on updates
     * @throws AuthFailure for unconfirmed, sensitive, oversized or invalid content
     */
    @Transactional
    public UUID save(String owner, Input input) {
        if (input == null || !input.confirmed()) throw new AuthFailure(400, "MEMORY_CONFIRMATION_REQUIRED");
        if (input.memoryType() == null || !TYPES.contains(input.memoryType()) || input.memoryKey() == null
                || !input.memoryKey().matches("[a-z][a-z0-9_]{0,79}") || input.memoryValue() == null
                || input.memoryValue().isEmpty() || input.memoryValue().size() > 10
                || input.expiresAt() != null && !input.expiresAt().isAfter(Instant.now())
                || input.memoryValue().stream().anyMatch(v -> v == null || v.isBlank() || v.length()>300 || SECRET.matcher(v).find())
                || SECRET.matcher(input.memoryKey()).find()) throw new AuthFailure(400, "MEMORY_INVALID");
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class, "memory:" + owner);
        if (jdbc.queryForObject("SELECT count(*) FROM user_memory WHERE user_id=?", Integer.class, owner) >= 100
                && !Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM user_memory WHERE user_id=? AND memory_type=? AND memory_key=?)",
                    Boolean.class, owner, input.memoryType(), input.memoryKey()))) throw new AuthFailure(409, "MEMORY_LIMIT");
        return jdbc.queryForObject("INSERT INTO user_memory(memory_id,user_id,memory_type,memory_key,memory_value,source,confidence,expires_at)"
                + " VALUES (?,?,?,?,?::jsonb,'explicit_user_instruction',1,?) ON CONFLICT(user_id,memory_type,memory_key)"
                + " DO UPDATE SET memory_value=EXCLUDED.memory_value,updated_at=now(),expires_at=EXCLUDED.expires_at RETURNING memory_id",
                UUID.class, UUID.randomUUID(), owner, input.memoryType(), input.memoryKey(), json.writeValueAsString(input.memoryValue()),
                input.expiresAt() == null ? null : java.sql.Timestamp.from(input.expiresAt()));
    }

    /** @param owner authenticated user @param id exact owned memory @return true only if this user's row was deleted */
    public boolean delete(String owner, UUID id) {
        return jdbc.update("DELETE FROM user_memory WHERE user_id=? AND memory_id=?", owner, id) == 1;
    }

    /** @param owner authenticated user @return removed row count; caller must require explicit clear-all confirmation */
    public int clear(String owner) { return jdbc.update("DELETE FROM user_memory WHERE user_id=?", owner); }
}
