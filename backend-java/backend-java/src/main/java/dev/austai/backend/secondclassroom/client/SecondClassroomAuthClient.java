package dev.austai.backend.secondclassroom.client;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.util.Map;

@Component
public class SecondClassroomAuthClient {
    private final SecondClassroomHttpClient http;
    private final SecondClassroomAdapter adapter;

    /**
     * @param http bounded transport
     * @param adapter strict field parser
     */
    public SecondClassroomAuthClient(
            SecondClassroomHttpClient http, SecondClassroomAdapter adapter) {
        this.http = http;
        this.adapter = adapter;
    }

    /**
     * @param code requested student
     * @param password transient input
     * @return raw JWT for server storage only
     */
    public String login(String code, String password) {
        return adapter.required(
                http.request(
                        SecondClassroomOperation.LOGIN,
                        Map.of(
                                "schoolCode",
                                "10361",
                                "code",
                                code,
                                "password",
                                password,
                                "openId",
                                ""),
                        null),
                "access_token");
    }

    /**
     * @param token raw JWT
     * @return identity evidence; caller verifies school and student
     */
    public JsonNode profile(String token) {
        return http.request(SecondClassroomOperation.PROFILE, Map.of(), token);
    }
}
