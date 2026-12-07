package dev.austai.backend.secondclassroom.client;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.util.Map;

@Component
public class SecondClassroomReadClient {
    private final SecondClassroomHttpClient http;

    /**
     * @param http independent platform protocol over shared transport
     */
    public SecondClassroomReadClient(SecondClassroomHttpClient http) {
        this.http = http;
    }

    /**
     * @param operation reviewed read operation
     * @param fields raw filters
     * @param token optional JWT
     * @return upstream data for explicit DTO adaptation
     */
    public JsonNode read(SecondClassroomOperation operation, Map<String, ?> fields, String token) {
        if (operation == SecondClassroomOperation.LOGIN
                || operation == SecondClassroomOperation.ENROLL
                || operation == SecondClassroomOperation.CANCEL)
            throw new IllegalArgumentException("Read operation required");
        return http.request(operation, fields, token);
    }
}
