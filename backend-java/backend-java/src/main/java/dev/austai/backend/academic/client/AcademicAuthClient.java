package dev.austai.backend.academic.client;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;

import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

@Service
public class AcademicAuthClient {

    private final AcademicHttpClient http;

    /**
     * @param http controlled transport
     */
    public AcademicAuthClient(AcademicHttpClient http) {
        this.http = http;
    }

    /** Check the existing school session using the same paired signing secret as the frontend. */
    public boolean tokenValid(AcademicSession session) {
        var valid = http.data(http.postSession(AcademicOperation.CHECK_TOKEN, session, Map.of())).path("valid");
        if (!valid.isBoolean()) throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        return valid.booleanValue();
    }

    /** A business error may be unrelated to login. Check the exact rejected credential pair once. */
    public boolean authorizationRejected(AcademicSession school, AcademicFailure failure) {
        if ("SCHOOL_SESSION_REJECTED".equals(failure.code())) return true;
        if (!"SCHOOL_BUSINESS_REJECTED".equals(failure.code())) return false;
        try {
            return !tokenValid(school);
        } catch (AcademicFailure validationFailure) {
            // A timeout, malformed response or inconclusive check must preserve the authorization.
            return "SCHOOL_SESSION_REJECTED".equals(validationFailure.code());
        }
    }

    /**
     * Authenticates only when the school's captcha switch explicitly permits ordinary login.
     *
     * @param studentId requested identity
     * @param password request-scoped plaintext, never retained
     * @return verified identity and the token/secret from the same response
     */
    public AcademicSession login(String studentId, String password) {
        var challenge = http.data(http.post("verify-code", Map.of(), http.initialKey()));
        if (!challenge.path("enable").isBoolean()) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        if (challenge.get("enable").booleanValue()) {
            throw new AcademicFailure("ADDITIONAL_VERIFICATION_REQUIRED");
        }
        var data =
                http.data(
                        http.post(
                                "login",
                                Map.of(
                                        "user_code",
                                        studentId,
                                        "passwd",
                                        Base64.getEncoder()
                                                .encodeToString(
                                                        password.getBytes(StandardCharsets.UTF_8))),
                                http.initialKey()));
        if (!"true".equals(AcademicHttpClient.required(data, "login_status"))) {
            throw new AcademicFailure("AUTHENTICATION_REJECTED");
        }
        if (!"0".equals(AcademicHttpClient.required(data, "cur_identity"))) {
            throw new AcademicFailure("UNSUPPORTED_IDENTITY");
        }
        var info = data.get("user_info");
        String verified = AcademicHttpClient.required(info, "user_code");
        if (!studentId.equals(verified)) {
            throw new AcademicFailure("IDENTITY_MISMATCH");
        }
        String name = AcademicHttpClient.required(info, "user_name");
        var projects = info.get("biz_type_infos");
        if (projects == null || !projects.isArray()) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        List<String> ids = new ArrayList<>();
        for (var project : projects) {
            ids.add(AcademicHttpClient.id(project.get("id")));
        }
        String owner;
        try {
            owner =
                    HexFormat.of()
                            .formatHex(
                                    MessageDigest.getInstance("SHA-256")
                                            .digest(
                                                    ("aust:" + verified)
                                                            .getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable");
        }
        return new AcademicSession(
                verified,
                name,
                owner,
                AcademicHttpClient.required(data, "token"),
                AcademicHttpClient.required(data, "secret"),
                ids,
                Instant.MAX);
    }
}
