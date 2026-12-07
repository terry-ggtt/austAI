package dev.austai.backend.secondclassroom.repository;

import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/** Durable request deduplication and one in-flight mutation per user/activity across replicas. */
@Repository
public class SecondClassroomOperationRepository {
    private final JdbcTemplate jdbc;

    /**
     * @param jdbc existing database connection pool
     */
    public SecondClassroomOperationRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param user authenticated owner @param id client request UUID @param activity target @param
     *     operation fixed action; inserts before remote mutation
     */
    @Transactional
    public void reserve(String user, UUID id, long activity, String operation) {
        // Serialize reservation decisions across replicas without holding a lock over school I/O.
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                Object.class, user + ":" + activity);
        if ((operation.equals("ENROLL") || operation.equals("CANCEL"))
                && Boolean.TRUE.equals(jdbc.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM second_classroom_operations WHERE user_id=?"
                                + " AND activity_id=? AND operation=? AND outcome='ACKNOWLEDGED')",
                        Boolean.class, user, activity, operation))) {
            throw new SecondClassroomFailure(SecondClassroomFailure.Kind.DUPLICATE_OPERATION);
        }
        try {
            jdbc.update(
                    "INSERT INTO"
                        + " second_classroom_operations(user_id,request_id,activity_id,operation,outcome)"
                        + " VALUES (?,?,?,?, 'PENDING')",
                    user,
                    id,
                    activity,
                    operation);
        } catch (DuplicateKeyException ex) {
            throw new SecondClassroomFailure(SecondClassroomFailure.Kind.DUPLICATE_OPERATION);
        }
    }

    /**
     * @param user owner @param id reserved request @param outcome ACKNOWLEDGED, REJECTED or
     *     UNKNOWN; unknown blocks further mutations pending reconciliation
     */
    public void finish(String user, UUID id, String outcome) {
        jdbc.update(
                "UPDATE second_classroom_operations SET outcome=? WHERE user_id=? AND request_id=?",
                outcome,
                user,
                id);
    }
}
