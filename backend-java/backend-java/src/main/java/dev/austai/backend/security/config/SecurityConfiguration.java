package dev.austai.backend.security.config;

import dev.austai.backend.security.filter.AppTokenFilter;
import dev.austai.backend.security.filter.TransportAndLoginLimitFilter;
import dev.austai.backend.security.service.AppSessionService;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpMethod;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.web.cors.*;

import java.time.Clock;
import java.util.Arrays;
import java.util.List;

@Configuration
@EnableScheduling
public class SecurityConfiguration {
    /**
     * Prevents Boot from installing a generated-password authentication fallback.
     *
     * @return rejecting manager; Bearer validation is performed by AppTokenFilter
     */
    @Bean
    public org.springframework.security.authentication.AuthenticationManager
            authenticationManager() {
        return authentication -> {
            throw new org.springframework.security.authentication.BadCredentialsException(
                    "Bearer token required");
        };
    }

    /**
     * Configures header-only API auth; non-API CSRF protection remains enabled.
     *
     * @param http framework builder
     * @param sessions app session validator
     * @param clock limiter clock
     * @param env deployment profile
     * @param origins exact CORS origins
     * @param limit login quota
     * @return deny-by-default authentication chain
     * @throws Exception invalid configuration
     */
    @Bean
    public SecurityFilterChain security(
            HttpSecurity http,
            AppSessionService sessions,
            Clock clock,
            Environment env,
            @Value("${aust.auth.cors-origins:}") String origins,
            @Value("${aust.auth.login-per-minute:10}") int limit)
            throws Exception {
        var cors = new CorsConfiguration();
        var allowed =
                Arrays.stream(origins.split(","))
                        .map(String::trim)
                        .filter(s -> !s.isBlank())
                        .toList();
        if (allowed.stream().anyMatch(s -> s.contains("*"))) {
            throw new IllegalArgumentException("Exact CORS origins required");
        }
        cors.setAllowedOrigins(allowed);
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        cors.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Device-Name"));
        cors.setAllowCredentials(false);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        http.cors(c -> c.configurationSource(source));
        http.csrf(c -> c.ignoringRequestMatchers("/api/**"));
        http.sessionManagement(c -> c.sessionCreationPolicy(SessionCreationPolicy.STATELESS));
        http.requestCache(c -> c.disable());
        http.formLogin(c -> c.disable());
        http.httpBasic(c -> c.disable());
        http.logout(c -> c.disable());
        http.authorizeHttpRequests(
                c -> {
                    c.requestMatchers(HttpMethod.POST, "/api/v1/auth/login").permitAll();
                    c.requestMatchers(HttpMethod.GET, "/actuator/health", "/api/health")
                            .permitAll();
                    if (env.acceptsProfiles(Profiles.of("local"))) {
                        c.requestMatchers(HttpMethod.GET, "/academic", "/academic/app.js")
                                .permitAll();
                    }
                    c.requestMatchers(HttpMethod.GET, "/api/notices", "/api/notices/*",
                            "/api/v1/notices", "/api/v1/notices/*",
                            "/api/v1/colleges", "/api/v1/colleges/*", "/api/v1/campus/services").permitAll();
                    c.anyRequest().authenticated();
                });
        http.exceptionHandling(
                c ->
                        c.authenticationEntryPoint(
                                        (req, res, e) ->
                                                AppTokenFilter.error(
                                                        res, 401, "AUTHENTICATION_REQUIRED"))
                                .accessDeniedHandler(
                                        (req, res, e) ->
                                                AppTokenFilter.error(res, 403, "ACCESS_DENIED")));
        http.addFilterBefore(
                new TransportAndLoginLimitFilter(clock, limit), SecurityContextHolderFilter.class);
        http.addFilterBefore(new AppTokenFilter(sessions), AnonymousAuthenticationFilter.class);
        return http.build();
    }
}
