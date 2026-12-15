package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.austai.backend.academic.client.AcademicAuthClient;
import dev.austai.backend.academic.client.AcademicScheduleClient;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.academic.service.AcademicSessionService;
import dev.austai.backend.academic.service.AcademicSessionStore;
import dev.austai.backend.secondclassroom.service.SecondClassroomTokenCipher;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import dev.austai.backend.schedule.service.ScheduleService;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.service.AppSessionService;

import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.List;
import java.util.UUID;

@org.springframework.test.context.TestPropertySource(properties = {
    "AUST_ACADEMIC_TERM_ID=340", "AUST_ACADEMIC_TERM_NAME=Test Term",
    "AUST_ACADEMIC_TERM_START=2026-11-02", "AUST_ACADEMIC_TERM_END=2026-11-30"})
@org.springframework.context.annotation.Import(AppAuthenticationIT.TestClock.class)
class AppAuthenticationIT extends PostgresIntegrationSupport {
    @org.springframework.boot.test.context.TestConfiguration
    static class TestClock {
        /** Pins evaluation inside the synthetic semester used by the test cases. */
        @org.springframework.context.annotation.Bean
        @org.springframework.context.annotation.Primary
        Clock timetableFixtureClock() {
            return Clock.fixed(Instant.parse("2026-11-16T00:00:00Z"), ZoneOffset.UTC);
        }
    }

    @Autowired AppSessionService sessions;
    @Autowired JdbcTemplate jdbc;
    @Autowired ScheduleService courses;
    @Autowired dev.austai.backend.schedule.service.AcademicTimetableService timetable;
    @Autowired dev.austai.backend.academic.adapter.AcademicScheduleAdapter adapter;
    @Autowired WebApplicationContext context;
    @MockitoBean AcademicAuthClient auth;
    @MockitoBean AcademicScheduleClient school;
    @Autowired Clock clock;

    @Value("${local.server.port}")
    int port;

    final HttpClient http = HttpClient.newHttpClient();

    /** Verifies claimed date coverage, timetable correction and per-account detail access over HTTP. */
    @Test
    void privateTimetableCoverageAndCorrectedOccurrences() throws Exception {
        var owner = sessions.issue("v2-owner", "Synthetic owner", "test");
        var other = sessions.issue("v2-other", "Synthetic other", "test");
        markTerm(owner.principal().id());
        markTerm(other.principal().id());
        var parsed = adapter.parse("340", AcademicFixtures.envelope(AcademicFixtures.rows().toString()));
        var day = parsed.getFirst().date();
        var last = parsed.stream().map(item -> item.date()).max(LocalDate::compareTo).orElseThrow();
        String url = "/api/v1/academic/timetable?start=" + day + "&end=" + last;
        assertEquals(401, send(url, null, "GET", "").statusCode());
        assertEquals(404, send(url + "&semesterId=history", owner.accessToken(), "GET", "").statusCode());
        assertTrue(send(url, owner.accessToken(), "GET", "").body().contains("SYNC_STALE"));
        timetable.synchronize(owner.principal().id(), "340", day, last, parsed, clock.instant().minusSeconds(2));
        assertTrue(send(url, owner.accessToken(), "GET", "").body().contains("SYNC_STALE"));
        jdbc.update("""
                UPDATE current_schedule_sync SET weekly_snapshot_verified=true, status='SUCCESS', success_semester_id=semester_id,
                    success_term_started_on=term_started_on, last_success_at=? WHERE user_id=?
                """, java.sql.Timestamp.from(clock.instant()), owner.principal().id());
        var snapshot = AcademicFixtures.JSON.readTree(send(url, owner.accessToken(), "GET", "").body());
        assertEquals("READY", snapshot.get("status").asString());
        long occurrence = snapshot.get("courses").get(0).get("id").asLong();
        String target = "/api/v1/academic/timetable/" + occurrence;
        assertEquals(200, send(target, owner.accessToken(), "GET", "").statusCode());
        assertEquals(404, send(target, other.accessToken(), "GET", "").statusCode());
        timetable.synchronize(owner.principal().id(), "340", day, last, List.of(), clock.instant());
        assertTrue(send(url, owner.accessToken(), "GET", "").body().contains("NO_DATA"));
        assertEquals(404, send(target, owner.accessToken(), "GET", "").statusCode());
        assertEquals(parsed.size(), courses.findBetween(owner.principal().id(), day, last).size());
    }

