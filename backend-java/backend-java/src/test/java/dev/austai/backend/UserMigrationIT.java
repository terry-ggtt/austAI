package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import java.sql.DriverManager;

class UserMigrationIT extends PostgresIntegrationSupport {
    /** Upgrade synthetic V19 courses to V21 and verify prior ownership, revisions and repeatability. */
    @Test
    void upgradesBetaFromV19() throws Exception {
        var schema = "beta_" + java.util.UUID.randomUUID().toString().replace("-", "");
        var config = Flyway.configure().dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .schemas(schema).defaultSchema(schema);
        config.target("19").load().migrate();
        try (var db = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
             var sql = db.createStatement()) {
            sql.execute("SET search_path TO " + schema);
            sql.execute("INSERT INTO users(id,auth_provider,student_id,display_name,account_status) VALUES ('fixture','test','fixture','Fixture','ACTIVE')");
            sql.execute("INSERT INTO manual_courses(id,user_id,semester_id,definition,created_by) VALUES (gen_random_uuid(),'fixture','test','{}','fixture')");
            var flyway = config.target("21").load();
            assertEquals(2, flyway.migrate().migrationsExecuted);
            flyway.validate();
            assertEquals(0, flyway.migrate().migrationsExecuted);
            try (var rows = sql.executeQuery("SELECT revision FROM manual_courses WHERE user_id='fixture'")) {
                assertTrue(rows.next());
                assertEquals(0, rows.getLong(1));
            }
            try (var rows = sql.executeQuery("SELECT count(*) FROM notice_source WHERE code IN ('aust_sports_open','aust_sports_events','aust_sports_testing','aust_grad_notices','aust_grad_training','aust_student_affairs','aust_youth_notices','aust_logistics_notices')")) {
                assertTrue(rows.next());
                assertEquals(8, rows.getInt(1));
            }
        }
    }
    /**
     * Replays V1/V2 data followed by V3 in an isolated schema, never the user's database.
     *
     * @throws Exception SQL or migration error
     */
    @Test
    void preservesHistoricalOwners() throws Exception {
        String schema = "migration_" + java.util.UUID.randomUUID().toString().replace("-", "");
        var base =
                Flyway.configure()
                        .dataSource(
                                POSTGRES.getJdbcUrl(),
                                POSTGRES.getUsername(),
                                POSTGRES.getPassword())
                        .schemas(schema)
                        .defaultSchema(schema)
                        .target("2")
                        .load();
        base.migrate();
        try (var connection =
                        DriverManager.getConnection(
                                POSTGRES.getJdbcUrl(),
                                POSTGRES.getUsername(),
                                POSTGRES.getPassword());
                var statement = connection.createStatement()) {
            statement.execute("SET search_path TO " + schema);
            statement.execute(
                    "INSERT INTO"
                        + " course_sessions(owner_id,semester_id,lesson_id,course_name,class_date,start_time,end_time)"
                        + " VALUES"
                        + " ('local-demo','340','demo','Demo','2026-11-01','08:00','09:00'),('historical-hash','340','old','Old','2026-11-01','08:00','09:00')");
            Flyway.configure()
                    .dataSource(
                            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                    .schemas(schema)
                    .defaultSchema(schema)
                    .load()
                    .migrate();
            try (var rows =
                    statement.executeQuery(
                            "SELECT count(*) FROM course_sessions c JOIN users u ON c.owner_id=u.id"
                                + " WHERE u.auth_provider='legacy' AND u.account_status='DISABLED'"
                                + " AND u.student_id IS NULL")) {
                assertTrue(rows.next());
                assertEquals(2, rows.getInt(1));
            }
            assertThrows(
                    java.sql.SQLException.class,
                    () ->
                            statement.execute(
                                    "INSERT INTO"
                                        + " course_sessions(owner_id,semester_id,lesson_id,course_name,class_date,start_time,end_time)"
                                        + " VALUES"
                                        + " ('unknown','340','x','X','2026-11-01','08:00','09:00')"));
            statement.execute("DROP SCHEMA " + schema + " CASCADE");
        }
    }
}
