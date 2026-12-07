package dev.austai.backend.secondclassroom.client;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.common.http.SchoolHttpTransport;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;

import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.*;
import java.util.zip.GZIPInputStream;

/** No URI logging, redirects or automatic retries; total response deadline and byte limits. */
public class SecondClassroomHttpClient {
    private static final org.slf4j.Logger LOG =
            org.slf4j.LoggerFactory.getLogger(SecondClassroomHttpClient.class);
    private final URI base;
    private final boolean enabled;
    private final int budget;
    private final Duration timeout;
    private long minute = -1;
    private int count;
    private final HttpClient http = SchoolHttpTransport.client();
    private final SecondClassroomParamsCodec codec = new SecondClassroomParamsCodec();
    private final JsonMapper json =
            JsonMapper.builder()
                    .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                    .build();

    /**
     * @param base school or loopback origin
     * @param enabled operator opt-in
     * @param budget calls/minute
     * @param timeout whole-response deadline
     */
    public SecondClassroomHttpClient(URI base, boolean enabled, int budget, Duration timeout) {
        if ((!base.toString().equals("https://win.9xueqi.com/api/app/client/v1/")
                        && !("http".equals(base.getScheme()) && "127.0.0.1".equals(base.getHost())))
                || budget < 1
                || timeout.isNegative()
                || timeout.isZero())
            throw new IllegalArgumentException("Invalid transport configuration");
        this.base = base;
        this.enabled = enabled;
        this.budget = budget;
        this.timeout = timeout;
    }

    /**
     * @param operation reviewed endpoint
     * @param params unencoded business fields
     * @param token raw JWT or null
     * @return validated envelope data; failures contain no upstream details
     */
    public JsonNode request(
            SecondClassroomOperation operation, Map<String, ?> params, String token) {
        if (!enabled) throw new SecondClassroomFailure(DISABLED);
        if (operation.authenticated && (token == null || token.isBlank()))
            throw new SecondClassroomFailure(NOT_BOUND);
        acquire();
        boolean post =
                operation == SecondClassroomOperation.LOGIN
                        || operation == SecondClassroomOperation.ENROLL
                        || operation == SecondClassroomOperation.CANCEL;
        var builder =
                HttpRequest.newBuilder(
                                post
                                        ? base.resolve(operation.path)
                                        : (operation == SecondClassroomOperation.FLOW_TEMPLATES
                                                ? URI.create(
                                                        base.resolve(operation.path)
                                                                + "?"
                                                                + codec.form(params))
                                                : codec.uri(base, operation.path, params)))
                        .timeout(timeout)
                        .header("Accept", "application/json, text/plain")
                        .header("Accept-Encoding", "gzip");
        if (operation.authenticated) builder.header("Authorization", token);
        if (post)
            builder.header("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8")
                    .POST(
                            HttpRequest.BodyPublishers.ofString(
                                    codec.form(params), java.nio.charset.StandardCharsets.UTF_8));
        else builder.GET();
        var future =
                http.sendAsync(
                        builder.build(),
                        info ->
                                SchoolHttpTransport.body(
                                        () -> new SecondClassroomFailure(TOO_LARGE)));
        try {
            var response = future.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            int status = response.statusCode();
            if (status == 401) throw new SecondClassroomFailure(UNAUTHORIZED);
            if (status == 403) throw new SecondClassroomFailure(FORBIDDEN);
            if (status == 429) throw new SecondClassroomFailure(RATE_LIMITED);
            if (status < 200 || status >= 300) throw new SecondClassroomFailure(UPSTREAM);
            byte[] body = response.body();
            if (response.headers()
                    .firstValue("Content-Encoding")
                    .orElse("")
                    .equalsIgnoreCase("gzip")) {
                try (var gzip = new GZIPInputStream(new ByteArrayInputStream(body))) {
                    body = gzip.readNBytes(SchoolHttpTransport.MAX_BYTES + 1);
                }
                if (body.length > SchoolHttpTransport.MAX_BYTES)
                    throw new SecondClassroomFailure(TOO_LARGE);
            }
            JsonNode envelope;
            try {
                envelope = json.readTree(body);
            } catch (tools.jackson.core.JacksonException e) {
                throw new SecondClassroomFailure(JSON_INVALID);
            }
            if (envelope == null
                    || !envelope.isObject()
                    || !envelope.path("code").isIntegralNumber())
                throw new SecondClassroomFailure(FIELD_INVALID);
            var businessCode = envelope.path("code").bigIntegerValue();
            if (!businessCode.equals(java.math.BigInteger.ZERO)) {
                // Only fixed operation name and bounded numeric code; never msg, URI or payload.
                LOG.warn(
                        "Second classroom rejected operation={} code={}",
                        operation.name(),
                        businessCode.bitLength() <= 32 ? businessCode.toString() : "OUT_OF_RANGE");
                throw new SecondClassroomFailure(
                        BUSINESS,
                        operation == SecondClassroomOperation.ENROLL
                                        || operation == SecondClassroomOperation.CANCEL
                                ? safeReason(envelope.path("msg").asText(""), token)
                                : null);
            }
            if (!envelope.has("data")
                    || (envelope.get("data").isNull()
                            && operation != SecondClassroomOperation.CANCEL))
                throw new SecondClassroomFailure(FIELD_INVALID);
            return envelope.get("data");
        } catch (TimeoutException e) {
            future.cancel(true);
            throw new SecondClassroomFailure(TIMEOUT);
        } catch (InterruptedException e) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw new SecondClassroomFailure(NETWORK);
        } catch (ExecutionException e) {
            if (e.getCause() instanceof SecondClassroomFailure f) throw f;
            throw new SecondClassroomFailure(
                    e.getCause() instanceof HttpTimeoutException ? TIMEOUT : NETWORK);
        } catch (IOException e) {
            throw new SecondClassroomFailure(JSON_INVALID);
        }
    }

    /**
     * @param message upstream reason @param token credential to redact @return bounded plain text,
     *     never logged
     */
    private String safeReason(String message, String token) {
        String safe = message.replaceAll("[\\p{Cntrl}]", " ");
        if (token != null && !token.isEmpty()) safe = safe.replace(token, "[redacted]");
        safe =
                safe.replaceAll(
                        "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]+", "[redacted]");
        return safe.substring(0, Math.min(500, safe.length()));
    }

    /** Reserves one process-wide call without retaining identity or credentials. */
    private synchronized void acquire() {
        long now = System.nanoTime() / TimeUnit.MINUTES.toNanos(1);
        if (minute != now) {
            minute = now;
            count = 0;
        }
        if (count >= budget) throw new SecondClassroomFailure(RATE_LIMITED);
        count++;
    }
}
