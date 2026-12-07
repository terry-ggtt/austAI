package dev.austai.backend.schedule.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Transaction-scoped lock shared by every schedule write path, across JVMs. */
@Repository
public class ScheduleWriteLock {

    private final JdbcTemplate jdbc;

    /**
     * @param jdbc participates in the JPA transaction's datasource connection
     */
    public ScheduleWriteLock(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Serializes writes for one owner; automatically released on commit or rollback.
     *
     * @param owner trusted user identity, hashed inside PostgreSQL and never logged
     * @throws IllegalStateException when called outside a transaction
     */
    public void acquire(String owner) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Write lock requires a transaction");
        }
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", owner);
    }
}
