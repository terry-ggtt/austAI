package dev.austai.backend;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

/** Synthetic data only; no runtime test reads the user's real experiment output. */
final class AcademicFixtures {

    static final ObjectMapper JSON = JsonMapper.builder().build();

    /**
     * @return fresh synthetic occurrences
     * @throws Exception if the test fixture is unavailable
     */
    static ArrayNode rows() throws Exception {
        try (var input =
                AcademicFixtures.class.getResourceAsStream("/academic/synthetic-decoded.json")) {
            return (ArrayNode) JSON.readTree(input);
        }
    }

    /**
     * @param raw decoded JSON text
     * @return academic envelope encoded in UTF-8 Base64
     */
    static ObjectNode envelope(String raw) {
        return JSON.createObjectNode()
                .put("err_code", "00000")
                .put("err_msg", "")
                .put(
                        "business_data",
                        Base64.getEncoder().encodeToString(raw.getBytes(StandardCharsets.UTF_8)));
    }

    /**
     * @param rows synthetic occurrences
     * @return ready-to-submit local HTTP body
     */
    static String request(JsonNode rows) {
        return JSON.createObjectNode()
                .put("semesterId", "340")
                .set("response", envelope(rows.toString()))
                .toString();
    }
}
