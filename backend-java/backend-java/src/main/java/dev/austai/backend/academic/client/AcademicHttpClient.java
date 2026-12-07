package dev.austai.backend.academic.client;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.security.AcademicRequestSigner;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Bounded, timeout-controlled school transport; redirects and automatic retries are disabled. */
public class AcademicHttpClient {

    private final URI base;
    private final int maxPerMinute;
    private long minute = -1;
    private int requests;

    private final boolean enabled;

    private final String initialKey;

    private final HttpClient http = dev.austai.backend.common.http.SchoolHttpTransport.client();

    private final ObjectMapper json =
            JsonMapper.builder()
                    .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                    .build();

    private final SecureRandom random = new SecureRandom();

    private final AcademicRequestSigner signer = new AcademicRequestSigner();

    /**
     * Only configuration/tests construct this transport; requests cannot choose URLs.
     *
     * @param base controlled school origin or loopback mock origin
     * @param initialKey observed public bootstrap key
     * @param enabled explicit operator switch for real outbound requests
     */
    public AcademicHttpClient(URI base, String initialKey, boolean enabled) {
        this(base, initialKey, enabled, 120);
    }

    /**
     * @param base trusted origin or loopback test server
     * @param initialKey bootstrap key
     * @param enabled explicit network access switch
     * @param maxPerMinute per-client outbound budget
     */
    public AcademicHttpClient(URI base, String initialKey, boolean enabled, int maxPerMinute) {
        if (maxPerMinute < 1) {
            throw new IllegalArgumentException("Invalid academic request budget");
        }
        this.maxPerMinute = maxPerMinute;
        boolean school =
                base.toString().equals("https://jwglyd.aust.edu.cn/app-ws/ws/app-service/");
        boolean mock = "http".equals(base.getScheme()) && "127.0.0.1".equals(base.getHost());
        if (!school && !mock) {
            throw new IllegalArgumentException("Unapproved academic origin");
        }
        this.base = base;
        this.initialKey = initialKey;
        this.enabled = enabled;
    }

    /**
     * @return public frontend bootstrap signing key; never returned by HTTP controllers
     */
    String initialKey() {
        return initialKey;
    }

