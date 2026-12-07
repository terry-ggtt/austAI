package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.austai.backend.academic.adapter.AcademicScheduleAdapter;
import dev.austai.backend.schedule.service.ScheduleService;
import dev.austai.backend.schedule.service.ScheduleSyncService;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

class AcademicScheduleSyncIT extends PostgresIntegrationSupport {

    @Autowired AcademicScheduleAdapter adapter;

    @Autowired ScheduleSyncService sync;

    @Autowired ScheduleService schedules;

    @Autowired JdbcTemplate jdbc;

    @Value("${local.server.port}")
    int port;

    /** Clears only the disposable test database. */
    @BeforeEach
    void clear() {
        jdbc.update("DELETE FROM course_sessions");
    }

    /**
     * @param owner trusted test owner
     * @param rows synthetic source data
     * @return transactional statistics
     */
    private ScheduleSyncService.SyncResult apply(String owner, ArrayNode rows) {
        return sync.sync(
                owner, "340", adapter.parse("340", AcademicFixtures.envelope(rows.toString())));
    }

    /**
     * Verifies insert, unchanged, update and immutable audit fields.
     *
     * @throws Exception for fixture failures
     */
    @Test
    void classifiesAndPreservesUnchangedRows() throws Exception {
        var rows = AcademicFixtures.rows();
        assertEquals(new ScheduleSyncService.SyncResult(2, 2, 0, 0, 0), apply("alice", rows));
        var before =
                jdbc.queryForList(
                        "SELECT id,created_at,updated_at FROM course_sessions ORDER BY id");
        assertEquals(new ScheduleSyncService.SyncResult(2, 0, 0, 2, 0), apply("alice", rows));
        assertEquals(
                before,
                jdbc.queryForList(
                        "SELECT id,created_at,updated_at FROM course_sessions ORDER BY id"));
        ((ObjectNode) rows.get(0).get("rooms").get(1)).put("name", "Changed second room");
        ((ObjectNode) rows.get(0).get("teachers").get(1)).put("name", "Changed second teacher");
        assertEquals(new ScheduleSyncService.SyncResult(2, 0, 1, 1, 0), apply("alice", rows));
        var result =
                schedules.findBetween(
                        "alice", LocalDate.of(2026, 11, 9), LocalDate.of(2026, 11, 9));
        assertEquals("Changed second room", result.getFirst().rooms().get(1).get("name"));
    }

