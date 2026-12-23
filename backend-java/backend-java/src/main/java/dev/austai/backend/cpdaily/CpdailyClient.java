package dev.austai.backend.cpdaily;

import dev.austai.backend.security.model.AuthFailure;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import javax.crypto.Cipher;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.CookieManager;
import java.net.HttpCookie;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.spec.X509EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** AUST's cloud IAP and the campus H5 JSON API. Every session owns a separate cookie jar. */
@Component
class CpdailyClient {
    static final String ORIGIN = "https://aust.campusphere.net";
    static final String OAUTH_ORIGIN = "https://api.campushoy.com";
    static final String LEAVE = "/wec-counselor-leave-apps/";
    static final String LEAVE_PAGE = LEAVE + "leave/home/index.html";
    private static final String USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            + "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final String RSA_KEY = "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDCpbRy8ZoyQvRPpUDIXycglTwVD"
            + "cYrLcv7P9HI4E7/TAPZiI3GN0ckTUVVWRvoo/re3uCOOJK+F+Ufh19XiRIdoPYCULsSy"
            + "EjcLLiyAS09mVOzhAQco84E/lM24T7rRTVID7LIgWPewyN8Nd5vzHET4Q3qTthoL8n82BwC1iXuVQIDAQAB";
    private static final Pattern LT = Pattern.compile("(?:^|&)_2lBepC=([a-zA-Z0-9]+)(?:&|$)");
    private static final Duration TIMEOUT = Duration.ofSeconds(6);
    private static final Duration QR_POLL_TIMEOUT = Duration.ofSeconds(32);
    private final ObjectMapper json;

    CpdailyClient(ObjectMapper json) {
        this.json = json;
    }

    record Session(HttpClient http, CookieManager cookies, Map<HttpCookie, Long> deadlines) {
        Session(HttpClient http, CookieManager cookies) {
            this(http, cookies, new IdentityHashMap<>());
        }
        @Override public String toString() { return "Session[REDACTED]"; }
    }
    private record StoredCookie(String name, String value, String domain, String path, int version,
                                boolean secure, boolean httpOnly, Long expiresAt) {}
    record QrChallenge(Session session, String qrId, String referer, String imageBase64) {}
    record QrPollResult(int status, String redirectUrl) {}

    String exportCookies(Session session, Instant now) {
        var deadlines = new IdentityHashMap<HttpCookie, Long>();
        var cookies = new ArrayList<StoredCookie>();
        for (var cookie : session.cookies().getCookieStore().get(URI.create(ORIGIN))) {
            if (cookie.hasExpired()) continue;
            if (cookie.getMaxAge() >= 0) {
                // Re-saving an unchanged cookie must not restart its Max-Age.
                long deadline = session.deadlines().getOrDefault(cookie, now.plusSeconds(
                        Math.min(cookie.getMaxAge(), Duration.ofDays(36_500).toSeconds())).getEpochSecond());
                if (deadline <= now.getEpochSecond()) continue;
                deadlines.put(cookie, deadline);
            }
            cookies.add(new StoredCookie(cookie.getName(), cookie.getValue(), cookie.getDomain(), cookie.getPath(),
                    cookie.getVersion(), cookie.getSecure(), cookie.isHttpOnly(), deadlines.get(cookie)));
        }
        session.deadlines().clear();
        session.deadlines().putAll(deadlines);
        return json.writeValueAsString(cookies);
    }

    Session restoreCookies(String encoded, Instant now) {
        var manager = new CookieManager();
        var origin = URI.create(ORIGIN);
        for (var saved : json.readValue(encoded, StoredCookie[].class)) {
            if (saved.expiresAt() != null && saved.expiresAt() <= now.getEpochSecond()) continue;
            var cookie = new HttpCookie(saved.name(), saved.value());
            cookie.setDomain(saved.domain());
            cookie.setPath(saved.path());
            cookie.setVersion(saved.version());
            cookie.setSecure(saved.secure());
            cookie.setHttpOnly(saved.httpOnly());
            if (saved.expiresAt() != null) cookie.setMaxAge(saved.expiresAt() - now.getEpochSecond());
            manager.getCookieStore().add(origin, cookie);
        }
        if (manager.getCookieStore().get(origin).isEmpty()) return null;
        var session = new Session(HttpClient.newBuilder().cookieHandler(manager)
                .connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build(), manager);
        exportCookies(session, now);
        return session;
    }

