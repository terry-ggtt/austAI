package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.service.ScheduleService;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

class SchedulePersistenceIT extends PostgresIntegrationSupport {

    @Autowired ScheduleService service;

    @Autowired JdbcTemplate jdbc;

    @Value("${local.server.port}")
    int port;

    /** Clears only the isolated test container's table. */
    @BeforeEach
    void clear() {
        jdbc.update("DELETE FROM course_sessions");
    }

    /**
     * Creates a source-shaped synthetic course.
     *
     * @param lesson external course identifier
     * @param day November day
     * @param name display name
     * @return test DTO
     */
    private CourseSession course(String lesson, int day, String name) {
        return new CourseSession(
                "340",
                lesson,
                "CS",
                name,
                LocalDate.of(2026, 11, day),
                LocalTime.of(8, 0),
                LocalTime.of(9, 40),
                1,
                2,
                "A101",
                "Demo",
                List.of(Map.of("name", "A101", "id", "r1")),
                List.of(Map.of("name", "Demo", "id", "t1")));
    }

    /**
     * Reads an owner's November data.
     *
     * @param owner trusted test owner
     * @return ordered courses
     */
    private List<CourseSession> read(String owner) {
        return service.findBetween(owner, LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30));
    }

    /** Verifies idempotency, mutable field updates and structured JSON preservation. */
    @Test
    void upsertsAndPreservesIdentity() {
        service.importCourses("alice", "340", List.of(course("one", 9, "Before")));
        var original = jdbc.queryForMap("SELECT id,created_at FROM course_sessions");
        service.importCourses("alice", "340", List.of(course("one", 9, "Before")));
        service.importCourses("alice", "340", List.of(course("one", 9, "After")));
        assertEquals(1, read("alice").size());
        assertEquals("After", read("alice").getFirst().courseName());
        assertEquals("r1", read("alice").getFirst().rooms().getFirst().get("id"));
        assertEquals(original, jdbc.queryForMap("SELECT id,created_at FROM course_sessions"));
    }

    /** Verifies partial imports cannot erase other weeks; reads are ordered and bounded. */
    @Test
    void preservesOtherWeeksAndSorts() {
        service.importCourses(
                "alice", "340", List.of(course("later", 23, "Later"), course("early", 9, "Early")));
        service.importCourses("alice", "340", List.of(course("early", 9, "Changed")));
        assertEquals(
                List.of("Changed", "Later"),
                read("alice").stream().map(CourseSession::courseName).toList());
        assertEquals(
                1,
                service.findBetween("alice", LocalDate.of(2026, 11, 9), LocalDate.of(2026, 11, 15))
                        .size());
        assertTrue(
                service.findBetween("alice", LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 2))
                        .isEmpty());
    }

    /** Verifies both uniqueness and queries include owner scope. */
    @Test
    void isolatesUsers() {
        service.importCourses("alice", "340", List.of(course("same", 9, "Alice")));
        service.importCourses("bob", "340", List.of(course("same", 9, "Bob")));
        assertEquals("Alice", read("alice").getFirst().courseName());
        assertEquals("Bob", read("bob").getFirst().courseName());
        assertTrue(read("charlie").isEmpty());
    }

    /** Forces a database failure after an earlier update and confirms complete rollback. */
    @Test
    void rollsBackWholeBatch() {
        service.importCourses("alice", "340", List.of(course("a", 9, "Original")));
        jdbc.execute(
                "ALTER TABLE course_sessions ADD CONSTRAINT test_failure CHECK (course_name <>"
                        + " 'FAIL_TEST')");
        try {
            assertThrows(
                    DataIntegrityViolationException.class,
                    () ->
                            service.importCourses(
                                    "alice",
                                    "340",
                                    List.of(
                                            course("a", 9, "Updated"),
                                            course("z", 10, "FAIL_TEST"))));
            assertEquals(1, read("alice").size());
            assertEquals("Original", read("alice").getFirst().courseName());
        } finally {
            jdbc.execute("ALTER TABLE course_sessions DROP CONSTRAINT test_failure");
        }
    }

    /**
     * Competing imports of one occurrence must both succeed with one persisted row.
     *
     * @throws Exception for executor or database failures
     */
    @Test
    void handlesConcurrentImports() throws Exception {
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CountDownLatch(1);
            Callable<Integer> task =
                    () -> {
                        gate.await();
                        return service.importCourses(
                                "alice", "340", List.of(course("one", 9, "Course")));
                    };
            var a = pool.submit(task);
            var b = pool.submit(task);
            gate.countDown();
            assertEquals(1, a.get(30, TimeUnit.SECONDS));
            assertEquals(1, b.get(30, TimeUnit.SECONDS));
            assertEquals(1, read("alice").size());
        }
    }

    /**
     * Validates actual HTTP serialization, input errors, server-selected owner and health.
     *
     * @throws Exception for HTTP failures
     */
    @Test
    void httpContract() throws Exception {
        var client = HttpClient.newHttpClient();
        String body =
                """
[{"semesterId":"340","lessonId":"http","courseName":"HTTP Demo","date":"2026-11-09",
  "startTime":"08:00","endTime":"09:40","ownerId":"attacker"}]
""";
        var request =
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/schedule/import?semesterId=340"))
                        .header("Authorization", "Bearer " + fixtureToken())
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body))
                        .build();
        assertEquals(200, client.send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertTrue(read("attacker").isEmpty());
        assertEquals(1, read("local-demo").size());
        for (String invalid :
                List.of(
                        body.replace("HTTP Demo", " "),
                        body.replace("09:40", "07:00"),
                        body.replace("2026-11-09", "bad-date"))) {
            var bad =
                    HttpRequest.newBuilder(request.uri())
                            .header("Authorization", "Bearer " + fixtureToken())
                            .header("Content-Type", "application/json")
                            .POST(HttpRequest.BodyPublishers.ofString(invalid))
                            .build();
            var response = client.send(bad, HttpResponse.BodyHandlers.ofString());
            assertEquals(400, response.statusCode());
            assertTrue(response.body().contains("INVALID_REQUEST"));
        }
        var query =
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/schedule?start=2026-11-09&end=2026-11-09"))
                        .header("Authorization", "Bearer " + fixtureToken())
                        .GET()
                        .build();
        var result = client.send(query, HttpResponse.BodyHandlers.ofString());
        assertEquals(200, result.statusCode());
        assertTrue(result.body().contains("HTTP Demo"));
        var health =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/health"))
                        .header("Authorization", "Bearer " + fixtureToken())
                        .GET()
                        .build();
        assertEquals(200, client.send(health, HttpResponse.BodyHandlers.ofString()).statusCode());
    }
}
