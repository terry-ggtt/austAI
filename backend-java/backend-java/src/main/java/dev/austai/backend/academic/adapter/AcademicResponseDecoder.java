package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.exception.AcademicImportException;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

/** Validates business success and decodes the payload exactly once. */
public final class AcademicResponseDecoder {
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
            .build();
    private static final JsonMapper STRICT_JSON = JSON.rebuild()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build();

    private AcademicResponseDecoder() {}

    public static JsonNode decode(JsonNode response, int maxDecodedBytes, boolean strict) {
        return decode(response, maxDecodedBytes, strict, false);
    }

    public static JsonNode decode(JsonNode response, int maxDecodedBytes, boolean strict, boolean emptyArray) {
        if (response == null || !response.isObject()) {
            fail("INVALID_STRUCTURE", null, "response");
        }
        String code = required(response, "err_code");
        if (!"00000".equals(code)) {
            fail("ACADEMIC_BUSINESS_ERROR", null, "err_code");
        }
        var message = response.get("err_msg");
        if (strict && message != null && !message.isNull() && !message.isString()) {
            fail("FIELD_TYPE_ERROR", null, "err_msg");
        }
        var payload = response.path("business_data");
        if (emptyArray && (payload.isMissingNode() || payload.isNull() || payload.isString() && payload.asString().isEmpty())) {
            return JSON.createArrayNode();
        }
        String encoded = required(response, "business_data");
        if (encoded.length() > 4 * ((maxDecodedBytes + 2) / 3)) {
            fail("PAYLOAD_TOO_LARGE", null, "business_data");
        }
        byte[] bytes;
        try {
            if (strict && encoded.length() % 4 != 0) {
                fail("INVALID_BASE64", null, "business_data");
            }
            bytes = Base64.getDecoder().decode(encoded);
            if (strict && !Base64.getEncoder().encodeToString(bytes).equals(encoded)) {
                fail("INVALID_BASE64", null, "business_data");
            }
        } catch (IllegalArgumentException e) {
            throw new AcademicImportException("INVALID_BASE64", null, "business_data");
        }
        if (bytes.length > maxDecodedBytes) {
            fail("PAYLOAD_TOO_LARGE", null, "business_data");
        }
        String decoded;
        try {
            decoded =
                    StandardCharsets.UTF_8
                            .newDecoder()
                            .onMalformedInput(CodingErrorAction.REPORT)
                            .onUnmappableCharacter(CodingErrorAction.REPORT)
                            .decode(ByteBuffer.wrap(bytes))
                            .toString();
        } catch (CharacterCodingException e) {
            throw new AcademicImportException("INVALID_UTF8", null, "business_data");
        }
        JsonNode array;
        try {
            array = (strict ? STRICT_JSON : JSON).readTree(decoded);
        } catch (JacksonException e) {
            throw new AcademicImportException("INVALID_JSON", null, "business_data");
        }
        if (array == null || (!array.isObject() && !array.isArray())) {
            fail("INVALID_STRUCTURE", null, "business_data");
        }
        return array;
    }

    private static String required(JsonNode node, String field) {
        var value = node.path(field);
        if (value.isMissingNode() || value.isNull() || (value.isString() && value.asString().isBlank())) {
            fail("MISSING_FIELD", null, field);
        }
        if (!value.isString()) fail("FIELD_TYPE_ERROR", null, field);
        return value.asString();
    }

    private static void fail(String code, Integer record, String field) {
        throw new AcademicImportException(code, record, field);
    }
}
