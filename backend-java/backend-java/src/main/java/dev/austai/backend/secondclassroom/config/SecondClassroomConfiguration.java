package dev.austai.backend.secondclassroom.config;

import dev.austai.backend.secondclassroom.client.SecondClassroomHttpClient;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;

import java.net.URI;
import java.time.Duration;

@Configuration
public class SecondClassroomConfiguration {
    /**
     * @param enabled explicit live opt-in
     * @param budget process budget
     * @return fixed-origin client
     */
    @Bean
    public SecondClassroomHttpClient secondClassroomHttpClient(
            @Value("${aust.second-classroom.enabled:false}") boolean enabled,
            @Value("${aust.second-classroom.requests-per-minute:120}") int budget) {
        return new SecondClassroomHttpClient(
                URI.create("https://win.9xueqi.com/api/app/client/v1/"),
                enabled,
                budget,
                Duration.ofSeconds(15));
    }
}