    /**
     * Sends a signed form and returns the raw envelope.
     *
     * @param path fixed protocol path
     * @param params original business fields
     * @param secret signing key belonging to this request
     * @return parsed envelope; throws sanitized failures for transport problems
     */
    public JsonNode post(String path, Map<String, String> params, String secret) {
        if (!enabled) {
            throw new AcademicFailure("LIVE_ACCESS_DISABLED");
        }
        var operation = AcademicOperation.fromPath(path);
        // Unverified classroom operations are usable ONLY against the existing loopback Mock
        // transport.
        // AUST_ACADEMIC_ENABLED cannot override this evidence gate.
        if ((operation.classroomDraft()
                        || (operation == AcademicOperation.CLASSROOM_BUILDINGS
                                && (params == null || !"false".equals(params.get("authorized")))))
                && !"127.0.0.1".equals(base.getHost())) {
            throw new AcademicFailure("CLASSROOM_CONTRACT_UNVERIFIED");
        }
        if (params == null
                || !operation.accepts(params)
                || params.entrySet().stream()
                        .anyMatch(
                                entry ->
                                        entry.getValue() == null
                                                || (entry.getValue().isBlank()
                                                        && !(operation
                                                                        == AcademicOperation
                                                                                .CLASSROOM_SEARCH
                                                                && entry.getKey().equals("end_date")
                                                                && entry.getValue().isEmpty()))
                                                || entry.getValue().length() > 4096)) {
            throw new AcademicFailure("INVALID_ACADEMIC_PARAMETERS");
        }
        acquireBudget();
        var signed =
                signer.sign(secret, params, System.currentTimeMillis(), random.nextInt(100000));
        String form =
                signed.entrySet().stream()
                        .map(
                                e ->
                                        URLEncoder.encode(e.getKey(), StandardCharsets.UTF_8)
                                                + "="
                                                + URLEncoder.encode(
                                                        e.getValue(), StandardCharsets.UTF_8))
                        .reduce((a, b) -> a + "&" + b)
                        .orElse("");
        var request =
                HttpRequest.newBuilder(base.resolve(path))
                        .timeout(Duration.ofSeconds(15))
                        .header("Content-Type", "application/x-www-form-urlencoded")
                        .header("Accept", "application/json, text/plain, */*")
                        .header("Origin", "https://jwglyd.aust.edu.cn")
                        .header("Referer", "https://jwglyd.aust.edu.cn/app-web/")
                        .header("token", params.getOrDefault("token", ""))
                        .POST(HttpRequest.BodyPublishers.ofString(form))
                        .build();
        var future =
                http.sendAsync(
                        request,
                        info ->
                                dev.austai.backend.common.http.SchoolHttpTransport.body(
                                        () -> new AcademicFailure("SCHOOL_RESPONSE_TOO_LARGE")));
        try {
            // Whole response deadline, including the bounded body stream.
            var response = future.get(15, TimeUnit.SECONDS);
            if (response.statusCode() == 401 || response.statusCode() == 403) {
                throw new AcademicFailure("SCHOOL_SESSION_REJECTED");
            }
            if (response.statusCode() != 200) {
                throw new AcademicFailure("SCHOOL_UNAVAILABLE");
            }
            if (response.body().length > 2 * 1024 * 1024) {
                throw new AcademicFailure("SCHOOL_RESPONSE_TOO_LARGE");
            }
            return json.readTree(response.body());
        } catch (TimeoutException e) {
            future.cancel(true);
            throw new AcademicFailure("SCHOOL_TIMEOUT");
        } catch (InterruptedException e) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw new AcademicFailure("REQUEST_INTERRUPTED");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof java.net.http.HttpTimeoutException) {
                throw new AcademicFailure("SCHOOL_TIMEOUT");
            }
            if (e.getCause() instanceof AcademicFailure failure) {
                throw failure;
            }
            throw new AcademicFailure("SCHOOL_UNAVAILABLE");
        } catch (JacksonException e) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
    }

    /**
     * Binds token and signing secret from the same verified school session. The caller must resolve
     * a live session through AcademicSessionService first.
     *
     * @param operation reviewed session-bound operation
     * @param session verified credential pair
     * @param fields business fields excluding token
     * @return raw envelope for a business adapter
     */
    public JsonNode postSession(
            AcademicOperation operation,
            dev.austai.backend.academic.model.AcademicSession session,
            Map<String, String> fields) {
        if (session == null
                || fields == null
                || fields.containsKey("token")
                || !operation.fields().contains("token")) {
            throw new AcademicFailure("INVALID_ACADEMIC_PARAMETERS");
        }
        if (fields.containsKey("biz_type_id")
                && !session.projects().contains(fields.get("biz_type_id"))) {
            throw new AcademicFailure("PROJECT_SELECTION_REQUIRED");
        }
        var paired = new java.util.HashMap<>(fields);
        paired.put("token", session.token());
        return post(operation.path(), paired, session.secret());
    }

    /**
     * Rejects excess outbound calls without sleeping, retries, or retaining student identifiers.
     */
    private synchronized void acquireBudget() {
        long current = System.nanoTime() / java.util.concurrent.TimeUnit.MINUTES.toNanos(1);
        if (minute != current) {
            minute = current;
            requests = 0;
        }
        if (requests >= maxPerMinute) {
            throw new AcademicFailure("SCHOOL_RATE_LIMITED");
        }
        requests++;
    }

    /**
     * Validates and decodes a successful envelope without leaking upstream messages.
     *
     * @param envelope raw protocol response
     * @return decoded JSON object or array
     */
    public JsonNode data(JsonNode envelope) {
        return decode(envelope, false);
    }

    /** For list operations whose successful empty envelope represents zero records. */
    public JsonNode dataOrEmptyArray(JsonNode envelope) {
        return decode(envelope, true);
    }

    private JsonNode decode(JsonNode envelope, boolean emptyArray) {
        try {
            return dev.austai.backend.academic.adapter.AcademicResponseDecoder.decode(envelope, 2 * 1024 * 1024, false, emptyArray);
        } catch (dev.austai.backend.academic.exception.AcademicImportException e) {
            throw new AcademicFailure(switch (e.code()) {
                case "ACADEMIC_BUSINESS_ERROR" -> "SCHOOL_BUSINESS_REJECTED";
                case "PAYLOAD_TOO_LARGE" -> "SCHOOL_RESPONSE_TOO_LARGE";
                default -> "SCHOOL_RESPONSE_INVALID";
            });
        }
    }

    /**
     * @param node object
     * @param field required text field
     * @return nonblank value
     */
    public static String required(JsonNode node, String field) {
        var value = node == null ? null : node.get(field);
        if (value == null || !value.isString() || value.asString().isBlank()) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        return value.asString();
    }

    /**
     * @param node scalar identifier
     * @return normalized string without numeric coercion loss
     */
    public static String id(JsonNode node) {
        if (node == null || (!node.isString() && !node.isIntegralNumber())) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        String value = node.isString() ? node.asString() : node.toString();
        if (value.isBlank() || value.length() > 32) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        return value;
    }
}