    /**
     * Same external lesson remains separate across dates, start times, owners and semesters.
     *
     * @throws Exception for fixture failures
     */
    @Test
    void scopesOccurrenceIdentityAndSorts() throws Exception {
        var rows = AcademicFixtures.rows();
        var later = rows.get(0).deepCopy();
        ((ObjectNode) later).put("start_time", "10:00").put("end_time", "11:40");
        rows.add(later);
        assertEquals(3, apply("alice", rows).inserted());
        assertEquals(3, apply("bob", rows).inserted());
        sync.sync("alice", "341", adapter.parse("341", AcademicFixtures.envelope(rows.toString())));
        assertEquals(
                3,
                jdbc.queryForObject(
                        "SELECT count(*) FROM course_sessions WHERE owner_id='alice' AND"
                                + " semester_id='340'",
                        Integer.class));
        var result =
                schedules.findBetween("bob", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30));
        assertEquals(LocalTime.of(8, 0), result.get(0).startTime());
        assertEquals(LocalTime.of(10, 0), result.get(1).startTime());
        assertEquals(LocalDate.of(2026, 11, 23), result.get(2).date());
    }

    /**
     * Partial imports and empty successful responses never delete existing courses.
     *
     * @throws Exception for fixture failures
     */
    @Test
    void preservesOtherWeeks() throws Exception {
        var rows = AcademicFixtures.rows();
        apply("alice", rows);
        rows.remove(1);
        ((ObjectNode) rows.get(0)).put("course_name", "Changed");
        assertEquals(1, apply("alice", rows).updated());
        apply("alice", AcademicFixtures.JSON.createArrayNode());
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
    }

    /**
     * Reports exact duplicates separately and rejects conflicting records before writes.
     *
     * @throws Exception for fixture failures
     */
    @Test
    void handlesBatchDuplicates() throws Exception {
        var rows = AcademicFixtures.rows();
        rows.add(rows.get(0).deepCopy());
        assertEquals(new ScheduleSyncService.SyncResult(2, 2, 0, 0, 1), apply("alice", rows));
        ((ObjectNode) rows.get(2)).put("course_name", "Conflicting");
        assertThrows(IllegalArgumentException.class, () -> apply("alice", rows));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
    }

    /**
     * A later failing SQL statement rolls back earlier modifications in the same sync.
     *
     * @throws Exception for fixture failures
     */
    @Test
    void rollsBackSync() throws Exception {
        var rows = AcademicFixtures.rows();
        apply("alice", rows);
        jdbc.execute(
                "ALTER TABLE course_sessions ADD CONSTRAINT sync_failure CHECK (course_name <>"
                        + " 'FAIL_TEST')");
        try {
            ((ObjectNode) rows.get(0)).put("course_name", "Changed");
            ((ObjectNode) rows.get(1)).put("course_name", "FAIL_TEST");
            assertThrows(DataIntegrityViolationException.class, () -> apply("alice", rows));
            assertEquals(
                    2,
                    jdbc.queryForObject(
                            "SELECT count(*) FROM course_sessions WHERE course_name='Synthetic"
                                    + " Course'",
                            Integer.class));
        } finally {
            jdbc.execute("ALTER TABLE course_sessions DROP CONSTRAINT sync_failure");
        }
    }

    /**
     * Locks protect statistics as well as uniqueness across simultaneous requests.
     *
     * @throws Exception for concurrent task or fixture failures
     */
    @Test
    void concurrentStatsAreConsistent() throws Exception {
        var courses =
                adapter.parse("340", AcademicFixtures.envelope(AcademicFixtures.rows().toString()));
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CountDownLatch(1);
            Callable<ScheduleSyncService.SyncResult> task =
                    () -> {
                        gate.await();
                        return sync.sync("alice", "340", courses);
                    };
            var a = pool.submit(task);
            var b = pool.submit(task);
            gate.countDown();
            var first = a.get(20, TimeUnit.SECONDS);
            var second = b.get(20, TimeUnit.SECONDS);
            assertEquals(2, first.inserted() + second.inserted());
            assertEquals(2, first.unchanged() + second.unchanged());
        }
    }

    /**
     * Sends fixed-length or chunked JSON to the actual HTTP endpoint.
     *
     * @param body request text
     * @param chunked whether to omit Content-Length
     * @return HTTP response
     * @throws Exception for transport failure
     */
    private HttpResponse<String> post(String body, boolean chunked) throws Exception {
        var publisher =
                chunked
                        ? HttpRequest.BodyPublishers.ofInputStream(
                                () ->
                                        new ByteArrayInputStream(
                                                body.getBytes(StandardCharsets.UTF_8)))
                        : HttpRequest.BodyPublishers.ofString(body);
        var request =
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/schedule/import/academic"))
                        .header("Authorization", "Bearer " + fixtureToken())
                        .header("Content-Type", "application/json")
                        .POST(publisher)
                        .build();
        return HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
    }

    /**
     * Covers public counts, strict errors, request size limits and no client-selected user.
     *
     * @throws Exception for HTTP or fixture failures
     */
    @Test
    void httpContractAndLimits() throws Exception {
        var body =
                AcademicFixtures.JSON.readTree(AcademicFixtures.request(AcademicFixtures.rows()));
        ((ObjectNode) body).put("ownerId", "attacker");
        var first = post(body.toString(), false);
        assertEquals(200, first.statusCode());
        assertEquals(2, AcademicFixtures.JSON.readTree(first.body()).get("inserted").intValue());
        var again = post(body.toString(), true);
        assertEquals(200, again.statusCode());
        assertEquals(2, AcademicFixtures.JSON.readTree(again.body()).get("unchanged").intValue());
        assertEquals(
                0,
                jdbc.queryForObject(
                        "SELECT count(*) FROM course_sessions WHERE owner_id='attacker'",
                        Integer.class));
        var bad =
                post(
                        "{\"semesterId\":\"340\",\"response\":{\"err_code\":\"00000\",\"business_data\":\"!!!!\"}}",
                        false);
        assertEquals(400, bad.statusCode());
        assertTrue(bad.body().contains("INVALID_BASE64"));
        assertEquals(400, post("{}", false).statusCode());
        for (boolean chunked : List.of(false, true)) {
            var tooLarge = post(" ".repeat(2 * 1024 * 1024 + 1), chunked);
            assertEquals(413, tooLarge.statusCode());
            assertTrue(tooLarge.body().contains("PAYLOAD_TOO_LARGE"));
        }
    }
}
