package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;

import dev.austai.backend.academic.adapter.AcademicSemesterAdapter;
import dev.austai.backend.academic.client.*;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.academic.security.AcademicRequestSigner;

import org.junit.jupiter.api.*;

import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

class AcademicClientTest {
    HttpServer server;
    AcademicHttpClient client;
    final AtomicInteger calls = new AtomicInteger();
    volatile String form;
    volatile String tokenHeader;
    volatile String body;
    volatile int status;
    volatile int delayMillis;

    /**
     * Starts only a loopback mock transport.
     *
     * @throws Exception local server failure
     */
    @BeforeEach
    void setup() throws Exception {
        status = 200;
        body =
                AcademicFixtures.envelope(
                                "{\"cur_semester_id\":\"test\",\"semesters\":[{\"id\":\"test\"}]}")
                        .toString();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    calls.incrementAndGet();
                    form =
                            new String(
                                    exchange.getRequestBody().readAllBytes(),
                                    StandardCharsets.UTF_8);
                    tokenHeader = exchange.getRequestHeaders().getFirst("token");
                    if (delayMillis > 0) {
                        try {
                            Thread.sleep(delayMillis);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                    }
                    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(status, bytes.length);
                    exchange.getResponseBody().write(bytes);
                    exchange.close();
                });
        server.start();
        client = new AcademicHttpClient(base(), "bootstrap", true);
    }

    /** Releases the local mock listener. */
    @AfterEach
    void close() {
        server.stop(0);
    }

    /**
     * @return loopback URL selected by the OS
     */
    URI base() {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/");
    }

    /**
     * @return synthetic paired school session
     */
    AcademicSession session() {
        return new AcademicSession(
                "synthetic",
                "name",
                "owner",
                "SCHOOL-TOKEN",
                "SCHOOL-SECRET",
                List.of("project"),
                Instant.now().plusSeconds(600));
    }

    /**
     * Tests the full session/form/sign/envelope/adapter chain against a real loopback HTTP server.
     */
    @Test
    void sessionBindingAndSignature() {
        var raw =
                client.postSession(
                        AcademicOperation.SEMESTERS, session(), Map.of("biz_type_id", "project"));
        var result = new AcademicSemesterAdapter().adapt(client.data(raw));
        assertEquals("test", result.currentSemesterId());
        assertEquals(List.of("test"), result.semesterIds());
        assertEquals("SCHOOL-TOKEN", tokenHeader);
        Map<String, String> fields = new HashMap<>();
        for (String part : form.split("&")) {
            String[] pair = part.split("=", 2);
            fields.put(
                    URLDecoder.decode(pair[0], StandardCharsets.UTF_8),
                    URLDecoder.decode(pair[1], StandardCharsets.UTF_8));
        }
        assertEquals(
                new AcademicRequestSigner()
                        .sign(
                                "SCHOOL-SECRET",
                                Map.of("token", "SCHOOL-TOKEN", "biz_type_id", "project"),
                                Long.parseLong(fields.get("timestamp")),
                                Integer.parseInt(fields.get("random"))),
                fields);
        assertFalse(form.contains("SCHOOL-SECRET"));
        assertEquals(1, calls.get());
    }

    /**
     * Arbitrary destinations, paths, extra params, token overrides and unowned projects fail
     * closed.
     */
    @Test
    void rejectsUnreviewedRequests() {
        assertThrows(
                IllegalArgumentException.class,
                () -> new AcademicHttpClient(URI.create("https://example.com/"), "k", true));
        assertEquals(
                "UNSUPPORTED_OPERATION",
                assertThrows(AcademicFailure.class, () -> client.post("../login", Map.of(), "k"))
                        .code());
        assertEquals(
                "INVALID_ACADEMIC_PARAMETERS",
                assertThrows(
                                AcademicFailure.class,
                                () -> client.post("login", Map.of("password", "x"), "k"))
                        .code());
        assertThrows(
                AcademicFailure.class,
                () ->
                        client.postSession(
                                AcademicOperation.SEMESTERS,
                                session(),
                                Map.of("token", "other", "biz_type_id", "project")));
        assertThrows(
                AcademicFailure.class,
                () ->
                        client.postSession(
                                AcademicOperation.SEMESTERS,
                                session(),
                                Map.of("biz_type_id", "other")));
        assertEquals(0, calls.get());
    }

    /** Request budget rejects locally without retrying school requests. */
    @Test
    void enforcesBudget() {
        var limited = new AcademicHttpClient(base(), "key", true, 1);
        limited.post("verify-code", Map.of(), "key");
        assertEquals(
                "SCHOOL_RATE_LIMITED",
                assertThrows(
                                AcademicFailure.class,
                                () -> limited.post("verify-code", Map.of(), "key"))
                        .code());
        assertEquals(1, calls.get());
    }

    /** HTTP/JSON/envelope failures expose only stable codes. */
    @Test
    void categorizesFailures() {
        status = 403;
        assertEquals(
                "SCHOOL_SESSION_REJECTED",
                assertThrows(
                                AcademicFailure.class,
                                () -> client.post("verify-code", Map.of(), "key"))
                        .code());
        status = 200;
        body = "PRIVATE-INVALID-JSON";
        var failure =
                assertThrows(
                        AcademicFailure.class, () -> client.post("verify-code", Map.of(), "key"));
        assertEquals("SCHOOL_RESPONSE_INVALID", failure.code());
        assertFalse(failure.toString().contains("PRIVATE"));
        assertThrows(AcademicFailure.class, () -> client.data(AcademicFixtures.envelope("null")));
        assertThrows(
                AcademicFailure.class,
                () ->
                        client.data(
                                AcademicFixtures.JSON
                                        .createObjectNode()
                                        .put("err_code", "NO")
                                        .put("err_msg", "PRIVATE")));
    }

    /** Adapter rejects missing fields and an unlisted current semester. */
    @Test
    void validatesSemesterEvidence() {
        var adapter = new AcademicSemesterAdapter();
        assertThrows(
                AcademicFailure.class,
                () -> adapter.adapt(AcademicFixtures.JSON.createObjectNode()));
        var data = AcademicFixtures.JSON.createObjectNode().put("cur_semester_id", "missing");
        data.putArray("semesters").addObject().put("id", "other");
        assertEquals(
                "SEMESTER_SELECTION_REQUIRED",
                assertThrows(AcademicFailure.class, () -> adapter.adapt(data)).code());
    }

    /** Draft classroom calls use the shared signer only against a loopback Mock server. */
    @Test
    void classroomRequestDrafts() {
        var classrooms = new AcademicClassroomClient(client);
        classrooms.query(
                AcademicOperation.CLASSROOM_BUILDINGS, session(), Map.of("authorized", "false"));
        assertFalse(form.contains("biz_type_id"));
        classrooms.query(
                AcademicOperation.CLASSROOM_BUILDINGS,
                session(),
                Map.of("authorized", "true", "biz_type_id", "project"));
        assertTrue(form.contains("biz_type_id=project"));
        assertEquals("SCHOOL-TOKEN", tokenHeader);
        assertThrows(
                AcademicFailure.class,
                () ->
                        classrooms.query(
                                AcademicOperation.CLASSROOM_BUILDINGS,
                                session(),
                                Map.of("authorized", "false", "biz_type_id", "project")));
        var production =
                new AcademicHttpClient(
                        URI.create("https://jwglyd.aust.edu.cn/app-ws/ws/app-service/"),
                        "key",
                        true);
        assertEquals(
                "CLASSROOM_CONTRACT_UNVERIFIED",
                assertThrows(
                                AcademicFailure.class,
                                () ->
                                        new AcademicClassroomClient(production)
                                                .query(
                                                        AcademicOperation.CLASSROOM_ROOMS,
                                                        session(),
                                                        Map.of("room_name", "Demo")))
                        .code());
        body =
                AcademicFixtures.JSON
                        .createObjectNode()
                        .put("err_code", "denied")
                        .put("err_msg", "PRIVATE")
                        .toString();
        assertEquals(
                "SCHOOL_BUSINESS_REJECTED",
                assertThrows(
                                AcademicFailure.class,
                                () ->
                                        classrooms.query(
                                                AcademicOperation.CLASSROOM_ROOMS,
                                                session(),
                                                Map.of("room_name", "Demo")))
                        .code());
    }

    /** Exercises the real HTTP timeout against a delayed loopback response without retries. */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void privateReadTimeout(boolean exam) {
        delayMillis = 16000;
        var failure =
                assertThrows(
                        AcademicFailure.class,
                        () -> {
                            if (exam) {
                                new dev.austai.backend.academic.client.AcademicReadClient(client)
                                        .exams(session(), "project", "test");
                            } else {
                                new AcademicClassroomClient(client)
                                        .dailyOccupancy(session(), "building-id", java.time.LocalDate.of(2026, 11, 17));
                            }
                        });
        assertEquals("SCHOOL_TIMEOUT", failure.code());
        assertEquals(1, calls.get());
    }

    /**
     * Exact empty end_date survives signing/form encoding; other blank fields stay rejected.
     *
     * @throws Exception fixture failure
     */
    @Test
    void dailyOccupancyProtocol() throws Exception {
        body = AcademicFixtures.envelope(ClassroomFixtures.example().toString()).toString();
        var rooms = new AcademicClassroomClient(client);
        var date = java.time.LocalDate.of(2026, 11, 17);
        var decoded = rooms.dailyOccupancy(session(), "building-id-not-code", date);
        assertEquals(1, decoded.get(0).get("rooms").size());
        Map<String, String> fields = new HashMap<>();
        for (String part : form.split("&")) {
            String[] pair = part.split("=", 2);
            fields.put(
                    URLDecoder.decode(pair[0], StandardCharsets.UTF_8),
                    URLDecoder.decode(pair[1], StandardCharsets.UTF_8));
        }
        assertEquals("", fields.get("end_date"));
        assertEquals("building-id-not-code", fields.get("building_id"));
        assertEquals(date.toString(), fields.get("start_date"));
        assertEquals("SCHOOL-TOKEN", tokenHeader);
        assertEquals(
                new AcademicRequestSigner()
                        .sign(
                                "SCHOOL-SECRET",
                                Map.of(
                                        "token",
                                        "SCHOOL-TOKEN",
                                        "building_id",
                                        "building-id-not-code",
                                        "start_date",
                                        date.toString(),
                                        "end_date",
                                        ""),
                                Long.parseLong(fields.get("timestamp")),
                                Integer.parseInt(fields.get("random"))),
                fields);
        assertEquals(1, calls.get());
        assertEquals(
                "INVALID_ACADEMIC_PARAMETERS",
                assertThrows(
                                AcademicFailure.class,
                                () ->
                                        client.postSession(
                                                AcademicOperation.CLASSROOM_SEARCH,
                                                session(),
                                                Map.of(
                                                        "building_id",
                                                        "B",
                                                        "start_date",
                                                        date.toString(),
                                                        "end_date",
                                                        " ")))
                        .code());
        assertThrows(
                AcademicFailure.class,
                () ->
                        client.postSession(
                                AcademicOperation.SEMESTERS, session(), Map.of("biz_type_id", "")));
        body = AcademicFixtures.envelope("[]").toString();
        assertTrue(rooms.dailyOccupancy(session(), "B", date).isEmpty());
        body = "{\"err_code\":\"unverified-error\",\"err_msg\":\"hidden\"}";
        assertEquals(
                "SCHOOL_BUSINESS_REJECTED",
                assertThrows(
                                AcademicFailure.class,
                                () -> rooms.dailyOccupancy(session(), "B", date))
                        .code());
        status = 401;
        assertEquals(
                "SCHOOL_SESSION_REJECTED",
                assertThrows(
                                AcademicFailure.class,
                                () -> rooms.dailyOccupancy(session(), "B", date))
                        .code());
    }

    /**
     * Reuses the signed form/envelope transport for recursive course details.
     *
     * @throws Exception fixture failure
     */
    @Test
    void courseDetailProtocol() throws Exception {
        body =
                AcademicFixtures.envelope(AcademicPlanTest.fixture("course-detail").toString())
                        .toString();
        var result = new AcademicReadClient(client).courseDetail(session(), "133777", "major");
        assertEquals(3, result.size());
        assertTrue(form.contains("plan_course_id=133777"));
        assertTrue(form.contains("plan_type=major"));
        assertFalse(form.contains("biz_type_id"));
        assertEquals("SCHOOL-TOKEN", tokenHeader);
    }

    /**
     * The actual decoded plan survives signed Mock HTTP, Base64 and recursive mapping.
     *
     * @throws Exception fixture failure
     */
    @Test
    void realPlanEnvelopeRegression() throws Exception {
        var original = AcademicRealPlanTest.fixture("aust_my_plan_decoded.json");
        body = AcademicFixtures.envelope(original.toString()).toString();
        var decoded = new AcademicReadClient(client).plan(session(), "project");
        assertEquals(original, decoded);
        var plan =
                new dev.austai.backend.academic.adapter.AcademicTrainingPlanAdapter()
                        .adapt(decoded);
        assertEquals(4, plan.courseTree().size());
        assertTrue(plan.courses().isEmpty());
        assertEquals(original.get("plan_course_groups"), plan.courseGroups());
        assertEquals(1, calls.get());
    }
}
