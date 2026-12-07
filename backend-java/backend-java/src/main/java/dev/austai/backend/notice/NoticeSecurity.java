package dev.austai.backend.notice;

import dev.austai.backend.security.filter.AppTokenFilter;

import jakarta.servlet.*;
import jakarta.servlet.http.*;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Set;

/** Independent service chain: application user tokens never authorize imports. */
@Configuration
public class NoticeSecurity {
    /**
     * @param http chain builder @param token environment-injected secret @return bounded
     *     authenticated internal chain @throws Exception configuration error
     */
    @Bean
    @Order(1)
    SecurityFilterChain noticesInternal(
            HttpSecurity http, @Value("${aust.notices.import-token:}") String token)
            throws Exception {
        http.securityMatcher("/internal/v1/notices/**")
                .csrf(c -> c.disable())
                .sessionManagement(c -> c.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(c -> c.anyRequest().permitAll());
        http.addFilterBefore(new ImportFilter(token), AnonymousAuthenticationFilter.class);
        return http.build();
    }

    static class ImportFilter extends OncePerRequestFilter {
        final byte[] token;

        /**
         * @param token configured shared secret, empty disables imports
         */
        ImportFilter(String token) {
            this.token = token.getBytes(StandardCharsets.UTF_8);
        }

        /**
         * @param req incoming request @param res error output @param chain continuation @throws
         *     IOException transport @throws ServletException dispatch
         */
        protected void doFilterInternal(
                HttpServletRequest req, HttpServletResponse res, FilterChain chain)
                throws IOException, ServletException {
            boolean local =
                    Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1").contains(req.getRemoteAddr());
            if (!local && !req.isSecure()) {
                AppTokenFilter.error(res, 403, "HTTPS_REQUIRED");
                return;
            }
            String h = req.getHeader("Authorization");
            if (token.length < 32
                    || h == null
                    || !h.startsWith("Bearer ")
                    || java.util.Collections.list(req.getHeaders("Authorization")).size() != 1
                    || !MessageDigest.isEqual(
                            token, h.substring(7).getBytes(StandardCharsets.UTF_8))) {
                AppTokenFilter.error(res, 401, "INVALID_IMPORT_TOKEN");
                return;
            }
            byte[] body = req.getInputStream().readNBytes(8 * 1024 * 1024 + 1);
            if (body.length > 8 * 1024 * 1024) {
                AppTokenFilter.error(res, 413, "PAYLOAD_TOO_LARGE");
                return;
            }
            chain.doFilter(
                    new HttpServletRequestWrapper(req) {
                        /**
                         * @return bounded already-read body
                         */
                        @Override
                        public ServletInputStream getInputStream() {
                            var input = new ByteArrayInputStream(body);
                            return new ServletInputStream() {
                                /**
                                 * @return next buffered byte or EOF
                                 */
                                public int read() {
                                    return input.read();
                                }
                                /**
                                 * @return whether all buffered bytes were consumed
                                 */

                                public boolean isFinished() {
                                    return input.available() == 0;
                                }
                                /**
                                 * @return true for this bounded in-memory stream
                                 */

                                public boolean isReady() {
                                    return true;
                                }
                                /**
                                 * @param l unsupported async listener @throws
                                 *     UnsupportedOperationException synchronous import only
                                 */

                                public void setReadListener(ReadListener l) {
                                    throw new UnsupportedOperationException();
                                }
                            };
                        }
                    },
                    res);
        }
    }
}