    /** Seeds the test-only current-term verification without school traffic. */
    void markTerm(String owner) {
        jdbc.update("INSERT INTO current_schedule_sync(user_id,semester_id,term_started_on,job_id,status) VALUES (?,'340',DATE '2026-11-02',?,'FAILED')",
                owner, java.util.UUID.randomUUID());
    }

    /** Uses the real current-term routes and PostgreSQL to test preview, conflict, confirmation, and ownership. */
    @Test
    void manualCoursesRequireConfirmationAndSurviveOfficialRefresh() throws Exception {
        var owner = sessions.issue("manual-owner", "Synthetic", "test");
        var other = sessions.issue("manual-other", "Synthetic", "test");
        var ownerId = owner.principal().id();
        markTerm(ownerId);
        markTerm(other.principal().id());
        var official = adapter.parse("340", AcademicFixtures.envelope(AcademicFixtures.rows().toString())).getFirst();
        var day = official.date();
        timetable.synchronize(ownerId, "340", day, day, List.of(official), clock.instant().minusSeconds(3));
        var base = "/api/v1/academic/schedule/manual-courses";
        var input = """
                {"name":"A test lab","location":"A302","date":"%s","startTime":"%s","endTime":"%s"}
                """.formatted(day, official.startTime(), official.endTime());
        var draft = send(base + "/drafts", owner.accessToken(), "POST", input);
        assertEquals(200, draft.statusCode(), draft.body());
        var preview = AcademicFixtures.JSON.readTree(draft.body());
        assertEquals(1, preview.path("conflicts").size());
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM manual_courses", Integer.class));
        var draftId = preview.path("id").asString();
        var confirm = base + "/drafts/" + draftId + "/confirm";
        assertEquals(404, send(confirm, other.accessToken(), "POST", "{\"allowConflict\":true}").statusCode());
        assertEquals(409, send(confirm, owner.accessToken(), "POST", "{}").statusCode());
        var saved = send(confirm, owner.accessToken(), "POST", "{\"allowConflict\":true}");
        assertEquals(200, saved.statusCode(), saved.body());
        assertEquals(200, send(confirm, owner.accessToken(), "POST", "{}").statusCode());
        assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM manual_courses", Integer.class));
        assertEquals(404, send(base + "/" + draftId, other.accessToken(), "DELETE", "").statusCode());
        assertEquals(404, send(base + "/" + draftId, other.accessToken(), "PUT", "{\"course\":" + input + "}").statusCode());
        timetable.synchronize(ownerId, "340", day, day, List.of(), clock.instant());
        var url = "/api/v1/academic/timetable?start=" + day + "&end=" + day;
        var rows = AcademicFixtures.JSON.readTree(send(url, owner.accessToken(), "GET", "").body()).path("courses");
        assertEquals(1, rows.size());
        assertEquals("MANUAL", rows.get(0).path("source").asString());
        assertFalse(rows.get(0).path("conflict").asBoolean());
        assertEquals(204, send(base + "/" + draftId, owner.accessToken(), "DELETE", "").statusCode());
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM manual_courses", Integer.class));
    }

