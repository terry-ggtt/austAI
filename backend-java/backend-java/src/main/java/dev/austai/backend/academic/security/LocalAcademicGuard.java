package dev.austai.backend.academic.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.URI;
import java.util.Set;

/** Local-only origin boundary; does not pretend to be production authentication. */
@Component
@Profile("local")
@Order(-100)
public class LocalAcademicGuard extends OncePerRequestFilter {

    /**
     * Refuses accidental public binding while local anonymous endpoints exist.
     *
     * @param address configured listener address
     */
    public LocalAcademicGuard(@Value("${server.address}") String address) {
        if (!"127.0.0.1".equals(address)) {
            throw new IllegalStateException("Local profile requires 127.0.0.1 binding");
        }
    }

    /**
     * Rejects cross-origin browser requests and non-loopback hosts, disables caching.
     *
     * @param request browser request
     * @param response response
     * @param chain next handler
     * @throws IOException on transport failure
     * @throws ServletException on dispatch failure
     */
    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader(
                "Content-Security-Policy",
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';"
                        + " frame-ancestors 'none'; form-action 'self'");
        String origin = request.getHeader("Origin");
        boolean allowed =
                Set.of("127.0.0.1", "localhost", "::1", "[::1]").contains(request.getServerName())
                        && Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1")
                                .contains(request.getRemoteAddr());
        if (origin != null) {
            try {
                var uri = URI.create(origin);
                int port =
                        uri.getPort() < 0
                                ? ("https".equals(uri.getScheme()) ? 443 : 80)
                                : uri.getPort();
                allowed =
                        allowed
                                && request.getScheme().equals(uri.getScheme())
                                && request.getServerName().equals(uri.getHost())
                                && request.getServerPort() == port;
            } catch (IllegalArgumentException e) {
                allowed = false;
            }
        }
        if (!allowed) {
            response.setStatus(403);
            response.setContentType("application/json");
            response.getWriter()
                    .write(
                            "{\"code\":\"LOCAL_ORIGIN_REQUIRED\",\"message\":\"Use the local"
                                    + " application origin\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
