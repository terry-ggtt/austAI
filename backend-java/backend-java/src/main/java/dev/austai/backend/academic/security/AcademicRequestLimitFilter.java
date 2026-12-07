package dev.austai.backend.academic.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/** Limits the actual request stream, including chunked bodies, before JSON binding. */
@Component
public class AcademicRequestLimitFilter extends OncePerRequestFilter {

    public static final int MAX_BYTES = 2 * 1024 * 1024;

    /**
     * Buffers at most limit+1 bytes and rejects oversized imports with 413.
     *
     * @param request inbound request
     * @param response outbound response
     * @param chain remaining handlers
     * @throws IOException on transport failure
     * @throws ServletException on downstream servlet failure
     */
    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        String path = request.getServletPath().replaceAll(";[^/]*", "");
        boolean login =
                path.equals("/api/v1/auth/login") || path.equals("/api/v1/academic/login-and-sync");
        if (!login && !path.equals("/api/v1/schedule/import/academic")) {
            chain.doFilter(request, response);
            return;
        }
        int limit = login ? 16 * 1024 : MAX_BYTES;
        if (request.getContentLengthLong() > limit) {
            reject(response);
            return;
        }
        byte[] body = request.getInputStream().readNBytes(limit + 1);
        if (body.length > limit) {
            reject(response);
            return;
        }
        chain.doFilter(new BufferedRequest(request, body), response);
    }

    /**
     * @param response HTTP response; writes safe 413 JSON
     * @throws IOException on transport error
     */
    private void reject(HttpServletResponse response) throws IOException {
        response.setStatus(413);
        response.setContentType("application/json");
        response.getWriter()
                .write(
                        "{\"code\":\"PAYLOAD_TOO_LARGE\",\"message\":\"Request exceeds endpoint"
                                + " size limit\"}");
    }

    private static class BufferedRequest extends HttpServletRequestWrapper {

        private final byte[] body;

        /**
         * @param request original request
         * @param body bounded body bytes
         */
        BufferedRequest(HttpServletRequest request, byte[] body) {
            super(request);
            this.body = body;
        }

        /**
         * @return replayable bounded servlet input stream
         */
        @Override
        public ServletInputStream getInputStream() {
            return new BufferedInput(body);
        }

        /**
         * @return UTF-8 reader over bounded body
         */
        @Override
        public BufferedReader getReader() {
            return new BufferedReader(
                    new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
        }
    }

    private static class BufferedInput extends ServletInputStream {

        private final ByteArrayInputStream input;

        /**
         * @param bytes buffered request bytes
         */
        BufferedInput(byte[] bytes) {
            input = new ByteArrayInputStream(bytes);
        }

        /**
         * @return next byte or -1 at end
         */
        @Override
        public int read() {
            return input.read();
        }

        /**
         * @return whether all buffered bytes were consumed
         */
        @Override
        public boolean isFinished() {
            return input.available() == 0;
        }

        /**
         * @return true because input is memory-resident
         */
        @Override
        public boolean isReady() {
            return true;
        }

        /**
         * @param listener asynchronous listener; unsupported by this synchronous MVC endpoint
         */
        @Override
        public void setReadListener(ReadListener listener) {
            throw new UnsupportedOperationException("Synchronous request only");
        }
    }
}
