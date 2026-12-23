package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import dev.austai.backend.academic.client.AcademicHttpClient;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.academic.security.AcademicRequestSigner;
import dev.austai.backend.academic.service.AcademicLoginSyncService;
import dev.austai.backend.academic.service.AcademicSessionService;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

@Import(AcademicLoginIT.MockConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
@org.springframework.test.context.TestPropertySource(properties = {
    "AUST_ACADEMIC_TERM_ID=test-semester", "AUST_ACADEMIC_TERM_NAME=Test Term",
    "AUST_ACADEMIC_TERM_START=2026-11-16", "AUST_ACADEMIC_TERM_END=2026-11-29"})
class AcademicLoginIT extends PostgresIntegrationSupport {

    static final HttpServer SCHOOL;

    static final List<Map<String, String>> REQUESTS = new CopyOnWriteArrayList<>();

    static volatile String mode = "ok";

    final Map<HttpClient, String> appTokens = new HashMap<>();

    static volatile String current = "student-a";

    static {
        try {
            SCHOOL = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            SCHOOL.createContext("/", AcademicLoginIT::school);
            SCHOOL.start();
        } catch (IOException e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    @Value("${local.server.port}")
    int port;

    @Autowired JdbcTemplate jdbc;

    @Autowired AcademicLoginSyncService flow;

    @Autowired AcademicSessionService sessions;

    @TestConfiguration
    static class MockConfiguration {

        /**
         * @return test-only loopback school transport; no production traffic is possible
         */
        @Bean
        @Primary
        AcademicHttpClient mockSchool() {
            return new AcademicHttpClient(
                    URI.create("http://127.0.0.1:" + SCHOOL.getAddress().getPort() + "/"),
                    "test-initial-key",
                    true, 1000);
        }

        /**
         * @return fixed Shanghai-boundary clock for default-week assertions
         */
        @Bean
        @Primary
        Clock testClock() {
            return Clock.fixed(Instant.parse("2026-11-15T16:30:00Z"), ZoneOffset.UTC);
        }
    }

    /** Resets only the isolated test database and mock state. */
    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM course_sessions");
        jdbc.update("DELETE FROM current_schedule_sync");
        jdbc.update("DELETE FROM academic_schedule_day");
        REQUESTS.clear();
        mode = "ok";
        current = "student-a";
    }

    /** Releases the mock HTTP listener after all requests finish. */
    @AfterAll
    static void stop() {
        SCHOOL.stop(0);
    }

    /**
     * Implements source-shaped responses without real student data.
     *
     * @param exchange mock request
     * @throws java.io.IOException on local transport errors
     */
    static void school(HttpExchange exchange) throws IOException {
        var params = new HashMap<String, String>();
        for (String part :
                new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)
                        .split("&")) {
            var pair = part.split("=", 2);
            if (pair.length == 2) {
                params.put(
                        URLDecoder.decode(pair[0], StandardCharsets.UTF_8),
                        URLDecoder.decode(pair[1], StandardCharsets.UTF_8));
            }
        }
        String path = exchange.getRequestURI().getPath();
        params.put("_path", path);
        params.put("_tokenHeader", exchange.getRequestHeaders().getFirst("token"));
        params.put("_contentType", exchange.getRequestHeaders().getFirst("Content-Type"));
        REQUESTS.add(params);
        JsonNode data;
        if (path.equals("/verify-code")) {
            data = AcademicFixtures.JSON.createObjectNode().put("enable", mode.equals("captcha"));
        } else if (path.equals("/login")) {
            current = params.get("user_code");
            var info =
                    AcademicFixtures.JSON
                            .createObjectNode()
                            .put("user_code", mode.equals("identity") ? "other" : current)
                            .put("user_name", "Synthetic Student");
            info.putArray("biz_type_infos")
                    .addObject()
                    .put("id", "project-1")
                    .put("name", "Synthetic Project");
            data =
                    AcademicFixtures.JSON
                            .createObjectNode()
                            .put("token", "PRIVATE-TOKEN-" + current)
                            .put("secret", "PRIVATE-SECRET-" + current)
                            .put("login_status", mode.equals("reject") ? "false" : "true")
                            .put("cur_identity", "0")
                            .set("user_info", info);
        } else if (java.util.Set.of(
                        "/room/borrow/campus/building/search",
                        "/student/course/plan/my-plan",
                        "/school/calendar/holiday",
                        "/student/exam/grade/get-grades")
                .contains(path)) {
            String section =
                    path.endsWith("building/search")
                            ? "campuses"
                            : path.endsWith("my-plan")
                                    ? "plan"
                                    : path.endsWith("holiday") ? "holidays" : "grades";
            try {
                data = AcademicReadAdaptersTest.fixture(section);
            } catch (Exception e) {
                throw new IOException("Synthetic fixture failure");
            }
            if (section.equals("plan") && mode.equals("plan-tree")) {
                try {
                    data = AcademicPlanTest.fixture("plan-tree");
                    if (params.get("token").endsWith("student-b")) {
                        ((ObjectNode)
                                        data.get("plan_course_groups")
                                                .get(0)
                                                .get("plan_course_groups")
                                                .get(0)
                                                .get("plan_courses")
                                                .get(0))
                                .put("id", 999999);
                    }
                } catch (Exception e) {
                    throw new IOException("Plan fixture unavailable");
                }
            }
            if (section.equals("grades")) {
                String user = params.get("token").endsWith("student-a") ? "A" : "B";
                var term = (ObjectNode) data.get("semester_lessons").get(0);
                term.put("code", "2025202602");
                ((ObjectNode) term.get("lessons").get(0)).put("course_name", "PRIVATE-GRADE-" + user);
            }
        } else if (path.equals("/room/borrow/occupancy/search")) {
            try {
                data = ClassroomFixtures.syntheticBatch();
                ((ObjectNode) data.get(0)).put("date", params.get("start_date"));
                if (mode.equals("rooms-empty")) {
                    data = AcademicFixtures.JSON.createArrayNode();
                }
            } catch (Exception e) {
                throw new IOException("Synthetic classroom fixture failure");
            }
        } else if (path.equals("/student/course/plan/course-detail")) {
            try {
                data = AcademicPlanTest.fixture("course-detail");
            } catch (Exception e) {
                throw new IOException("Detail fixture unavailable");
            }
        } else if (path.equals("/student/exam/schedule/lesson/get-exam-tasks")) {
            var tasks = AcademicFixtures.JSON.createArrayNode();
            data = tasks;
            if (!"empty-term".equals(params.get("semester_id"))) {
                for (int i = 0; i < 2; i++) {
                    tasks.addObject().put("course_code", "TEST-C" + i)
                            .put("course_name", params.get("token").endsWith("student-a") ? "EXAM-A" : "EXAM-B")
                            .put("date", "2026-11-19").put("exam_task_id", 100 + i).put("exam_type", 1 + i)
                            .put("exam_type_name", i == 0 ? "MIDTERM" : "FINAL").put("finished", i == 0)
                            .put("lesson_id", 200 + i).put("lesson_no", "L-" + i)
                            .put("place_name", "ROOM-" + i + "-" + params.get("semester_id"))
                            .put("time_start", i == 0 ? "09:00:00" : "14:00").put("time_end", "16:00");
                }
            }
        } else if (path.equals("/check-token")) {
            var tokenStatus = AcademicFixtures.JSON.createObjectNode();
            if (!mode.equals("token-check-inconclusive")) {
                tokenStatus.put("valid", !(mode.equals("exam-token-invalid") && params.get("token").endsWith("student-a")));
            }
            data = tokenStatus;
        } else if (path.equals("/common/get-biz-types")) {
            var types = AcademicFixtures.JSON.createArrayNode();
            types.addObject().put("id", "project-1").put("name", "First verified project");
            types.addObject().put("id", "outside-session").put("name", "Unbound project");
            data = types;
        } else if (path.equals("/course/schedule/get-max-unit")) {
            data = AcademicFixtures.JSON.createObjectNode().put("max_unit", 12);
        } else if (path.equals("/student/course/schedule/get-unscheduled-lessons")) {
            data = AcademicFixtures.JSON.readTree("{\"arrange_lessons\":[{\"course_name\":\"PLANNED\"}],"
                    + "\"unarrange_lessons\":[{\"course_name\":\"PENDING\"}]}");
        } else if (path.equals("/common/get-semester")) {
            var semesters =
                    AcademicFixtures.JSON
                            .createObjectNode()
                            .put("cur_semester_id", "test-semester");
            semesters.putArray("semesters").addObject().put("id", "test-semester").put("name", "Autumn").put("year", "2026");
            if (mode.startsWith("exam")) {
                var terms = (tools.jackson.databind.node.ArrayNode) semesters.get("semesters");
                ((ObjectNode) terms.get(0)).put("start_date", "2026-11-16");
                terms.addObject().put("id", "old-term").put("start_date", "2026-03-01");
                terms.addObject().put("id", "empty-term").put("start_date", "2027-03-01");
            }
            data = semesters;
        } else {
            try {
                var rows = AcademicFixtures.rows();
                ((ObjectNode) rows.get(0)).put("date", "2026-11-16");
                ((ObjectNode) rows.get(1)).put("date", "2026-11-17");
                data = "2026-11-23".equals(params.get("start_date")) ? AcademicFixtures.JSON.createArrayNode() : rows;
            } catch (Exception e) {
                throw new IOException("Fixture unavailable");
            }
        }
        int status = mode.equals("unavailable") ? 503 : 200;
        if (mode.equals("reads-rejected") && path.equals("/student/exam/grade/get-grades")) {
            status = 401;
        }
        if (mode.equals("rooms-rejected") && path.equals("/room/borrow/occupancy/search")) {
            status = 401;
        }
        if (mode.equals("exam-rejected") && path.endsWith("/get-exam-tasks")) status = 403;
        String body = AcademicFixtures.envelope(data.toString()).toString();
        if (mode.equals("exam-empty-envelope") && path.endsWith("/get-exam-tasks")) {
            body = "{\"err_code\":\"00000\",\"business_data\":\"\"}";
        }
        if (mode.equals("exam-invalid") && path.endsWith("/get-exam-tasks")) {
            body = AcademicFixtures.envelope("[]").put("business_data", "!!!!").toString();
        }
        if (Set.of("exam-error", "exam-token-invalid").contains(mode) && path.endsWith("/get-exam-tasks")) {
            body = AcademicFixtures.envelope("[]").put("err_code", "MOCK_FAILURE").toString();
        }
        if (mode.equals("semester") && path.equals("/common/get-semester")) {
            body = AcademicFixtures.envelope("{}").toString();
        }
        if ((mode.equals("parse") || mode.equals("parse-later-week") && "2026-11-23".equals(params.get("start_date")))
                && path.endsWith("get-course-tables")) {
            body = AcademicFixtures.envelope("not-json").toString();
        }
        if (mode.equals("expired") && path.endsWith("get-course-tables")) {
            status = 401;
        }
        if (mode.equals("huge")) {
            body = " ".repeat(2 * 1024 * 1024 + 1);
        }
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    /**
     * @return isolated browser cookie jar
     */
    private HttpClient browser() {
        return HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .build();
    }

    /**
     * @param client browser
     * @param student fake identity
     * @return response
     * @throws Exception for HTTP failure
     */
    private HttpResponse<String> login(HttpClient client, String student) throws Exception {
        String body =
                AcademicFixtures.JSON
                        .createObjectNode()
                        .put("studentId", student)
                        .put("password", "PRIVATE-PASSWORD")
                        .toString();
        var response =
                client.send(
                        HttpRequest.newBuilder(
                                        URI.create(
                                                "http://127.0.0.1:" + port + "/api/v1/auth/login"))
                                .header("Content-Type", "application/json")
                                .POST(HttpRequest.BodyPublishers.ofString(body))
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
        var bodyNode = AcademicFixtures.JSON.readTree(response.body());
        if (bodyNode.has("accessToken")) {
            appTokens.put(client, bodyNode.get("accessToken").asString());
        }
        return response;
    }

    /**
     * @param client browser
     * @return scoped November courses
     * @throws Exception for HTTP failure
     */
    private HttpResponse<String> query(HttpClient client) throws Exception {
        return client.send(
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/schedule?start=2026-11-01&end=2026-11-30"))
                        .header(
                                "Authorization",
                                "Bearer " + appTokens.getOrDefault(client, "invalid"))
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofString());
    }

    /** Reads the persisted terminal state without triggering a second sync. */
    private JsonNode awaitSync(HttpClient client) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/academic/schedule/sync-status"))
                .header("Authorization", "Bearer " + appTokens.get(client)).GET().build();
        for (int attempt = 0; attempt < 60; attempt++) {
            var state = AcademicFixtures.JSON.readTree(client.send(request, HttpResponse.BodyHandlers.ofString()).body());
            if (Set.of("SUCCESS", "FAILED").contains(state.path("status").asString())) return state;
            Thread.sleep(40);
        }
        throw new AssertionError("Schedule job did not finish");
    }

    /**
     * Validates form encoding, secret pairing, school-week selection and repeat idempotency.
     *
     * @param output captured logs
     * @throws Exception for HTTP failure
     */
    @Test
    void loginSyncAndNoCredentialLeaks(CapturedOutput output) throws Exception {
        var client = browser();
        var first = login(client, "student-a");
        assertEquals(200, first.statusCode());
        var result = AcademicFixtures.JSON.readTree(first.body()).get("scheduleSync");
        assertTrue(result.path("authenticated").booleanValue());
        assertEquals("SUCCESS", awaitSync(client).path("status").asString());
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
        var login =
                REQUESTS.stream()
                        .filter(r -> r.get("_path").equals("/login"))
                        .findFirst()
                        .orElseThrow();
        assertEquals(
                Base64.getEncoder()
                        .encodeToString("PRIVATE-PASSWORD".getBytes(StandardCharsets.UTF_8)),
                login.get("passwd"));
        assertEquals("application/x-www-form-urlencoded", login.get("_contentType"));
        assertEquals(
                new AcademicRequestSigner()
                        .sign(
                                "test-initial-key",
                                Map.of("user_code", "student-a", "passwd", login.get("passwd")),
                                Long.parseLong(login.get("timestamp")),
                                Integer.parseInt(login.get("random")))
                        .get("sign"),
                login.get("sign"));
        var fetch =
                REQUESTS.stream()
                        .filter(r -> r.get("_path").endsWith("get-course-tables"))
                        .findFirst()
                        .orElseThrow();
        assertEquals("2026-11-16", fetch.get("start_date"));
        assertEquals("2026-11-22", fetch.get("end_date"));
        assertEquals("project-1", fetch.get("biz_type_id"));
        assertEquals("PRIVATE-TOKEN-student-a", fetch.get("_tokenHeader"));
        var business = new HashMap<>(fetch);
        business.keySet()
                .removeIf(
                        k ->
                                k.startsWith("_")
                                        || Set.of("sign", "timestamp", "random").contains(k));
        assertEquals(
                new AcademicRequestSigner()
                        .sign(
                                "PRIVATE-SECRET-student-a",
                                business,
                                Long.parseLong(fetch.get("timestamp")),
                                Integer.parseInt(fetch.get("random")))
                        .get("sign"),
                fetch.get("sign"));
        var second =
                AcademicFixtures.JSON
                        .readTree(login(client, "student-a").body())
                        .get("scheduleSync");
        assertTrue(second.path("synced").asBoolean());
        assertEquals(List.of("2026-11-16", "2026-11-23"), REQUESTS.stream()
                .filter(row -> row.get("_path").endsWith("get-course-tables")).map(row -> row.get("start_date")).toList());
        assertEquals(List.of("2026-11-22", "2026-11-29"), REQUESTS.stream()
                .filter(row -> row.get("_path").endsWith("get-course-tables")).map(row -> row.get("end_date")).toList());
        assertEquals(2, AcademicFixtures.JSON.readTree(query(client).body()).size());
        for (String secret : List.of("PRIVATE-PASSWORD", "PRIVATE-TOKEN", "PRIVATE-SECRET")) {
            assertFalse(first.body().contains(secret));
            assertFalse(output.getAll().contains(secret));
        }
        assertTrue(first.headers().firstValue("set-cookie").isEmpty());
    }

    /** Verifies that a legacy success triggers one new weekly synchronization after authorization. */
    @Test
    void replacesLegacySnapshotOnNextAuthorization() throws Exception {
        var client = browser();
        assertEquals(200, login(client, "student-a").statusCode());
        assertTrue(awaitSync(client).path("weeklySnapshotVerified").asBoolean());
        jdbc.update("UPDATE current_schedule_sync SET weekly_snapshot_verified=false");
        REQUESTS.clear();
        var response = login(client, "student-a");
        assertEquals(200, response.statusCode());
        assertTrue(awaitSync(client).path("weeklySnapshotVerified").asBoolean());
        assertEquals(2L, REQUESTS.stream().filter(row -> row.get("_path").endsWith("get-course-tables")).count());
    }

    /**
     * Login failures cannot bind a valid session; captcha blocks password submission.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void rejectsIdentityLoginAndCaptcha() throws Exception {
        for (String scenario : List.of("identity", "reject", "captcha")) {
            mode = scenario;
            REQUESTS.clear();
            var response = login(browser(), "student-a");
            assertEquals(scenario.equals("captcha") ? 409 : 401, response.statusCode());
            assertFalse(AcademicFixtures.JSON.readTree(response.body()).has("accessToken"));
            assertTrue(response.headers().firstValue("set-cookie").isEmpty());
            if (scenario.equals("captcha")) {
                assertEquals(1, REQUESTS.size());
            }
        }
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
    }

    /**
     * Two independent browser sessions read only their verified owner.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void isolatesBrowsers() throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        assertEquals("SUCCESS", awaitSync(a).path("status").asString());
        assertEquals("SUCCESS", awaitSync(b).path("status").asString());
        assertEquals(4, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
        assertEquals(2, AcademicFixtures.JSON.readTree(query(a).body()).size());
        assertEquals(2, AcademicFixtures.JSON.readTree(query(b).body()).size());
        assertEquals(401, query(browser()).statusCode());
    }

    /**
     * Authentication remains true when later semester lookup or parsing fails.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void reportsPartialFailure() throws Exception {
        for (String scenario : List.of("semester", "parse", "expired")) {
            mode = scenario;
            var client = browser();
            var response = login(client, "student-a");
            assertEquals(200, response.statusCode());
            var body = AcademicFixtures.JSON.readTree(response.body()).get("scheduleSync");
            assertTrue(body.path("authenticated").booleanValue());
            assertFalse(body.get("synced").booleanValue());
            assertNotEquals("complete", body.get("stage").asString());
            assertEquals("FAILED", awaitSync(client).path("status").asString());
        }
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
    }

    /**
     * Database failure is distinguishable from password failure and rolls back the batch.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void reportsDatabaseRollback() throws Exception {
        jdbc.execute(
                "ALTER TABLE course_sessions ADD CONSTRAINT login_failure CHECK (class_date <> DATE"
                        + " '2026-11-17')");
        try {
            var client = browser();
            var response = login(client, "student-a");
            assertEquals(200, response.statusCode());
            assertEquals("DATABASE_WRITE_FAILED", awaitSync(client).path("errorCode").asString());
            assertEquals(
                    0, jdbc.queryForObject("SELECT count(*) FROM course_sessions", Integer.class));
        } finally {
            jdbc.execute("ALTER TABLE course_sessions DROP CONSTRAINT login_failure");
        }
    }

    /**
     * Rejects cross-origin login before any school HTTP request.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void rejectsCrossOrigin() throws Exception {
        var request =
                HttpRequest.newBuilder(
                                URI.create("http://127.0.0.1:" + port + "/api/v1/auth/login"))
                        .header("Origin", "https://example.com")
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{}"))
                        .build();
        assertEquals(
                403, browser().send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertTrue(REQUESTS.isEmpty());
    }

    /** Validates the absolute local session lifetime without sleeping. */
    @Test
    void expiresLocalSessions() {
        var request = new MockHttpServletRequest();
        var principal =
                new dev.austai.backend.security.model.AuthenticatedUser(
                        new dev.austai.backend.user.dto.UserResponse("owner", "id", "name"),
                        java.util.UUID.randomUUID());
        org.springframework.security.core.context.SecurityContextHolder.getContext()
                .setAuthentication(
                        new org.springframework.security.authentication
                                .UsernamePasswordAuthenticationToken(principal, null, List.of()));
        try {
            sessions.bind(
                    principal,
                    new AcademicSession(
                            "id",
                            "name",
                            "owner",
                            "PRIVATE-TOKEN",
                            "PRIVATE-SECRET",
                            List.of("1"),
                            Instant.EPOCH));
            assertEquals(
                    "SCHOOL_REAUTHENTICATION_REQUIRED",
                    assertThrows(AcademicFailure.class, () -> sessions.require(request)).code());
        } finally {
            org.springframework.security.core.context.SecurityContextHolder.clearContext();
        }
    }

    /**
     * Returns a local page without browser persistence code.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void servesLocalPage() throws Exception {
        var response =
                browser()
                        .send(
                                HttpRequest.newBuilder(
                                                URI.create(
                                                        "http://127.0.0.1:" + port + "/academic"))
                                        .GET()
                                        .build(),
                                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, response.statusCode());
        assertTrue(response.body().contains("type=\"password\""));
        assertFalse(response.body().contains("localStorage"));
        assertEquals("no-store", response.headers().firstValue("cache-control").orElseThrow());
    }

    /**
     * HTTP outages and oversized responses never authenticate a user.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void rejectsUnavailableAndOversizedResponses() throws Exception {
        for (String scenario : List.of("unavailable", "huge")) {
            mode = scenario;
            var response = login(browser(), "student-a");
            assertFalse(AcademicFixtures.JSON.readTree(response.body()).has("accessToken"));
        }
    }

    /**
     * Reuses only the browser's paired credentials; logout rejects subsequent sync.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void reusesSessionWithoutPasswordAndLogsOut() throws Exception {
        var client = browser();
        assertEquals(200, login(client, "student-a").statusCode());
        assertEquals("SUCCESS", awaitSync(client).path("status").asString());
        REQUESTS.clear();
        var request =
                HttpRequest.newBuilder(
                                URI.create("http://127.0.0.1:" + port + "/api/v1/academic/schedule/current/sync"))
                        .header("Authorization", "Bearer " + appTokens.get(client))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{}"))
                        .build();
        var response = client.send(request, HttpResponse.BodyHandlers.ofString());
        assertEquals(202, response.statusCode());
        assertEquals("SUCCESS", awaitSync(client).path("status").asString());
        assertEquals(2, REQUESTS.stream().filter(row -> row.get("_path").endsWith("get-course-tables")).count());
        assertFalse(REQUESTS.stream().anyMatch(r -> r.get("_path").equals("/login")));
        var url = "/api/v1/academic/timetable?start=2026-11-16&end=2026-11-22";
        var read = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + url))
                .header("Authorization", "Bearer " + appTokens.get(client)).GET().build();
        for (int attempt = 0; attempt < 3; attempt++) assertEquals(200, client.send(read, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertEquals(2, REQUESTS.stream().filter(row -> row.get("_path").endsWith("get-course-tables")).count());
        mode = "parse-later-week";
        assertEquals(202, client.send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertEquals("FAILED", awaitSync(client).path("status").asString());
        assertEquals(2, AcademicFixtures.JSON.readTree(client.send(read, HttpResponse.BodyHandlers.ofString()).body())
                .path("courses").size());
        var logout =
                HttpRequest.newBuilder(
                                URI.create("http://127.0.0.1:" + port + "/api/v1/auth/logout"))
                        .header("Authorization", "Bearer " + appTokens.get(client))
                        .POST(HttpRequest.BodyPublishers.noBody())
                        .build();
        assertEquals(200, client.send(logout, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertEquals(401, client.send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
    }

    /**
     * Rejects oversized login payloads and incomplete date ranges before contacting school.
     *
     * @throws Exception for HTTP failure
     */
    @Test
    void validatesLoginLimitsBeforeSchoolCalls() throws Exception {
        for (String body :
                List.of(
                        " ".repeat(16385),
                        "{\"studentId\":\"student-a\",\"password\":\"PRIVATE-PASSWORD\",\"startDate\":\"2026-11-16\"}")) {
            var request =
                    HttpRequest.newBuilder(
                                    URI.create("http://127.0.0.1:" + port + "/api/v1/auth/login"))
                            .header("Content-Type", "application/json")
                            .POST(HttpRequest.BodyPublishers.ofString(body))
                            .build();
            assertEquals(
                    body.length() > 16384 ? 413 : 400,
                    browser().send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
        }
        assertTrue(REQUESTS.isEmpty());
    }

    /**
     * New context reads reuse the verified school session and do not leak credentials.
     *
     * @throws Exception local HTTP failure
     */
    @Test
    void readsAcademicContextWithBearer() throws Exception {
        var client = browser();
        assertEquals(200, login(client, "student-a").statusCode());
        for (String path : List.of("projects", "semesters")) {
            var request =
                    HttpRequest.newBuilder(
                                    URI.create(
                                            "http://127.0.0.1:"
                                                    + port
                                                    + "/api/v1/academic/"
                                                    + path))
                            .header("Authorization", "Bearer " + appTokens.get(client))
                            .GET()
                            .build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode());
            assertTrue(
                    response.body()
                            .contains(path.equals("projects") ? "project-1" : "test-semester"));
            assertFalse(response.body().contains("PRIVATE"));
        }
        var other =
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/academic/semesters?bizTypeId=other"))
                        .header("Authorization", "Bearer " + appTokens.get(client))
                        .GET()
                        .build();
        assertEquals(409, client.send(other, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertEquals(
                401,
                browser()
                        .send(
                                HttpRequest.newBuilder(other.uri()).GET().build(),
                                HttpResponse.BodyHandlers.ofString())
                        .statusCode());
    }

    /**
     * Four manually observed contracts work through authenticated HTTP and paired school sessions.
     *
     * @param output captured logs
     * @throws Exception local HTTP failure
     */
    @Test
    void fourReadContractsAndPrivacy(CapturedOutput output) throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        var paths =
                List.of(
                        "/api/v1/classrooms/campuses",
                        "/api/v1/classrooms/buildings?campusId=campus-0",
                        "/api/v1/academic/plan/me",
                        "/api/v1/academic/calendar/holidays?semesterId=runtime-semester",
                        "/api/v1/academic/grades/me?studentId=student-b&ownerId=other");
        for (String path : paths) {
            var uri = URI.create("http://127.0.0.1:" + port + path);
            var response =
                    a.send(
                            HttpRequest.newBuilder(uri)
                                    .header("Authorization", "Bearer " + appTokens.get(a))
                                    .GET()
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode());
            assertEquals(
                    401,
                    browser()
                            .send(
                                    HttpRequest.newBuilder(uri).GET().build(),
                                    HttpResponse.BodyHandlers.ofString())
                            .statusCode());
            if (path.contains("holidays")) {
                assertEquals("[]", response.body());
            }
            if (path.contains("buildings")) {
                assertEquals(9, AcademicFixtures.JSON.readTree(response.body()).size());
            }
            if (path.contains("grades")) {
                assertTrue(response.body().contains("PRIVATE-GRADE-A"));
                assertFalse(response.body().contains("PRIVATE-GRADE-B"));
            }
        }
        var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/academic/grades/me");
        var second =
                b.send(
                        HttpRequest.newBuilder(uri)
                                .header("Authorization", "Bearer " + appTokens.get(b))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
        assertTrue(second.body().contains("PRIVATE-GRADE-B"));
        assertFalse(second.body().contains("PRIVATE-GRADE-A"));
        assertFalse(output.getAll().contains("PRIVATE-GRADE"));
        assertTrue(
                REQUESTS.stream()
                        .anyMatch(row -> "runtime-semester".equals(row.get("semester_id"))));
        var buildings =
                REQUESTS.stream()
                        .filter(
                                row ->
                                        "/room/borrow/campus/building/search"
                                                .equals(row.get("_path")))
                        .findFirst()
                        .orElseThrow();
        assertEquals("false", buildings.get("authorized"));
        assertFalse(buildings.containsKey("biz_type_id"));
        var grades =
                REQUESTS.stream()
                        .filter(row -> "/student/exam/grade/get-grades".equals(row.get("_path")))
                        .findFirst()
                        .orElseThrow();
        assertEquals("all", grades.get("kind"));
        assertEquals("PRIVATE-TOKEN-student-a", grades.get("_tokenHeader"));
    }

    /**
     * School rejection clears only that device and requires reauthentication without invalidating
     * app reads.
     *
     * @throws Exception local HTTP failure
     */
    @Test
    void personalReadReauthentication() throws Exception {
        var a = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        // Finish the login-triggered sync before asserting that a rejected read sends no new requests.
        awaitSync(a);
        mode = "reads-rejected";
        var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/academic/grades/me");
        var request =
                HttpRequest.newBuilder(uri)
                        .header("Authorization", "Bearer " + appTokens.get(a))
                        .GET()
                        .build();
        var response = a.send(request, HttpResponse.BodyHandlers.ofString());
        assertEquals(409, response.statusCode());
        assertTrue(response.body().contains("SCHOOL_REAUTHENTICATION_REQUIRED"));
        REQUESTS.clear();
        assertEquals(409, a.send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertTrue(REQUESTS.isEmpty());
        assertEquals(200, query(a).statusCode());
    }

    /**
     * @param client authenticated test browser
     * @param query daily classroom path and parameters
     * @return application response
     * @throws Exception local HTTP failure
     */
    private HttpResponse<String> classroomRead(HttpClient client, String query) throws Exception {
        return client.send(
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:" + port + "/api/v1/classrooms/" + query))
                        .header("Authorization", "Bearer " + appTokens.get(client))
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofString());
    }

    /**
     * Verifies real local HTTP ownership and ignores client attempts to override type/identity.
     *
     * @throws Exception local HTTP failure
     */
    @Test
    void planCourseOwnershipOverHttp() throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        awaitSync(a);
        awaitSync(b);
        mode = "plan-tree";
        REQUESTS.clear();
        var uri =
                URI.create(
                        "http://127.0.0.1:"
                                + port
                                + "/api/v1/academic/plan/courses/133777/detail?plan_type=other&ownerId=other");
        var request =
                HttpRequest.newBuilder(uri)
                        .header("Authorization", "Bearer " + appTokens.get(a))
                        .GET()
                        .build();
        var response = a.send(request, HttpResponse.BodyHandlers.ofString());
        assertEquals(200, response.statusCode());
        assertEquals(3, AcademicFixtures.JSON.readTree(response.body()).size());
        assertEquals(2, REQUESTS.size());
        assertEquals("major", REQUESTS.getLast().get("plan_type"));
        assertEquals("133777", REQUESTS.getLast().get("plan_course_id"));
        REQUESTS.clear();
        response =
                b.send(
                        HttpRequest.newBuilder(uri)
                                .header("Authorization", "Bearer " + appTokens.get(b))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
        assertEquals(403, response.statusCode());
        assertTrue(response.body().contains("PLAN_COURSE_FORBIDDEN"));
        assertEquals(1, REQUESTS.size());
        assertFalse(REQUESTS.getFirst().containsKey("plan_course_id"));
    }

    /**
     * Single-day endpoints use one signed batch, exact IDs and the current caller's session.
     *
     * @throws Exception local HTTP failure
     */
    @Test
    void classroomDailyHttpContract() throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        awaitSync(a);
        awaitSync(b);
        REQUESTS.clear();
        var all = classroomRead(a, "occupancy?buildingId=building-id&date=2026-11-17");
        assertEquals(200, all.statusCode());
        var data = AcademicFixtures.JSON.readTree(all.body());
        assertEquals(63, data.get("rooms").size());
        assertEquals(1, REQUESTS.size());
        assertEquals("", REQUESTS.getFirst().get("end_date"));
        assertEquals("building-id", REQUESTS.getFirst().get("building_id"));
        assertEquals("PRIVATE-TOKEN-student-a", REQUESTS.getFirst().get("token"));
        var available =
                classroomRead(
                        b,
                        "availability?buildingId=building-id&date=2026-11-18&startUnit=5&endUnit=6&floor=1&minCapacity=50&ownerId=other");
        assertEquals(200, available.statusCode());
        var filtered = AcademicFixtures.JSON.readTree(available.body());
        assertEquals(7, filtered.get("rooms").size());
        assertEquals("2026-11-18", filtered.get("date").asString());
        assertEquals("PRIVATE-TOKEN-student-b", REQUESTS.getLast().get("token"));
        assertEquals(2, REQUESTS.size());
        assertFalse(available.body().contains("PRIVATE-TOKEN"));
        assertEquals(
                400,
                classroomRead(a, "availability?buildingId=B&date=2026-11-17&startUnit=0")
                        .statusCode());
        assertEquals(2, REQUESTS.size());
        assertEquals(
                401,
                browser()
                        .send(
                                HttpRequest.newBuilder(
                                                URI.create(
                                                        "http://127.0.0.1:"
                                                                + port
                                                                + "/api/v1/classrooms/availability?buildingId=B&date=2026-11-17"))
                                        .GET()
                                        .build(),
                                HttpResponse.BodyHandlers.ofString())
                        .statusCode());
        mode = "rooms-empty";
        assertEquals(
                "EMPTY",
                AcademicFixtures.JSON
                        .readTree(
                                classroomRead(a, "availability?buildingId=B&date=2026-11-17")
                                        .body())
                        .get("dataStatus")
                        .asString());
    }

    /** Exercises grade navigation, official exact totals, course search and scoped detail over HTTP. */
    @Test
    void academicGradeCenterContracts() throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        String base = "/api/v1/academic/grades/me";
        var result = authenticated(a, base + "/overview", null);
        assertEquals(200, result.statusCode());
        var totals = AcademicFixtures.JSON.readTree(result.body());
        assertEquals("3.00", totals.path("totalGp").path("rawText").asText());
        assertEquals(1, totals.path("courseCount").asInt());
        var year = totals.path("years").get(0);
        assertEquals("3.00", year.path("gp").path("rawText").asText());
        assertEquals("2025–2026", year.path("academicYear").asText());
        var summary = year.path("semesters").get(0);
        assertEquals("sem-id", summary.path("id").asText());
        assertEquals("2025-2026学年第2学期", summary.path("label").asText());
        assertEquals(2025, summary.path("year").asInt());
        assertEquals(2, summary.path("semester").asInt());
        var semester = base + "/semesters/sem-id";
        var rows = AcademicFixtures.JSON.readTree(authenticated(a, semester + "?keyword=grade-a", null).body());
        assertEquals(1, rows.path("courses").size());
        assertEquals(0, AcademicFixtures.JSON.readTree(authenticated(b, semester + "?keyword=grade-a", null).body())
                .path("courses").size());
        assertTrue(authenticated(a, semester + "/courses/0", null).body().contains("PRIVATE-GRADE-A"));
        assertTrue(authenticated(b, semester + "/courses/0", null).body().contains("PRIVATE-GRADE-B"));
        assertEquals(404, authenticated(a, semester + "/courses/2", null).statusCode());
    }

    /** Verifies atomic rollback, idempotent retry, owner scope and school-sync preservation in PostgreSQL. */
    @Test
    void assistantBatchAtomicRetryAndSyncPreservation() throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        var term = awaitSync(a).path("term").path("id").asText();
        awaitSync(b);
        String base = "/api/v1/academic/schedule/manual-courses/batch-drafts";
        var body = """
                {"semesterId":"%s","groups":[
                  {"source":"AI_TEXT","course":{"name":"Batch fixture text","location":"Z999",
                    "startTime":"22:30","endTime":"22:45","recurrence":{"dayOfWeek":1,"firstWeek":1,"lastWeek":2,"weeks":[1,2],"parity":"EVERY"}}},
                  {"source":"AI_IMAGE","course":{"name":"Batch fixture image","location":"Z998",
                    "startTime":"23:00","endTime":"23:15","date":"2026-11-27"}}
                ]}
                """.formatted(term);
        var preview = authenticated(a, base, body);
        assertEquals(200, preview.statusCode(), preview.body());
        var draft = AcademicFixtures.JSON.readTree(preview.body());
        assertEquals(2, draft.path("groups").get(0).path("dates").size());
        String confirm = base + "/" + draft.path("id").asText() + "/confirm";
        assertEquals(404, authenticated(b, confirm, "{}").statusCode());
        jdbc.execute("""
                ALTER TABLE course_sessions ADD CONSTRAINT test_force_batch_rollback
                CHECK (course_name <> 'Batch fixture image')
                """);
        try {
            var failed = authenticated(a, confirm, "{}");
            assertEquals(503, failed.statusCode());
            assertTrue(failed.body().contains("STORAGE_UNAVAILABLE"));
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
            assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM manual_courses WHERE definition->>'name' LIKE 'Batch fixture %'", Integer.class));
        } finally {
            jdbc.execute("ALTER TABLE course_sessions DROP CONSTRAINT test_force_batch_rollback");
        }
        var confirmed = authenticated(a, confirm, "{}");
        assertEquals(200, confirmed.statusCode(), confirmed.body());
        assertEquals(AcademicFixtures.JSON.readTree(confirmed.body()),
                AcademicFixtures.JSON.readTree(authenticated(a, confirm, "{}").body()));
        assertEquals(409, authenticated(a, base, body).statusCode());
        String timetable = "/api/v1/academic/timetable?start=2026-11-16&end=2026-11-29";
        assertTrue(authenticated(a, timetable, null).body().contains("AI_IMAGE"));
        assertFalse(authenticated(b, timetable, null).body().contains("Batch fixture"));
        assertEquals(202, authenticated(a, "/api/v1/academic/schedule/current/sync", "{}").statusCode());
        awaitSync(a);
        assertEquals(3, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        assertTrue(authenticated(a, timetable, null).body().contains("AI_TEXT"));
        String operations = "/api/v1/academic/schedule/manual-courses/assistant/operations";
        int officialCount = jdbc.queryForObject(
                "SELECT count(*) FROM course_sessions WHERE manual_course_id IS NULL", Integer.class);
        var planned = authenticated(a, operations, """
                {"kind":"REMOVE","scope":"ALL"}
                """);
        assertEquals(200, planned.statusCode(), planned.body());
        var removal = AcademicFixtures.JSON.readTree(planned.body());
        assertEquals(2, removal.path("courses").size());
        var removalId = removal.path("id").asText();
        var stale = AcademicFixtures.JSON.readTree(authenticated(a, operations, """
                {"kind":"REMOVE","scope":"ALL"}
                """).body()).path("id").asText();
        String applyRemoval = operations + "/" + removalId + "/confirm";
        assertEquals(404, authenticated(b, applyRemoval, "{}").statusCode());
        jdbc.execute("""
                ALTER TABLE manual_courses ADD CONSTRAINT test_force_revoke_rollback
                CHECK (revoked_at IS NULL OR definition->>'name' <> 'Batch fixture image')
                """);
        try {
            assertEquals(503, authenticated(a, applyRemoval, "{}").statusCode());
            assertEquals(3, jdbc.queryForObject(
                    "SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        } finally {
            jdbc.execute("ALTER TABLE manual_courses DROP CONSTRAINT test_force_revoke_rollback");
        }
        var removed = authenticated(a, applyRemoval, "{}");
        assertEquals(200, removed.statusCode(), removed.body());
        assertEquals(removed.body(), authenticated(a, applyRemoval, "{}").body());
        assertEquals(0, jdbc.queryForObject(
                "SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        assertEquals(officialCount, jdbc.queryForObject(
                "SELECT count(*) FROM course_sessions WHERE manual_course_id IS NULL", Integer.class));
        var staleResult = authenticated(a, operations + "/" + stale + "/confirm", "{}");
        assertEquals(409, staleResult.statusCode(), staleResult.body());
        assertTrue(staleResult.body().contains("COURSE_OPERATION_CHANGED"));
        var restoring = authenticated(a, operations, """
                {"kind":"RESTORE","scope":"LATEST_REMOVAL"}
                """);
        assertEquals(200, restoring.statusCode(), restoring.body());
        var restoreId = AcademicFixtures.JSON.readTree(restoring.body()).path("id").asText();
        var restored = authenticated(a, operations + "/" + restoreId + "/confirm", "{}");
        assertEquals(200, restored.statusCode(), restored.body());
        assertEquals(3, jdbc.queryForObject(
                "SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        assertEquals(removed.body(), authenticated(a, applyRemoval, "{}").body());
        assertEquals(3, jdbc.queryForObject(
                "SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        String imageId = jdbc.queryForObject(
                "SELECT id::text FROM manual_courses WHERE definition->>'name' = 'Batch fixture image'", String.class);
        var update = authenticated(a, operations, """
                {"kind":"UPDATE","scope":"SELECTED","ids":["%s"],"move":{"dayOfWeek":6}}
                """.formatted(imageId));
        assertEquals(200, update.statusCode(), update.body());
        var updateId = AcademicFixtures.JSON.readTree(update.body()).path("id").asText();
        String applyUpdate = operations + "/" + updateId + "/confirm";
        var updated = authenticated(a, applyUpdate, "{}");
        assertEquals(200, updated.statusCode(), updated.body());
        assertEquals(updated.body(), authenticated(a, applyUpdate, "{}").body());
        assertEquals(java.time.LocalDate.of(2026, 11, 28), jdbc.queryForObject(
                "SELECT class_date FROM course_sessions WHERE manual_course_id=?::uuid AND assistant_source='AI_IMAGE'",
                java.time.LocalDate.class, imageId));
        assertEquals(404, authenticated(a, operations, """
                {"kind":"RESTORE","scope":"LATEST_REMOVAL"}
                """).statusCode());
        var singleRemoval = AcademicFixtures.JSON.readTree(authenticated(a, operations,
                "{\"kind\":\"REMOVE\",\"scope\":\"ALL\"}").body());
        assertTrue(singleRemoval.path("courses").size() > 1);
        String selection = operations + "/" + singleRemoval.path("id").asText() + "/confirm-selection";
        String selectedIds = "{\"ids\":[\"" + imageId + "\"]}";
        assertEquals(404, authenticated(b, selection, selectedIds).statusCode());
        assertEquals(409, authenticated(a, selection, "{\"ids\":[\"" + java.util.UUID.randomUUID() + "\"]}").statusCode());
        var partialRemoval = authenticated(a, selection, selectedIds);
        assertEquals(200, partialRemoval.statusCode(), partialRemoval.body());
        assertEquals(partialRemoval.body(), authenticated(a, selection, selectedIds).body());
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        var named = AcademicFixtures.JSON.readTree(authenticated(a, operations,
                "{\"kind\":\"RESTORE\",\"scope\":\"SELECTED\",\"ids\":[\"" + imageId + "\"]}").body());
        assertEquals(imageId, named.path("courses").get(0).path("id").asText());
        assertEquals(404, authenticated(b, operations + "/" + named.path("id").asText() + "/confirm", "{}").statusCode());
        assertEquals(1, AcademicFixtures.JSON.readTree(authenticated(a, operations,
                "{\"kind\":\"RESTORE\",\"scope\":\"ALL\"}").body()).path("courses").size());
        String applyNamed = operations + "/" + named.path("id").asText() + "/confirm";
        assertEquals(200, authenticated(a, applyNamed, "{}").statusCode());
        assertEquals(200, authenticated(a, applyNamed, "{}").statusCode());
        assertEquals(3, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Batch fixture %'", Integer.class));
        assertEquals(404, authenticated(a, operations, "{\"kind\":\"RESTORE\",\"scope\":\"ALL\"}").statusCode());
        jdbc.update("DELETE FROM assistant_course_operations WHERE id=?::uuid", updateId);
        jdbc.update("DELETE FROM assistant_course_operations WHERE id=?::uuid", stale);
        jdbc.update("DELETE FROM assistant_course_operations WHERE id=?::uuid", restoreId);
        jdbc.update("DELETE FROM assistant_course_operations WHERE id=?::uuid", removalId);
        // Keep the shared PostgreSQL fixture independent of test execution order.
        jdbc.update("DELETE FROM manual_course_batch_drafts WHERE id=?::uuid", draft.path("id").asText());
        jdbc.update("DELETE FROM manual_courses WHERE definition->>'name' LIKE 'Batch fixture %'");
    }

    /** Confirms expiry-independent cancellation, an owned AI receipt and persisted revocation audit. */
    @Test
    void assistantCourseLifecycleKeepsOwnershipAndAudit() throws Exception {
        var a = browser();
        var b = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals(200, login(b, "student-b").statusCode());
        var semester = awaitSync(a).path("term").path("id").asText();
        awaitSync(b);
        String base = "/api/v1/academic/schedule/manual-courses";
        String body = """
                {"semesterId":"%s","groups":[{"source":"AI_TEXT","course":{
                    "name":"Lifecycle fixture","location":"Z910","startTime":"23:30","endTime":"23:45","date":"2026-11-27"}}]}
                """.formatted(semester);
        var cancelled = AcademicFixtures.JSON.readTree(authenticated(a, base + "/batch-drafts", body).body()).path("id").asText();
        assertEquals(200, authenticated(a, base + "/batch-drafts/" + cancelled + "/cancel", "{}").statusCode());
        var refused = authenticated(a, base + "/batch-drafts/" + cancelled + "/confirm", "{}");
        assertEquals(409, refused.statusCode());
        assertTrue(refused.body().contains("DRAFT_CANCELLED"));
        var ready = AcademicFixtures.JSON.readTree(authenticated(a, base + "/batch-drafts", body).body()).path("id").asText();
        var receipt = AcademicFixtures.JSON.readTree(authenticated(a, base + "/batch-drafts/" + ready + "/confirm", "{}").body());
        var id = receipt.path("courseIds").get(0).asText();
        var list = AcademicFixtures.JSON.readTree(authenticated(a, base + "/assistant", null).body());
        assertEquals(id, list.get(0).path("id").asText());
        assertEquals("2026-11-27", list.get(0).path("dates").get(0).asText());
        assertFalse(authenticated(b, base + "/assistant", null).body().contains(id));
        String revoke = base + "/assistant/" + id + "/revoke";
        assertEquals(404, authenticated(b, revoke, "{}").statusCode());
        var manual = java.util.UUID.randomUUID();
        String owner = jdbc.queryForObject("SELECT user_id FROM manual_courses WHERE id=?::uuid", String.class, id);
        jdbc.update("INSERT INTO manual_courses(id,user_id,semester_id,definition,created_by) VALUES (?,?,?,'{}',?)",
                manual, owner, semester, owner);
        assertEquals(404, authenticated(a, base + "/assistant/" + manual + "/revoke", "{}").statusCode());
        var first = authenticated(a, revoke, "{}");
        assertEquals(200, first.statusCode(), first.body());
        assertEquals(first.body(), authenticated(a, revoke, "{}").body());
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE manual_course_id=?::uuid", Integer.class, id));
        assertTrue(authenticated(a, base + "/assistant?includeRevoked=true", null).body().contains(id));
        assertFalse(authenticated(a, base + "/assistant", null).body().contains(id));
        jdbc.update("DELETE FROM manual_courses WHERE id=? OR id=?::uuid", manual, id);
    }

    /** Runs the optional FastAPI-to-Java bridge against this test's real PostgreSQL and fake school. */
    @Test
    void assistantCrossServiceBridge() throws Exception {
        String executable = System.getenv("AUST_SPRINT_AGENT_PYTHON");
        org.junit.jupiter.api.Assumptions.assumeTrue(executable != null && !executable.isBlank());
        var a = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals("SUCCESS", awaitSync(a).path("status").asText());
        var root = java.nio.file.Path.of("..", "..", "ai-service").toAbsolutePath().normalize().toFile();
        var output = java.nio.file.Files.createTempFile("synthetic-agent-bridge", ".log");
        var child = new ProcessBuilder(executable, "tests/academic_java_bridge.py", Integer.toString(port))
                .directory(root).redirectErrorStream(true).redirectOutput(output.toFile());
        child.environment().put("PYTHONPATH", root.getAbsolutePath());
        child.environment().put("PYTHONUTF8", "1");
        var process = child.start();
        try (var writer = process.outputWriter(StandardCharsets.UTF_8)) {
            writer.write(AcademicFixtures.JSON.createObjectNode().put("token", appTokens.get(a)).toString());
        }
        try {
            assertTrue(process.waitFor(180, java.util.concurrent.TimeUnit.SECONDS), "Cross-service fixture timed out");
            assertEquals(0, process.exitValue(), java.nio.file.Files.readString(output));
            assertEquals(1, jdbc.queryForObject("SELECT count(*) FROM course_sessions WHERE course_name LIKE 'Bridge%'", Integer.class));
            assertEquals(1, jdbc.queryForObject("""
                    SELECT count(*) FROM manual_courses WHERE definition->>'name'='BridgeVision' AND revoked_at IS NOT NULL
                    """, Integer.class));
        } finally {
            if (process.isAlive()) {
                // On Windows the venv launcher delegates to a child that also holds the log file.
                var children = process.descendants().toList();
                children.forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly();
                process.waitFor();
                for (var descendant : children) {
                    descendant.onExit().get(10, java.util.concurrent.TimeUnit.SECONDS);
                }
            }
            java.nio.file.Files.deleteIfExists(output);
            jdbc.update("DELETE FROM manual_courses WHERE definition->>'name' IN ('BridgeText','BridgeVision')");
        }
    }

    /** Calls a test-only endpoint as the selected synthetic app session; body null requests a GET. */
    private HttpResponse<String> authenticated(HttpClient client, String url, String body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + url))
                .header("Authorization", "Bearer " + appTokens.get(client));
        if (body == null) request.GET();
        else request.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body));
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    /**
     * Rejected school credentials trigger reauthentication without invalidating persisted
     * schedules.
     *
     * @throws Exception local HTTP failure
     */
    @Test
    void classroomSessionReauthentication() throws Exception {
        var a = browser();
        assertEquals(200, login(a, "student-a").statusCode());
        mode = "rooms-rejected";
        var response = classroomRead(a, "occupancy?buildingId=B&date=2026-11-17");
        assertEquals(409, response.statusCode());
        assertTrue(response.body().contains("SCHOOL_REAUTHENTICATION_REQUIRED"));
        REQUESTS.clear();
        assertEquals(409, classroomRead(a, "occupancy?buildingId=B&date=2026-11-17").statusCode());
        assertTrue(REQUESTS.isEmpty());
        assertEquals(200, query(a).statusCode());
    }
    @Test
    void verifiedExamRoutesIsolateTermsAndUsersAndHandleRefresh() throws Exception {
        var a = browser();
        var b = browser();
        mode = "exam";
        assertEquals(200, login(a, "student-a").statusCode());
        assertEquals("SUCCESS", awaitSync(a).path("status").asString());
        assertEquals(200, login(b, "student-b").statusCode());
        assertEquals("SUCCESS", awaitSync(b).path("status").asString());
        REQUESTS.clear();

        var projects = examRead(a, "projects");
        assertEquals(200, projects.statusCode());
        assertEquals("[\"project-1\"]", projects.body());
        var projectRequest = REQUESTS.getLast();
        assertEquals("/common/get-biz-types", projectRequest.get("_path"));
        assertEquals("0", projectRequest.get("identity"));
        assertEquals(projectRequest.get("token"), projectRequest.get("_tokenHeader"));
        assertTrue(examRead(a, "semesters").body().contains("\"name\":\"Autumn\""));

        var currentTerm = examRead(a, "exams/me");
        assertEquals(200, currentTerm.statusCode());
        assertEquals("no-store", currentTerm.headers().firstValue("Cache-Control").orElseThrow());
        var rows = AcademicFixtures.JSON.readTree(currentTerm.body()).path("tasks");
        assertEquals(2, rows.size());
        assertTrue(rows.get(0).path("finished").booleanValue());
        assertFalse(rows.get(1).path("finished").booleanValue());
        assertEquals("100", rows.get(0).path("examTaskId").asString());
        assertEquals("200", rows.get(0).path("lessonId").asString());
        assertEquals("2026-11-19", rows.get(0).path("date").asString());
        assertEquals("09:00:00", rows.get(0).path("timeStart").asString());
        assertEquals("14:00", rows.get(1).path("timeStart").asString());
        assertTrue(currentTerm.body().contains("MIDTERM") && currentTerm.body().contains("FINAL"));
        var signed = REQUESTS.getLast();
        assertEquals(Set.of("biz_type_id", "semester_id", "token", "random", "timestamp", "sign"),
                signed.keySet().stream().filter(key -> !key.startsWith("_")).collect(java.util.stream.Collectors.toSet()));
        assertEquals(signed.get("token"), signed.get("_tokenHeader"));
        assertEquals("/student/exam/schedule/lesson/get-exam-tasks", signed.get("_path"));
        assertTrue(signed.get("sign").matches("[A-F0-9]{32}"));
        REQUESTS.clear();
        for (String term : List.of("old-term", "empty-term")) {
            var rejectedTerm = examRead(a, "exams/me?semesterId=" + term);
            assertEquals(409, rejectedTerm.statusCode());
            assertTrue(rejectedTerm.body().contains("EXAMS_CURRENT_TERM_ONLY"));
        }
        assertTrue(REQUESTS.stream().allMatch(row -> "/common/get-semester".equals(row.get("_path"))));
        assertEquals(409, examRead(a, "exams/me?semesterId=unknown").statusCode());
        assertEquals(409, examRead(a, "exams/me?bizTypeId=unknown").statusCode());
        assertTrue(examRead(b, "exams/me?semesterId=test-semester").body().contains("EXAM-B"));

        REQUESTS.clear();
        assertTrue(examRead(a, "exams/me?semesterId=test-semester").body().contains("EXAM-A"));
        assertEquals(List.of("/common/get-semester"), REQUESTS.stream().map(row -> row.get("_path")).toList());
        assertEquals(200, examRead(a, "exams/me?semesterId=test-semester&refresh=true").statusCode());
        assertEquals("test-semester", REQUESTS.getLast().get("semester_id"));
        mode = "exam-empty-envelope";
        assertTrue(examRead(a, "exams/me?semesterId=test-semester&refresh=true").body().contains("\"tasks\":[]"));
        mode = "exam-invalid";
        assertEquals(502, examRead(a, "exams/me?semesterId=test-semester&refresh=true").statusCode());
        mode = "exam-error";
        assertTrue(examRead(a, "exams/me?semesterId=test-semester&refresh=true").body().contains("SCHOOL_BUSINESS_REJECTED"));
        assertEquals("/check-token", REQUESTS.getLast().get("_path"));
        mode = "exam-token-invalid";
        var rejected = examRead(a, "exams/me?semesterId=test-semester&refresh=true");
        assertEquals(409, rejected.statusCode());
        assertTrue(rejected.body().contains("SCHOOL_REAUTHENTICATION_REQUIRED"));
        assertEquals(409, examRead(a, "exams/me?semesterId=test-semester").statusCode());
        assertTrue(examRead(b, "exams/me?semesterId=test-semester").body().contains("EXAM-B"));
        assertTrue(examRead(b, "semesters").body().contains("\"nextSemesterId\":\"empty-term\""));
        assertEquals(12, AcademicFixtures.JSON.readTree(examRead(b, "schedule/max-unit").body()).path("maxUnit").intValue());
        assertTrue(examRead(b, "schedule/semester-lessons?semesterId=old-term").body().contains("PENDING"));

        mode = "exam-rejected";
        assertEquals(409, examRead(b, "exams/me?semesterId=test-semester&refresh=true").statusCode());
        assertEquals("/student/exam/schedule/lesson/get-exam-tasks", REQUESTS.getLast().get("_path"));

        var unsigned = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/academic/exams/me")).GET().build();
        assertEquals(401, browser().send(unsigned, HttpResponse.BodyHandlers.ofString()).statusCode());
    }

    @Test
    void liveSessionCheckRequiresAuthenticationAndOnlyRevokesConfirmedExpiredCredentials() throws Exception {
        var a = browser();
        var b = browser();
        var anonymous = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/academic/session")).GET().build();
        assertEquals(401, a.send(anonymous, HttpResponse.BodyHandlers.ofString()).statusCode());
        assertEquals(200, login(a, "student-a").statusCode());
        awaitSync(a);
        assertEquals(200, login(b, "student-b").statusCode());
        awaitSync(b);
        mode = "token-check-inconclusive";
        assertEquals(502, examRead(a, "session").statusCode());
        mode = "ok";
        var verified = examRead(a, "session");
        assertEquals(200, verified.statusCode());
        assertTrue(verified.headers().firstValue("Cache-Control").orElse("").contains("no-store"));
        assertEquals("{\"connected\":true}", verified.body());
        assertEquals("/check-token", REQUESTS.getLast().get("_path"));
        mode = "exam-token-invalid";
        var expired = examRead(a, "session");
        assertEquals(409, expired.statusCode());
        assertTrue(expired.body().contains("SCHOOL_REAUTHENTICATION_REQUIRED"));
        assertEquals(409, examRead(a, "projects").statusCode());
        assertEquals(200, examRead(b, "session").statusCode());
        mode = "ok";
        var renew = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/auth/login"))
                .header("Authorization", "Bearer " + appTokens.get(a))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString("{\"studentId\":\"student-a\",\"password\":\"fixture\"}")).build();
        var renewed = a.send(renew, HttpResponse.BodyHandlers.ofString());
        assertEquals(200, renewed.statusCode());
        assertTrue(appTokens.get(a).equals(AcademicFixtures.JSON.readTree(renewed.body()).path("accessToken").asText("")));
        assertEquals(200, examRead(a, "session").statusCode());
        awaitSync(a);
    }

    private HttpResponse<String> examRead(HttpClient client, String path) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/academic/" + path))
                .header("Authorization", "Bearer " + appTokens.get(client)).GET().build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

}
