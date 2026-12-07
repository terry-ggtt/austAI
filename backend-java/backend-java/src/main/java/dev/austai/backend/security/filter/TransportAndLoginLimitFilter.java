package dev.austai.backend.security.filter;

import jakarta.servlet.*;
import jakarta.servlet.http.*;

import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/** Bounded per-process login limiter; forwarding headers are deliberately not trusted. */
public class TransportAndLoginLimitFilter extends OncePerRequestFilter {
    private final Clock clock;
    private final int limit;
    private final Map<String, Window> clients = new HashMap<>();

    private record Window(long minute, int count) {}

    /**
     * @param clock limiter clock
     * @param limit requests per remote address per minute
     */
    public TransportAndLoginLimitFilter(Clock clock, int limit) {
        if (limit < 1) {
            throw new IllegalArgumentException("Invalid rate limit");
        }
        this.clock = clock;
        this.limit = limit;
    }

    /**
     * @param address actual socket peer
     * @return whether this request is within quota
     */
    private synchronized boolean allow(String address) {
        long minute = clock.instant().getEpochSecond() / 60;
        clients.entrySet().removeIf(e -> e.getValue().minute() != minute);
        Window old = clients.get(address);
        if (old == null && clients.size() >= 10000) {
            return false;
        }
        int count = old == null ? 0 : old.count();
        if (count >= limit) {
            return false;
        }
        clients.put(address, new Window(minute, count + 1));
        return true;
    }

    /**
     * @param request incoming request
     * @param response error response
     * @param chain continuation
     * @throws IOException transport error
     * @throws ServletException dispatch error
     */
    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        boolean loopback =
                Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1").contains(request.getRemoteAddr())
                        && Set.of("127.0.0.1", "localhost", "::1", "[::1]")
                                .contains(request.getServerName());
        if (!request.isSecure() && !loopback) {
            AppTokenFilter.error(response, 403, "HTTPS_REQUIRED");
            return;
        }
        if ("POST".equals(request.getMethod()) && Set.of("/api/v1/auth/login", "/api/v1/second-classroom/auth/login", "/api/v1/cpdaily/session", "/api/v1/cpdaily/session/qrcode")
                        .contains(request.getServletPath())
                && !allow(request.getRemoteAddr())) {
            response.setHeader("Retry-After", "60");
            AppTokenFilter.error(response, 429, "LOGIN_RATE_LIMITED");
            return;
        }
        chain.doFilter(request, response);
    }
}

