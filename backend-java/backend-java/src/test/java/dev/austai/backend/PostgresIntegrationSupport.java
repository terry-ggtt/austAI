package dev.austai.backend;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Shared real PostgreSQL; absence of Docker fails verify rather than silently skipping it. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
abstract class PostgresIntegrationSupport {

    @org.springframework.beans.factory.annotation.Autowired
    org.springframework.jdbc.core.JdbcTemplate fixtureJdbc;

    /** Seeds synthetic ownership keys only in the disposable container. */
    @org.junit.jupiter.api.BeforeEach
    void seedUsers() {
        for (String id : java.util.List.of("alice", "bob", "local-demo")) {
            fixtureJdbc.update(
                    "INSERT INTO users(id,auth_provider,student_id,display_name,account_status)"
                            + " VALUES (?,'test',?,?,'ACTIVE') ON CONFLICT DO NOTHING",
                    id,
                    id,
                    id);
        }
    }

    /**
     * @return isolated test session for legacy import HTTP contracts
     */
    String fixtureToken() {
        String token = new dev.austai.backend.security.service.TokenCodec().generate();
        fixtureJdbc.update(
                "INSERT INTO"
                    + " auth_sessions(id,user_id,token_hash,device_label,created_at,expires_at)"
                    + " VALUES"
                    + " (?,'local-demo',?,'test',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1"
                    + " day')",
                java.util.UUID.randomUUID(),
                new dev.austai.backend.security.service.TokenCodec().hash(token));
        return token;
    }

    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine");

    static {
        POSTGRES.start();
    }

    /**
     * Connects the application to the isolated container.
     *
     * @param registry test property overrides
     */
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("aust.auth.login-per-minute", () -> 1000);
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }
}
