package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import dev.austai.backend.academic.client.AcademicHttpClient;
import dev.austai.backend.academic.dto.AcademicLoginRequest;
import dev.austai.backend.academic.security.AcademicRequestSigner;

import org.junit.jupiter.api.Test;

import java.net.URI;
import java.util.Map;

class AcademicSignerTest {

    /** Compares a fixed vector computed independently by Python hashlib. */
    @Test
    void fixedVector() {
        var input = Map.of("user_code", "test-student", "passwd", "cGFzcw==");
        var signed = new AcademicRequestSigner().sign("test-key", input, 1700000000123L, 42);
        assertEquals("31D85B72839A09FB1776555BFABD3FF7", signed.get("sign"));
        assertEquals(2, input.size());
    }

    /** Prevents accidentally signing generated metadata twice. */
    @Test
    void rejectsGeneratedFields() {
        assertThrows(
                IllegalArgumentException.class,
                () -> new AcademicRequestSigner().sign("key", Map.of("sign", "x"), 1, 0));
    }

    /** Refuses arbitrary external origins. */
    @Test
    void restrictsOrigin() {
        assertThrows(
                IllegalArgumentException.class,
                () -> new AcademicHttpClient(URI.create("https://example.com/"), "x", true));
    }

    /** Credentials never appear in automatically generated debug strings. */
    @Test
    void redactsLoginInput() {
        assertFalse(
                new AcademicLoginRequest("student", "PRIVATE", null, null, null, null)
                        .toString()
                        .contains("PRIVATE"));
    }
}