    Session login(String studentId, String password, UUID device) {
        var cookies = new CookieManager();
        var session = new Session(HttpClient.newBuilder().cookieHandler(cookies)
                .connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build(), cookies);
        var entry = get(session, URI.create(ORIGIN + "/iap/login?service=" + encode(ORIGIN + "/portal/login")), true);
        var lt = LT.matcher(entry.uri().getRawQuery() == null ? "" : entry.uri().getRawQuery());
        if (!entry.uri().getPath().equals("/iap/login/pc.html") || !lt.find()) {
            throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
        }
        var security = form(session, "/iap/security/lt", Map.of("lt", lt.group(1)), entry.uri(), Map.of());
        var config = security.path("result");
        if (config.path("needCaptcha").asBoolean(false)) throw new AuthFailure(409, "CPDAILY_CAPTCHA");
        var token = config.path("_lt").asText("");
        if (security.path("code").asInt(-1) != 200 || token.isBlank() || !config.hasNonNull("needCaptcha")) {
            throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
        }
        var fingerprint = device.toString().replace("-", "");
        var login = form(session, "/iap/doLogin", Map.of(
                "username", studentId, "password", encrypt(password), "mobile", "", "dllt", "",
                "captcha", "", "rememberMe", "false", "lt", token, "deviceId", device.toString(),
                "fingerprintId", fingerprint), entry.uri(), Map.of("deviceId", device.toString(), "fingerprintId", fingerprint));
        var result = login.path("resultCode").asText("");
        if (result.toUpperCase(Locale.ROOT).contains("CAPTCHA") || login.path("needCaptcha").asBoolean(false)) {
            throw new AuthFailure(409, "CPDAILY_CAPTCHA");
        }
        if (!result.equals("REDIRECT")) throw new AuthFailure(409, "CPDAILY_LOGIN_REJECTED");
        var ticket = checkedUri(URI.create(ORIGIN), login.path("url").asText(""));
        if (!ticket.getPath().equals("/portal/login")) throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
        get(session, ticket, true);
        return verifyLogin(session, studentId);
    }

