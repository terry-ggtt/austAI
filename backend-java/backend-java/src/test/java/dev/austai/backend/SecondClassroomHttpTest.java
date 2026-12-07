package dev.austai.backend;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.*;

import dev.austai.backend.secondclassroom.client.*;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;

import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.GZIPOutputStream;

class SecondClassroomHttpTest {
    HttpServer server;
    SecondClassroomHttpClient client;
    String response = "{\"code\":0,\"data\":{\"ok\":true},\"unknown\":7}";
    volatile String query, authorization, method, requestBody;
    int status = 200, delay = 0;
    boolean gzip;
    AtomicInteger calls = new AtomicInteger();

    /**
     * Starts a loopback-only fake school.
     *
     * @throws Exception listener failure
     */
    @BeforeEach
    void setup() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", this::handle);
        server.start();
        client = new SecondClassroomHttpClient(base(), true, 100, Duration.ofSeconds(2));
    }

    /**
     * @param ex loopback exchange
     * @throws IOException mock transport failure
     */
    void handle(HttpExchange ex) throws IOException {
        calls.incrementAndGet();
        query = ex.getRequestURI().getRawQuery();
        authorization = ex.getRequestHeaders().getFirst("Authorization");
        method = ex.getRequestMethod();
        requestBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        if (delay > 0)
            try {
                Thread.sleep(delay);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
        if (gzip) {
            var out = new ByteArrayOutputStream();
            try (var zip = new GZIPOutputStream(out)) {
                zip.write(bytes);
            }
            bytes = out.toByteArray();
            ex.getResponseHeaders().set("Content-Encoding", "gzip");
        }
        ex.getResponseHeaders().set("Content-Type", "text/plain;charset=utf-8");
        try {
            ex.sendResponseHeaders(status, bytes.length);
            ex.getResponseBody().write(bytes);
        } finally {
            ex.close();
        }
    }

    /** Stops only the mock listener. */
    @AfterEach
    void close() {
        server.stop(0);
    }

    /**
     * @return trusted loopback base
     */
    URI base() {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/");
    }

    /**
     * @param value synthetic input; validates both decoding layers and query integrity
     */
    @ParameterizedTest
    @ValueSource(strings = {"中文", "a b", "a&b", "a+b", "100%", "?=#/\\\"!@", ""})
    void specialCharacters(String value) {
        var uri = new SecondClassroomParamsCodec().uri(base(), "token", Map.of("password", value));
        String q = uri.getRawQuery();
        assertFalse(q.contains("&"));
        String decoded =
                URLDecoder.decode(
                        URLDecoder.decode(q.substring(7), StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8);
        assertEquals(value, AcademicFixtures.JSON.readTree(decoded).get("password").asString());
    }

    /** Verifies the two user-supplied byte-level examples exactly. */
    @Test
    void capturedEncoding() {
        var codec = new SecondClassroomParamsCodec();
        assertEquals(
                "params=%257B%2522id%2522:566950%257D",
                codec.uri(base(), "x", Map.of("id", 566950)).getRawQuery());
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("pageNum", 1);
        map.put("pageSize", 10);
        map.put("level", 10);
        assertEquals(
                "params=%257B%2522pageNum%2522:1,%2522pageSize%2522:10,%2522level%2522:10%257D",
                codec.uri(base(), "x", map).getRawQuery());
    }

    /**
     * Verifies form POST params, empty query, no login Authorization and no credential response.
     */
    @Test
    void loginQuery() {
        client.request(SecondClassroomOperation.LOGIN, Map.of("password", "fake&+%"), null);
        assertEquals("POST", method);
        assertTrue(requestBody.startsWith("params="));
        assertNull(authorization);
        assertNull(query);
        assertEquals(1, calls.get());
    }

    /** Verifies raw JWT and text/plain JSON with unknown fields. */
    @Test
    void rawAuthorization() {
        assertTrue(
                client.request(SecondClassroomOperation.PROFILE, Map.of(), "synthetic-token")
                        .get("ok")
                        .booleanValue());
        assertEquals("synthetic-token", authorization);
        assertEquals("GET", method);
    }

    /**
     * All three read operations verified live must send the raw current JWT.
     *
     * @param operation authenticated activity or organization read
     */
    @ParameterizedTest
    @EnumSource(
            value = SecondClassroomOperation.class,
            names = {"ACTIVITIES", "DETAIL", "ORGANIZATIONS"})
    void activityAuthentication(SecondClassroomOperation operation) {
        client.request(operation, Map.of(), "synthetic-token");
        assertEquals("synthetic-token", authorization);
    }

    /** Verifies gzip independent of text/plain content type. */
    @Test
    void gzip() {
        gzip = true;
        assertTrue(client.request(SecondClassroomOperation.PROFILE, Map.of(), "fake").has("ok"));
    }

    /**
     * @param http HTTP status
     * @param kind expected safe classification
     */
    @ParameterizedTest
    @CsvSource({
        "401,UNAUTHORIZED",
        "403,FORBIDDEN",
        "429,RATE_LIMITED",
        "500,UPSTREAM",
        "302,UPSTREAM"
    })
    void status(int http, String kind) {
        status = http;
        var e =
                assertThrows(
                        SecondClassroomFailure.class,
                        () -> client.request(SecondClassroomOperation.PROFILE, Map.of(), "fake"));
        assertEquals(kind, e.kind().name());
        assertEquals(1, calls.get());
    }

    /**
     * @param body malformed or failed envelope
     * @param kind expected error
     */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "not-json|JSON_INVALID",
                "{}|FIELD_INVALID",
                "{\"code\":0}|FIELD_INVALID",
                "{\"code\":1,\"msg\":\"SECRET\"}|BUSINESS",
                "{\"code\":\"0\",\"data\":{}}|FIELD_INVALID"
            })
    void envelopes(String body, String kind) {
        response = body;
        var e =
                assertThrows(
                        SecondClassroomFailure.class,
                        () -> client.request(SecondClassroomOperation.PROFILE, Map.of(), "fake"));
        assertEquals(kind, e.kind().name());
        assertFalse(e.toString().contains("SECRET"));
        assertNull(e.getCause());
    }

    /** Enforces total deadline and never retries password login. */
    @Test
    void timeout() {
        delay = 250;
        client = new SecondClassroomHttpClient(base(), true, 100, Duration.ofMillis(50));
        assertEquals(
                TIMEOUT,
                assertThrows(
                                SecondClassroomFailure.class,
                                () ->
                                        client.request(
                                                SecondClassroomOperation.LOGIN,
                                                Map.of("password", "fake"),
                                                null))
                        .kind());
        assertTrue(calls.get() <= 1);
    }

    /** Enforces disabled live access and process quota. */
    @Test
    void budget() {
        client = new SecondClassroomHttpClient(base(), true, 1, Duration.ofSeconds(2));
        client.request(SecondClassroomOperation.LOGIN, Map.of(), null);
        assertEquals(
                RATE_LIMITED,
                assertThrows(
                                SecondClassroomFailure.class,
                                () ->
                                        client.request(
                                                SecondClassroomOperation.LOGIN, Map.of(), null))
                        .kind());
        assertEquals(1, calls.get());
    }

    /** Missing credentials fail before networking. */
    @Test
    void missingToken() {
        assertEquals(
                NOT_BOUND,
                assertThrows(
                                SecondClassroomFailure.class,
                                () ->
                                        client.request(
                                                SecondClassroomOperation.PROFILE, Map.of(), null))
                        .kind());
        assertEquals(0, calls.get());
    }

    /** Oversized decompressed content is bounded. */
    @Test
    void gzipBomb() {
        gzip = true;
        response = "x".repeat(2 * 1024 * 1024 + 1);
        assertEquals(
                TOO_LARGE,
                assertThrows(
                                SecondClassroomFailure.class,
                                () ->
                                        client.request(
                                                SecondClassroomOperation.PROFILE, Map.of(), "fake"))
                        .kind());
    }

    /** Closed loopback port is classified without leaking the request URI. */
    @Test
    void networkFailure() {
        server.stop(0);
        var failure =
                assertThrows(
                        SecondClassroomFailure.class,
                        () ->
                                client.request(
                                        SecondClassroomOperation.LOGIN,
                                        Map.of("password", "SENSITIVE-FAKE-PASSWORD"),
                                        null));
        assertEquals(NETWORK, failure.kind());
        assertNull(failure.getCause());
        assertFalse(failure.toString().contains("SENSITIVE"));
    }

    /** Existing application logging never receives the school credential or login URI. */
    @Test
    void credentialLogging() {
        var logger =
                (ch.qos.logback.classic.Logger)
                        org.slf4j.LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        var sink =
                new ch.qos.logback.core.read.ListAppender<
                        ch.qos.logback.classic.spi.ILoggingEvent>();
        sink.start();
        logger.addAppender(sink);
        try {
            client.request(
                    SecondClassroomOperation.LOGIN,
                    Map.of("password", "SENSITIVE-FAKE-PASSWORD"),
                    null);
            client.request(SecondClassroomOperation.PROFILE, Map.of(), "SENSITIVE-FAKE-JWT");
            response =
                    "{\"code\":10001,\"msg\":\"SENSITIVE-FAKE-JWT"
                            + " SENSITIVE-FAKE-PASSWORD\",\"data\":null}";
            assertThrows(
                    SecondClassroomFailure.class,
                    () ->
                            client.request(
                                    SecondClassroomOperation.ACTIVITIES,
                                    Map.of(),
                                    "SENSITIVE-FAKE-JWT"));
            assertTrue(
                    sink.list.stream()
                            .anyMatch(
                                    event ->
                                            event.getFormattedMessage()
                                                    .contains("operation=ACTIVITIES code=10001")));
            for (var event : sink.list) {
                assertFalse(event.getFormattedMessage().contains("SENSITIVE-FAKE"));
                assertFalse(event.getFormattedMessage().contains("params="));
            }
        } finally {
            logger.detachAppender(sink);
            sink.stop();
        }
    }

    /** Live access is opt-in even when credentials and endpoint are configured. */
    @Test
    void disabled() {
        var disabled = new SecondClassroomHttpClient(base(), false, 100, Duration.ofSeconds(1));
        assertEquals(
                DISABLED,
                assertThrows(
                                SecondClassroomFailure.class,
                                () ->
                                        disabled.request(
                                                SecondClassroomOperation.LOGIN, Map.of(), null))
                        .kind());
        assertEquals(0, calls.get());
    }

    /** Checks actual socket body, special UTF-8, raw auth and accepted null cancellation data. */
    @Test
    void cancelFormAndNull() {
        response = "{\"code\":0,\"data\":null,\"msg\":\"ok\"}";
        assertTrue(
                client.request(
                                SecondClassroomOperation.CANCEL,
                                Map.of("id", 594898, "applyInfo", "中文 &+%"),
                                "synthetic")
                        .isNull());
        assertNull(query);
        assertEquals("POST", method);
        assertEquals("synthetic", authorization);
        String decoded =
                URLDecoder.decode(
                        URLDecoder.decode(requestBody.substring(7), StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8);
        assertEquals("中文 &+%", AcademicFixtures.JSON.readTree(decoded).path("applyInfo").asText());
        assertEquals(1, calls.get());
    }

    /** Checks nonempty request encoding and no automatic retry of rejected writes. */
    @Test
    void enrollmentFailureIsNotRetried() {
        response = "{\"code\":10000,\"data\":null,\"msg\":\"活动已满 synthetic\"}";
        var ex =
                assertThrows(
                        SecondClassroomFailure.class,
                        () ->
                                client.request(
                                        SecondClassroomOperation.ENROLL,
                                        Map.of("id", 594898, "personMaterial", List.of()),
                                        "synthetic"));
        assertEquals(BUSINESS, ex.kind());
        assertTrue(ex.reason().contains("活动已满"));
        assertFalse(ex.reason().contains("synthetic"));
        assertEquals(1, calls.get());
        assertTrue(requestBody.contains("%255B%255D"));
    }
}
