package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;

import dev.austai.backend.security.filter.TransportAndLoginLimitFilter;
import dev.austai.backend.security.service.TokenCodec;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;

import java.time.*;
import java.util.HashSet;

class AuthBoundaryTest {
    /** Checks format, random uniqueness and deterministic digest without retaining tokens. */
    @Test
    void tokenFormatAndDigest() {
        var codec = new TokenCodec();
        var values = new HashSet<String>();
        for (int i = 0; i < 1000; i++) {
            var token = codec.generate();
            assertEquals(32, java.util.Base64.getUrlDecoder().decode(token).length);
            assertTrue(values.add(token));
            assertEquals(64, codec.hash(token).length());
            assertEquals(codec.hash(token), codec.hash(token));
        }
    }

    /**
     * Verifies rate rejection occurs before the school handler and nonlocal HTTP is denied.
     *
     * @throws Exception filter error
     */
    @Test
    void rateLimitAndHttps() throws Exception {
        var filter =
                new TransportAndLoginLimitFilter(Clock.fixed(Instant.EPOCH, ZoneOffset.UTC), 2);
        for (int i = 0; i < 3; i++) {
            var request = new MockHttpServletRequest("POST", "/api/v1/auth/login");
            request.setServletPath("/api/v1/auth/login");
            var response = new MockHttpServletResponse();
            filter.doFilter(request, response, new MockFilterChain());
            assertEquals(i < 2 ? 200 : 429, response.getStatus());
        }
        var remote = new MockHttpServletRequest("POST", "/api/v1/auth/login");
        remote.setRemoteAddr("192.0.2.1");
        var response = new MockHttpServletResponse();
        filter.doFilter(remote, response, new MockFilterChain());
        assertEquals(403, response.getStatus());
        assertTrue(response.getContentAsString().contains("HTTPS_REQUIRED"));
    }
}