    QrChallenge startQrLogin() {
        var cookies = new CookieManager();
        var session = new Session(HttpClient.newBuilder().cookieHandler(cookies)
                .connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build(), cookies);
        var target = ORIGIN + LEAVE_PAGE;
        var entry = getAllowed(session, URI.create(target), Set.of("aust.campusphere.net", "api.campushoy.com"));
        var query = parseQuery(entry.uri().getRawQuery());
        var payload = Map.of(
                "clientId", query.getOrDefault("client_id", "15803568709907071"),
                "redirectUri", query.getOrDefault("redirect_uri", target),
                "scope", query.getOrDefault("scope", "get_user_info"),
                "responseType", query.getOrDefault("response_type", "code"),
                "state", query.getOrDefault("state", "uag"),
                "supportFreeLogin", false
        );
        var referer = entry.uri().toString();
        var response = send(session, request(URI.create(OAUTH_ORIGIN + "/connect/qrcode/jsLogin"))
                .header("Referer", referer)
                .header("Origin", OAUTH_ORIGIN)
                .header("X-Requested-With", "XMLHttpRequest")
                .header("Content-Type", "application/json;charset=UTF-8")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload))).build());
        var root = parse(response);
        var qrId = root.path("data").path("qrId").asText("");
        if (root.path("errCode").asInt(-1) != 0 || !qrId.matches("[A-Za-z0-9_-]{6,128}")) {
            throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
        }
        var imageReq = request(URI.create(OAUTH_ORIGIN + "/connect/qrcode/image/" + qrId))
                .header("Referer", referer).GET().build();
        try {
            var imgResp = session.http().send(imageReq, HttpResponse.BodyHandlers.ofByteArray());
            if (imgResp.statusCode() != 200 || imgResp.body().length == 0 || imgResp.body().length > 200_000) {
                throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
            }
            return new QrChallenge(session, qrId, referer, Base64.getEncoder().encodeToString(imgResp.body()));
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        } catch (IOException error) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
    }

    QrPollResult pollQrLogin(QrChallenge challenge) {
        var req = HttpRequest.newBuilder(URI.create(OAUTH_ORIGIN + "/connect/qrcode/validation/" + challenge.qrId()))
                .timeout(QR_POLL_TIMEOUT)
                .header("User-Agent", USER_AGENT)
                .header("Accept", "application/json, text/plain, */*")
                .header("Referer", challenge.referer())
                .header("Origin", OAUTH_ORIGIN)
                .header("X-Requested-With", "XMLHttpRequest")
                .header("Content-Type", "application/json;charset=UTF-8")
                .POST(HttpRequest.BodyPublishers.ofString("{}")).build();
        try {
            var resp = challenge.session().http().send(req, HttpResponse.BodyHandlers.ofString());
            var root = parse(resp);
            if (root.path("errCode").asInt(0) != 0) throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
            var data = root.path("data");
            return new QrPollResult(data.path("status").asInt(-1), data.path("redirectUrl").asText(""));
        } catch (java.net.http.HttpTimeoutException timeout) {
            // Comet long-poll holds open when no status change occurred yet.
            return new QrPollResult(1, "");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        } catch (IOException error) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
    }

    Session completeQrLogin(QrChallenge challenge, String redirectUrl, String expectedStudentId) {
        var callback = checkedAllowedUri(URI.create(OAUTH_ORIGIN), redirectUrl, Set.of("aust.campusphere.net", "api.campushoy.com"));
        getAllowed(challenge.session(), callback, Set.of("aust.campusphere.net", "api.campushoy.com"));
        return verifyLogin(challenge.session(), expectedStudentId);
    }

    private Session verifyLogin(Session session, String studentId) {
        try {
            return verifyIdentity(session, studentId);
        } catch (AuthFailure failure) {
            if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw new AuthFailure(409, "CPDAILY_LOGIN_REJECTED");
            throw failure;
        }
    }

    // Only the existing campus SSO cookies may be used here. Never submit a login form or a write.
    void resume(Session session, String studentId) {
        var entry = get(session, URI.create(ORIGIN + "/iap/login?service=" + encode(ORIGIN + "/portal/login")), true);
        if (entry.uri().getPath().startsWith("/iap/login/")) {
            throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
        }
        verifyIdentity(session, studentId);
    }

    Session verifyIdentity(Session session, String studentId) {
        if (session.cookies().getCookieStore().get(URI.create(ORIGIN)).stream()
                .noneMatch(cookie -> cookie.getName().equals("MOD_AUTH_CAS") && !cookie.hasExpired() && !cookie.getValue().isBlank())) {
            throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
        }
        var profile = leave(session, "leave/stu/getStuBasicInfo", Map.of());
        if (profile.path("userId").asText("").isBlank() || profile.path("schoolName").asText("").isBlank()) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
        if (!studentId.equals(profile.path("userId").asText()) || !"安徽理工大学".equals(profile.path("schoolName").asText())) {
            throw new AuthFailure(403, "CPDAILY_ACCOUNT_MISMATCH");
        }
        return session;
    }

    JsonNode leave(Session session, String path, Object body) {
        return api(session, LEAVE + path, LEAVE_PAGE, body, false);
    }

    JsonNode apply(Session session, Object body) {
        return api(session, LEAVE + "leave/apply", LEAVE_PAGE, body, true);
    }

    JsonNode withdraw(Session session, Object body) {
        return api(session, LEAVE + "leave/withdraw", LEAVE_PAGE, body, true);
    }

    JsonNode report(Session session, Object body) {
        return api(session, LEAVE + "leave/report", LEAVE_PAGE, body, true);
    }

    String uploadObs(Session session, String policyPath, String previewPath, String refererPage, byte[] bytes, String ext) {
        var policy = api(session, policyPath, refererPage, Map.of("fileType", 1), false);
        var host = policy.path("host").asText("").replaceAll("/+$", "");
        var fileName = policy.path("fileName").asText("");
        var hostUri = checkedAllowedUri(URI.create(ORIGIN), host, Set.of("hw-wecres-counselor.campusphere.net", "wecres.campusphere.net"));
        if (fileName.isBlank() || !policy.path("formData").isObject()) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
        var ossKey = fileName + "." + ext;
        var boundary = "----QingtuObs" + UUID.randomUUID().toString().replace("-", "");
        var multipart = buildMultipart(boundary, policy.path("formData"), ossKey, bytes, ext);
        var uploadReq = HttpRequest.newBuilder(hostUri).timeout(Duration.ofSeconds(15))
                .header("User-Agent", USER_AGENT)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(multipart)).build();
        try {
            var uploadResp = session.http().send(uploadReq, HttpResponse.BodyHandlers.ofString());
            if (uploadResp.statusCode() != 200 && uploadResp.statusCode() != 204) {
                throw new AuthFailure(502, "CPDAILY_UPSTREAM");
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        } catch (IOException error) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
        var preview = api(session, previewPath, refererPage, Map.of("ossKey", ossKey), false);
        var url = preview.asText("");
        if (!attachmentUrl(url)) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
        return url;
    }

    static boolean attachmentUrl(String url) {
        try {
            var uri = URI.create(url);
            var host = uri.getHost();
            return "https".equals(uri.getScheme()) && host != null && host.endsWith(".campusphere.net")
                    && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443)
                    && uri.getRawFragment() == null && !uri.getPath().isBlank();
        } catch (IllegalArgumentException failure) {
            return false;
        }
    }

    JsonNode api(Session session, String path, String page, Object body, boolean write) {
        try {
            var response = send(session, request(URI.create(ORIGIN + path))
                    .header("Referer", ORIGIN + page).header("Content-Type", "application/json;charset=UTF-8")
                    .header("Origin", ORIGIN).header("X-Requested-With", "XMLHttpRequest")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build());
            int status = response.statusCode();
            if (status == 401) {
                throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
            }
            if (status / 100 == 3) {
                var target = checkedUri(URI.create(ORIGIN), response.headers().firstValue("Location").orElse(""));
                if (target.getPath().startsWith("/iap/login") || target.getPath().equals("/portal/login")) {
                    throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
                }
                throw new AuthFailure(502, "CPDAILY_UPSTREAM");
            }
            if (status == 403) throw new AuthFailure(403, "CPDAILY_SCHOOL_REJECTED");
            var data = parse(response);
            var code = data.path("code").asText("");
            var payload = data.path("datas");
            var loggedIn = payload.path("WEC-HASLOGIN");
            if (loggedIn.isBoolean() && !loggedIn.asBoolean()) {
                throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
            }
            if (code.equals("0")) return payload;
            if (status == 200) {
                throw switch (code) {
                    case "2210060000", "2210070006" -> new AuthFailure(404, "CPDAILY_RECORD_MISSING");
                    case "2210070011" -> new AuthFailure(409, "CPDAILY_OPEN_LEAVE");
                    case "2210070012", "430000001" -> new AuthFailure(409, "CPDAILY_LEAVE_TIME");
                    // This is a shared business error, including on detail reads.
                    case "2210010000" -> new AuthFailure(409, switch (path) {
                        case LEAVE + "leave/apply" -> "CPDAILY_APPLY_REJECTED";
                        case LEAVE + "leave/report" -> "CPDAILY_NATIVE_SIGN_REQUIRED";
                        default -> write && path.endsWith("/submitSign")
                                ? "CPDAILY_CHECKIN_REJECTED" : "CPDAILY_SCHOOL_REJECTED";
                    });
                    default -> code.matches("[0-9]+") ? new AuthFailure(409, "CPDAILY_SCHOOL_REJECTED")
                            : new AuthFailure(502, "CPDAILY_UPSTREAM");
                };
            }
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        } catch (AuthFailure failure) {
            if (write && failure.status() >= 500) throw new AuthFailure(502, "CPDAILY_WRITE_UNKNOWN");
            throw failure;
        }
    }

    private JsonNode form(Session session, String path, Map<String, String> body, URI referer, Map<String, String> headers) {
        var request = request(URI.create(ORIGIN + path)).header("X-Requested-With", "XMLHttpRequest")
                .header("Origin", ORIGIN).header("Referer", referer.toString())
                .header("Content-Type", "application/x-www-form-urlencoded");
        headers.forEach(request::header);
        var encoded = body.entrySet().stream().map(e -> encode(e.getKey()) + "=" + encode(e.getValue()))
                .collect(Collectors.joining("&"));
        return parse(send(session, request.POST(HttpRequest.BodyPublishers.ofString(encoded)).build()));
    }

    private HttpResponse<String> get(Session session, URI uri, boolean follow) {
        return getAllowed(session, uri, follow ? Set.of("aust.campusphere.net") : Set.of("aust.campusphere.net"));
    }

    private HttpResponse<String> getAllowed(Session session, URI uri, Set<String> hosts) {
        for (int hop = 0; hop < 8; hop++) {
            var response = send(session, request(uri).GET().build());
            if (response.statusCode() / 100 == 2) return response;
            if (response.statusCode() / 100 != 3) break;
            uri = checkedAllowedUri(uri, response.headers().firstValue("Location").orElse(""), hosts);
        }
        throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
    }

    private static HttpRequest.Builder request(URI uri) {
        return HttpRequest.newBuilder(uri).timeout(TIMEOUT).header("User-Agent", USER_AGENT)
                .header("Accept", "application/json, text/plain, */*");
    }

    private static URI checkedUri(URI base, String target) {
        return checkedAllowedUri(base, target, Set.of("aust.campusphere.net"));
    }

    private static URI checkedAllowedUri(URI base, String target, Set<String> allowedHosts) {
        try {
            var next = base.resolve(target);
            if (!target.isBlank() && "https".equals(next.getScheme())
                    && next.getHost() != null && allowedHosts.contains(next.getHost()) && next.getUserInfo() == null
                    && (next.getPort() == -1 || next.getPort() == 443)) return next;
        } catch (IllegalArgumentException ignored) {
            // Remote redirects may be malformed.
        }
        throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
    }

    private static Map<String, String> parseQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) return Map.of();
        var map = new HashMap<String, String>();
        for (var part : rawQuery.split("&")) {
            int eq = part.indexOf('=');
            if (eq > 0) {
                map.put(URLDecoder.decode(part.substring(0, eq), StandardCharsets.UTF_8),
                        URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8));
            }
        }
        return map;
    }

    private static byte[] buildMultipart(String boundary, JsonNode formData, String ossKey, byte[] fileBytes, String ext) {
        try {
            var out = new ByteArrayOutputStream(fileBytes.length + 1024);
            var fields = new LinkedHashMap<String, String>();
            formData.properties().forEach(entry -> fields.put(entry.getKey(), entry.getValue().asText("")));
            fields.put("key", ossKey);
            for (var entry : fields.entrySet()) {
                out.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
                out.write(("Content-Disposition: form-data; name=\"" + entry.getKey() + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                out.write((entry.getValue() + "\r\n").getBytes(StandardCharsets.UTF_8));
            }
            var mime = ("jpg".equals(ext) || "jpeg".equals(ext)) ? "image/jpeg" : "image/png";
            var baseName = ossKey.contains("/") ? ossKey.substring(ossKey.lastIndexOf('/') + 1) : ossKey;
            out.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
            out.write(("Content-Disposition: form-data; name=\"file\"; filename=\"" + baseName + "\"\r\n").getBytes(StandardCharsets.UTF_8));
            out.write(("Content-Type: " + mime + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            out.write(fileBytes);
            out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            return out.toByteArray();
        } catch (IOException impossible) {
            throw new AuthFailure(500, "CPDAILY_UPSTREAM");
        }
    }

    private static HttpResponse<String> send(Session session, HttpRequest request) {
        try {
            return session.http().send(request, HttpResponse.BodyHandlers.ofString());
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        } catch (IOException error) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
    }

    private JsonNode parse(HttpResponse<String> response) {
        if (response.statusCode() / 100 == 2 && response.body().length() <= 2_000_000) {
            try {
                var data = json.readTree(response.body());
                if (data != null && data.isObject()) return data;
            } catch (tools.jackson.core.JacksonException ignored) {
                // Never expose upstream content or parser diagnostics.
            }
        }
        throw new AuthFailure(502, "CPDAILY_UPSTREAM");
    }

    private static String encrypt(String password) {
        try {
            var key = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(RSA_KEY)));
            var cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            return "{rsa}" + Base64.getEncoder().encodeToString(cipher.doFinal(password.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException error) {
            throw new AuthFailure(400, "CPDAILY_LOGIN_REJECTED");
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
