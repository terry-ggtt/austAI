package dev.austai.backend.security.filter;

import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.service.AppSessionService;

import jakarta.servlet.*;
import jakarta.servlet.http.*;

import org.springframework.dao.DataAccessException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.TransactionException;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;

/** Registered exclusively inside Spring Security, before anonymous authentication. */
public class AppTokenFilter extends OncePerRequestFilter {
    private final AppSessionService sessions;

    /**
     * @param sessions persistent token validator
     */
    public AppTokenFilter(AppSessionService sessions) {
        this.sessions = sessions;
    }

    /**
     * @param request bearer request
     * @param response safe error sink
     * @param chain security continuation
     * @throws IOException transport error
     * @throws ServletException dispatch error
     */
    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        String header = request.getHeader("Authorization");
        if (header != null) {
            try {
                if (!header.startsWith("Bearer ")
                        || java.util.Collections.list(request.getHeaders("Authorization")).size()
                                != 1) {
                    throw new AuthFailure(401, "INVALID_TOKEN");
                }
                var user = sessions.authenticate(header.substring(7));
                var context = SecurityContextHolder.createEmptyContext();
                context.setAuthentication(
                        new UsernamePasswordAuthenticationToken(user, null, List.of()));
                SecurityContextHolder.setContext(context);
            } catch (AuthFailure e) {
                error(response, e.status(), e.getMessage());
                return;
            } catch (DataAccessException | TransactionException e) {
                error(response, 503, "AUTH_STORAGE_UNAVAILABLE");
                return;
            }
        }
        chain.doFilter(request, response);
    }

    /**
     * @param response target
     * @param status HTTP status
     * @param code constant safe code
     * @throws IOException transport error
     */
    public static void error(HttpServletResponse response, int status, String code)
            throws IOException {
        SecurityContextHolder.clearContext();
        response.setStatus(status);
        response.setContentType("application/json");
        response.setHeader("Cache-Control", "no-store");
        if (status == 401) {
            response.setHeader("WWW-Authenticate", "Bearer");
        }
        response.getWriter().write("{\"code\":\"" + code + "\",\"message\":\"Request rejected\"}");
    }
}
