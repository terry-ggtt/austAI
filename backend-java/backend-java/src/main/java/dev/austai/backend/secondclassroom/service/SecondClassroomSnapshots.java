package dev.austai.backend.secondclassroom.service;

import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.function.Supplier;

/** Persists the last verified projection per operation; does not silently substitute stale personal data. */
@Service
public class SecondClassroomSnapshots {
    public enum Operation { ACTIVITIES, DETAIL, ENROLLMENTS, PARTICIPANT, TRANSCRIPT }
    public record Status(String operation, String status, Instant attemptedAt, Instant lastSuccessAt, String errorCode) {}

    private final SecondClassroomSessionService sessions;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    /** Binds the independent session, database and safe projection codec. */
    public SecondClassroomSnapshots(SecondClassroomSessionService sessions, JdbcTemplate jdbc, ObjectMapper json, Clock clock) {
        this.sessions = sessions;
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    /** Performs one authorized read and records status for the same generation without caching upstream faults as data. */
    public <T> T track(Operation operation, Supplier<T> loader) {
        dev.austai.backend.secondclassroom.model.SecondClassroomSession session;
        try {
            session = sessions.require();
        } catch (SecondClassroomFailure error) {
            return loader.get();
        }
        var timestamp = Timestamp.from(clock.instant());
        try {
            var data = loader.get();
            var body = json.writeValueAsString(data);
            store(session.userId(), session.generation(), operation, timestamp, null, body.length() <= 262144 ? body : null);
            return data;
        } catch (SecondClassroomFailure error) {
            store(session.userId(), session.generation(), operation, timestamp, error.kind().name(), null);
            throw error;
        }
    }

    /** Exposes status of recent reads for this user and binding only, never private cached JSON. */
    public List<Status> status() {
        return jdbc.query("""
                SELECT snapshots.operation, snapshots.status, attempted_at, last_success_at, error_code
                FROM second_classroom_read_snapshots snapshots JOIN second_classroom_sessions binding
                    ON binding.user_id=snapshots.user_id AND binding.generation=snapshots.generation
                WHERE snapshots.user_id=? ORDER BY snapshots.operation
                """, (rs, index) -> new Status(rs.getString(1), rs.getString(2), rs.getTimestamp(3).toInstant(),
                rs.getTimestamp(4) == null ? null : rs.getTimestamp(4).toInstant(), rs.getString(5)), sessions.current().id());
    }

    /** Purges payloads belonging to an obsolete or expired snapshot without retaining private response history. */
    @Scheduled(fixedDelay = 3600000)
    public void purge() {
        jdbc.update("""
                DELETE FROM second_classroom_read_snapshots snapshots USING second_classroom_sessions session
                WHERE snapshots.user_id=session.user_id AND (snapshots.generation<>session.generation
                    OR snapshots.attempted_at < now() - interval '7 days')
                """);
        jdbc.update("""
                UPDATE second_classroom_read_snapshots SET payload=NULL
                WHERE payload IS NOT NULL AND last_success_at < now() - interval '7 days'
                """);
    }

    /** Updates the bounded cache slot while fencing off outdated generations and late completions. */
    private void store(String userId, java.util.UUID generation, Operation operation, Timestamp attempted, String errorCode, String jsonBody) {
        boolean success = errorCode == null;
        jdbc.update("""
                INSERT INTO second_classroom_read_snapshots AS cache(user_id,operation,generation,status,error_code,attempted_at,last_success_at,payload)
                SELECT user_id,?,generation,?,?,?,?,?::jsonb FROM second_classroom_sessions WHERE user_id=? AND generation=?
                ON CONFLICT(user_id,operation) DO UPDATE SET generation=excluded.generation, status=excluded.status,
                    attempted_at=excluded.attempted_at, error_code=excluded.error_code,
                    last_success_at=CASE WHEN excluded.status='SUCCESS' OR cache.generation<>excluded.generation
                        THEN excluded.last_success_at ELSE cache.last_success_at END,
                    payload=CASE WHEN excluded.status='SUCCESS' OR cache.generation<>excluded.generation
                        THEN excluded.payload ELSE cache.payload END
                WHERE cache.generation<>excluded.generation OR excluded.attempted_at>=cache.attempted_at
                """,
                operation.name(), success ? "SUCCESS" : "FAILED", errorCode, attempted, success ? attempted : null, jsonBody, userId, generation);
    }
}
