package dev.austai.backend.academic.config;

import dev.austai.backend.academic.client.AcademicHttpClient;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.PropertySource;

import java.net.URI;
import java.time.Clock;

@Configuration
@PropertySource("classpath:academic-protocol.properties")
public class AcademicConfiguration {

    /**
     * @param key public protocol constant
     * @param enabled opt-in live access
     * @param budget per-process outbound budget
     * @return fixed-origin school client
     */
    @Bean
    public AcademicHttpClient academicHttpClient(
            @Value("${academic.initial-key}") String key,
            @Value("${aust.academic.enabled:false}") boolean enabled,
            @Value("${aust.academic.max-requests-per-minute:120}") int budget) {
        return new AcademicHttpClient(
                URI.create("https://jwglyd.aust.edu.cn/app-ws/ws/app-service/"),
                key,
                enabled,
                budget);
    }

    /**
     * @return clock for session expiry and Shanghai week calculations
     */
    @Bean
    public Clock academicClock() {
        return Clock.systemUTC();
    }
}