    /** Projects a recurring odd-week definition into only the selected dated occurrences. */
    @Test
    void recurringManualCoursesFollowTeachingWeekParity() throws Exception {
        var user = sessions.issue("recurring-owner", "Synthetic", "test");
        markTerm(user.principal().id());
        var base = "/api/v1/academic/schedule/manual-courses/drafts";
        var response = send(base, user.accessToken(), "POST", """
                {"name":"Weekly lab","location":"A302","startTime":"14:00","endTime":"17:00",
                 "recurrence":{"dayOfWeek":3,"firstWeek":1,"lastWeek":4,"parity":"ODD"}}
                """);
        var draft = AcademicFixtures.JSON.readTree(response.body());
        assertEquals(200, response.statusCode(), response.body());
        assertEquals("2026-11-04", draft.path("dates").get(0).asString());
        assertEquals("2026-11-18", draft.path("dates").get(1).asString());
        assertEquals(200, send(base + "/" + draft.path("id").asString() + "/confirm", user.accessToken(), "POST", "{}").statusCode());
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE manual_course_id IS NOT NULL", Integer.class));
    }

    /** Resets only isolated database records; all school calls are mocks. */
    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM course_sessions");
        jdbc.update("DELETE FROM manual_courses");
        jdbc.update("DELETE FROM manual_course_drafts");
        jdbc.update("DELETE FROM academic_schedule_day");
        jdbc.update("DELETE FROM current_schedule_sync");
        jdbc.update("DELETE FROM auth_sessions");
        jdbc.update("DELETE FROM users WHERE auth_provider='aust'");
        when(auth.login(anyString(), anyString()))
                .thenAnswer(
                        call ->
                                new AcademicSession(
                                        call.getArgument(0),
                                        "Synthetic",
                                        "old-hash",
                                        "SCHOOL-TOKEN",
                                        "SCHOOL-SECRET",
                                        List.of("1"),
                                        Instant.now().plusSeconds(600)));
        when(school.project(any(), any())).thenThrow(new AcademicFailure("SCHOOL_TIMEOUT"));
    }

    /**
     * @param path API path @param token optional app token @param method method @param body JSON
     * @return real HTTP response @throws Exception transport error
     */
    HttpResponse<String> send(String path, String token, String method, String body)
            throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path));
        if (token != null) {
            b.header("Authorization", "Bearer " + token);
        }
        b.header("Content-Type", "application/json");
        b.method(method, HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    /**
     * Verifies real login preserves app identity when the school course fetch fails.
     *
     * @throws Exception transport error
     */
    @Test
    void loginAndIndependentDevices() throws Exception {
        String body = "{\"studentId\":\"student-a\",\"password\":\"MOCK-PASSWORD\"}";
        var first = send("/api/v1/auth/login", null, "POST", body);
        assertEquals(200, first.statusCode());
        var json = AcademicFixtures.JSON.readTree(first.body());
        assertTrue(json.get("scheduleSync").get("authenticated").booleanValue());
        assertFalse(json.get("scheduleSync").get("synced").booleanValue());
        assertEquals("background", json.get("scheduleSync").get("stage").asString());
        String token = json.get("accessToken").asString();
        String second =
                AcademicFixtures.JSON
                        .readTree(send("/api/v1/auth/login", null, "POST", body).body())
                        .get("accessToken")
                        .asString();
        assertNotEquals(token, second);
        var reauthorization = send("/api/v1/auth/login", token, "POST", body);
        assertEquals(200, reauthorization.statusCode());
        assertTrue(token.equals(AcademicFixtures.JSON.readTree(reauthorization.body()).path("accessToken").asString()));
        var otherIdentity = send("/api/v1/auth/login", token, "POST", body.replace("student-a", "student-b"));
        assertEquals(401, otherIdentity.statusCode());
        assertEquals(
                1,
                jdbc.queryForObject(
                        "SELECT count(*) FROM users WHERE auth_provider='aust'", Integer.class));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM auth_sessions", Integer.class));
        assertEquals(
                0,
                jdbc.queryForObject(
                        "SELECT count(*) FROM auth_sessions WHERE token_hash=?",
                        Integer.class,
                        token));
        assertEquals(
                64,
                jdbc.queryForObject(
                        "SELECT length(token_hash) FROM auth_sessions LIMIT 1", Integer.class));
        assertFalse(first.body().contains("SCHOOL-TOKEN"));
        assertFalse(first.body().contains("SCHOOL-SECRET"));
        assertEquals(200, send("/api/v1/auth/me", token, "GET", "").statusCode());
        assertEquals(200, send("/api/v1/auth/logout", token, "POST", "").statusCode());
        assertEquals(401, send("/api/v1/auth/me", token, "GET", "").statusCode());
        assertEquals(200, send("/api/v1/auth/me", second, "GET", "").statusCode());
    }

    /**
     * Wrong passwords and mismatched school identities cannot create sessions.
     *
     * @throws Exception transport error
     */
    @Test
    void rejectsFailedAndMismatchedIdentity() throws Exception {
        when(auth.login(anyString(), anyString()))
                .thenThrow(new AcademicFailure("AUTHENTICATION_REJECTED"));
        assertEquals(
                401,
                send(
                                "/api/v1/auth/login",
                                null,
                                "POST",
                                "{\"studentId\":\"a\",\"password\":\"bad\"}")
                        .statusCode());
        org.mockito.Mockito.reset(auth);
        when(auth.login(anyString(), anyString()))
                .thenReturn(
                        new AcademicSession(
                                "other",
                                "name",
                                "owner",
                                "t",
                                "s",
                                List.of(),
                                Instant.now().plusSeconds(600)));
        assertEquals(
                401,
                send(
                                "/api/v1/auth/login",
                                null,
                                "POST",
                                "{\"studentId\":\"a\",\"password\":\"bad\"}")
                        .statusCode());
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM auth_sessions", Integer.class));
    }

    /**
     * Expiry, disabled accounts, and database revocation are checked on each request.
     *
     * @throws Exception transport error
     */
    @Test
    void rejectsInvalidExpiredRevokedAndDisabled() throws Exception {
        assertEquals(401, send("/api/v1/schedule/today", null, "GET", "").statusCode());
        assertEquals(401, send("/api/v1/auth/me", "invalid", "GET", "").statusCode());
        var issued = sessions.issue("a", "A", "phone");
        jdbc.update(
                "UPDATE auth_sessions SET created_at=?,expires_at=?",
                java.sql.Timestamp.from(clock.instant().minus(Duration.ofDays(2))),
                java.sql.Timestamp.from(clock.instant().minus(Duration.ofDays(1))));
        assertEquals(401, send("/api/v1/auth/me", issued.accessToken(), "GET", "").statusCode());
        var active = sessions.issue("a", "A", "tablet");
        jdbc.update(
                "UPDATE users SET account_status='DISABLED' WHERE id=?", active.principal().id());
        assertEquals(401, send("/api/v1/auth/me", active.accessToken(), "GET", "").statusCode());
        assertThrows(AuthFailure.class, () -> sessions.issue("a", "A", "blocked"));
    }

    @Test
    void encryptedSchoolSessionSurvivesRestartWithoutCrossingDevicesOrRevocation() {
        var owner = sessions.issue("a", "A", "phone").principal();
        var other = sessions.issue("a", "A", "tablet").principal();
        var cipher = new SecondClassroomTokenCipher("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        var store = new AcademicSessionStore(jdbc, cipher, new tools.jackson.databind.ObjectMapper());
        var first = new AcademicSessionService(clock, store);
        var school = new AcademicSession("a", "A", owner.id(), "test-credential", "test-pair", List.of("1"), Instant.MAX);
        first.bind(owner, school);
        String encrypted = jdbc.queryForObject("SELECT academic_ciphertext FROM auth_sessions WHERE id=?",
                String.class, owner.sessionId());
        assertFalse(encrypted.contains("test-credential") || encrypted.contains("test-pair"));
        var restarted = new AcademicSessionService(clock, store);
        assertFalse(restarted.connected(other));
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(owner, null, List.of()));
        try {
            var restored = restarted.require(null);
            assertEquals(school.generation(), restored.generation());
            assertEquals(school.token(), restored.token());
            assertEquals(school.secret(), restored.secret());
            assertEquals(school.projects(), restored.projects());
            restarted.bind(owner, new AcademicSession("a", "A", owner.id(), "replacement", "new-pair", List.of(), Instant.MAX));
            first.clear(restored);
            assertEquals("replacement", restarted.require(null).token());
            restarted.clear(owner);
            assertFalse(first.connected(owner));
            first.bind(owner, school);
            sessions.revoke(owner);
            assertFalse(restarted.connected(owner));
            assertNull(jdbc.queryForObject("SELECT academic_ciphertext FROM auth_sessions WHERE id=?",
                    String.class, owner.sessionId()));
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void loginDoesNotExpireWithAgeAndLogoutStillRevokes() throws Exception {
        var issued = sessions.issue("a", "A", "phone");
        assertEquals(Boolean.TRUE, jdbc.queryForObject(
                "SELECT expires_at = 'infinity'::timestamptz FROM auth_sessions WHERE id=?",
                Boolean.class, issued.principal().sessionId()));
        jdbc.update("UPDATE auth_sessions SET created_at = now() - interval '1 year' WHERE id=?",
                issued.principal().sessionId());
        assertEquals(200, send("/api/v1/auth/me", issued.accessToken(), "GET", "").statusCode());
        assertEquals(200, send("/api/v1/auth/logout", issued.accessToken(), "POST", "").statusCode());
        assertEquals(401, send("/api/v1/auth/me", issued.accessToken(), "GET", "").statusCode());
    }

    @Test
    void migrationExtendsOnlyUsableLegacySessions() {
        var valid = sessions.issue("a", "A", "phone");
        var expired = sessions.issue("a", "A", "old");
        var revoked = sessions.issue("a", "A", "tablet");
        jdbc.update("""
                UPDATE auth_sessions SET created_at = now() - interval '2 days',
                    expires_at = now() + interval '1 day'
                """);
        jdbc.update("""
                UPDATE auth_sessions
                SET created_at = least(now(), ?) - interval '2 days',
                    expires_at = least(now(), ?) - interval '1 day'
                WHERE id=?
                """, java.sql.Timestamp.from(clock.instant()), java.sql.Timestamp.from(clock.instant()),
                expired.principal().sessionId());
        sessions.revoke(revoked.principal());

        new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(
                new org.springframework.core.io.ClassPathResource("db/migration/V22__persistent_application_sessions.sql"))
                .execute(java.util.Objects.requireNonNull(jdbc.getDataSource()));

        assertEquals(List.of(valid.principal().sessionId()), jdbc.queryForList(
                "SELECT id FROM auth_sessions WHERE expires_at = 'infinity'::timestamptz", UUID.class));
        assertThrows(AuthFailure.class, () -> sessions.authenticate(expired.accessToken()));
        assertThrows(AuthFailure.class, () -> sessions.authenticate(revoked.accessToken()));
    }

    /** Database failure after creating a user rolls the entire issuance back. */
    @Test
    void atomicIssuanceRollback() {
        jdbc.execute(
                "ALTER TABLE auth_sessions ADD CONSTRAINT force_failure CHECK (device_label <>"
                        + " 'FAIL')");
        try {
            assertThrows(
                    org.springframework.dao.DataAccessException.class,
                    () -> sessions.issue("rollback", "name", "FAIL"));
            assertEquals(
                    0,
                    jdbc.queryForObject(
                            "SELECT count(*) FROM users WHERE student_id='rollback'",
                            Integer.class));
        } finally {
            jdbc.execute("ALTER TABLE auth_sessions DROP CONSTRAINT force_failure");
        }
    }

    /**
     * Cross-user ID mutations are denied both by HTTP and service/repository scopes.
     *
     * @throws Exception fixture or transport error
     */
    @Test
    void isolatesReadsUpdatesDeletesAndSync() throws Exception {
        var a = sessions.issue("a", "A", "phone");
        var b = sessions.issue("b", "B", "phone");
        var rows =
                adapter.parse("340", AcademicFixtures.envelope(AcademicFixtures.rows().toString()));
        courses.importCourses(a.principal().id(), "340", rows);
        courses.importCourses(b.principal().id(), "340", rows);
        Long id =
                jdbc.queryForObject(
                        "SELECT min(id) FROM course_sessions WHERE owner_id=?",
                        Long.class,
                        b.principal().id());
        assertThrows(
                AuthFailure.class,
                () -> courses.updateOwned(a.principal().id(), id, rows.getFirst()));
        assertEquals(
                404, send("/api/v1/schedule/" + id, a.accessToken(), "DELETE", "").statusCode());
        assertEquals(
                404,
                send(
                                "/api/v1/schedule/" + id,
                                a.accessToken(),
                                "PUT",
                                AcademicFixtures.JSON.writeValueAsString(rows.getFirst()))
                        .statusCode());
        var result =
                send(
                        "/api/v1/schedule?start=2026-11-01&end=2026-11-30&ownerId="
                                + b.principal().id(),
                        a.accessToken(),
                        "GET",
                        "");
        assertEquals(2, AcademicFixtures.JSON.readTree(result.body()).size());
        assertEquals(4, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
        assertEquals(
                409, send("/api/v1/schedule/sync", a.accessToken(), "POST", "{}").statusCode());
        assertEquals(
                200, send("/api/v1/schedule/" + id, b.accessToken(), "DELETE", "").statusCode());
    }

    /**
     * Exercises the configured SecurityFilterChain using Spring Security Test.
     *
     * @throws Exception MVC failure
     */
    @Test
    void securityTestIntegration() throws Exception {
        MockMvcBuilders.webAppContextSetup(context)
                .apply(springSecurity())
                .build()
                .perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized());
    }

    /**
     * Competing verified first logins commit one user and independent sessions.
     *
     * @throws Exception concurrent execution failure
     */
    @Test
    void concurrentFirstLogin() throws Exception {
        try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var gate = new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.Callable<AppSessionService.Issued> task =
                    () -> {
                        gate.await();
                        return sessions.issue("parallel", "Name", "device");
                    };
            var first = executor.submit(task);
            var second = executor.submit(task);
            gate.countDown();
            var a = first.get(10, java.util.concurrent.TimeUnit.SECONDS);
            var b = second.get(10, java.util.concurrent.TimeUnit.SECONDS);
            assertEquals(a.principal().id(), b.principal().id());
            assertNotEquals(a.accessToken(), b.accessToken());
            assertEquals(
                    1,
                    jdbc.queryForObject(
                            "SELECT count(*) FROM users WHERE student_id='parallel'",
                            Integer.class));
        }
    }

    /**
     * Classroom endpoints authenticate but reject unverified contracts before any school calls.
     *
     * @throws Exception HTTP failure
     */
    @Test
    void classroomEvidenceGate() throws Exception {
        var issued = sessions.issue("classroom-student", "Synthetic", "test");
        for (String path :
                List.of(
                        "rooms",
                        "occupancy?start=2026-11-17&end=2026-11-17",
                        "available?start=2026-11-17T08:00&end=2026-11-17T09:00")) {
            assertEquals(401, send("/api/v1/classrooms/" + path, null, "GET", "").statusCode());
            var response = send("/api/v1/classrooms/" + path, issued.accessToken(), "GET", "");
            assertEquals(503, response.statusCode());
            assertTrue(response.body().contains("CLASSROOM_CONTRACT_UNVERIFIED"));
        }
        assertEquals(
                400,
                send(
                                "/api/v1/classrooms/available?start=2026-11-17T09:00&end=2026-11-17T08:00",
                                issued.accessToken(),
                                "GET",
                                "")
                        .statusCode());
        verifyNoInteractions(auth, school);
    }
}
