package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.client.SecondClassroomAuthClient;
import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.model.SecondClassroomSession;
import dev.austai.backend.secondclassroom.repository.SecondClassroomSessionRepository;

import org.springframework.stereotype.Service;

import java.time.Clock;
import java.util.UUID;

@Service
public class SecondClassroomAuthService {
    private final SecondClassroomSessionService sessions;
    private final SecondClassroomSessionRepository repository;
    private final SecondClassroomAuthClient client;
    private final SecondClassroomTokenCipher cipher;
    private final SecondClassroomAdapter adapter;
    private final Clock clock;

    /**
     * @param sessions current identity
     * @param repository storage
     * @param client school authentication
     * @param cipher encryption
     * @param adapter validated projection
     * @param clock timestamps
     */
    public SecondClassroomAuthService(
            SecondClassroomSessionService sessions,
            SecondClassroomSessionRepository repository,
            SecondClassroomAuthClient client,
            SecondClassroomTokenCipher cipher,
            SecondClassroomAdapter adapter,
            Clock clock) {
        this.sessions = sessions;
        this.repository = repository;
        this.client = client;
        this.cipher = cipher;
        this.adapter = adapter;
        this.clock = clock;
    }

    /**
     * @param request transient login input
     * @return verified profile without credentials; failed validation never persists
     */
    public LoginResponse login(LoginRequest request) {
        var user = sessions.current();
        if (!request.studentCode().equals(user.user().studentId()))
            throw new SecondClassroomFailure(ACCOUNT_MISMATCH);
        cipher.requireKey();
        String token = client.login(request.studentCode(), request.password());
        var info = client.profile(token);
        Profile profile = adapter.profile(info, request.studentCode());
        var now = clock.instant();
        repository.save(
                new SecondClassroomSession(
                        user.id(),
                        "10361",
                        request.studentCode(),
                        adapter.id(info, "id"),
                        cipher.encrypt(user.id(), token),
                        "ACTIVE",
                        now,
                        now,
                        UUID.randomUUID(),
                        profile));
        return new LoginResponse(profile, true);
    }

    /**
     * Revalidate the current owner's binding before an explicit official-browser handoff.
     * @return transient official-origin storage; token and profile are never logged or persisted here
     * @throws SecondClassroomFailure when binding, identity, or live authentication cannot be verified
     */
    public WebSession webSession() {
        var row = sessions.require();
        return sessions.execute(row, token -> {
            var info = client.profile(token);
            adapter.profile(info, row.studentCode());
            var storage = new java.util.LinkedHashMap<String, String>();
            var profile = tools.jackson.databind.json.JsonMapper.builder().build().createObjectNode();
            for (String key : java.util.List.of("id", "code", "name", "schoolId", "schoolName",
                    "schoolShortName", "status", "identity", "avatar", "collegeName", "grade",
                    "majorName", "className", "hourUnit", "waysConvert", "isOpenHonorJoinNumber",
                    "organizationName", "modL")) {
                var value = info.get(key);
                if (value != null && !value.isNull() && !value.isObject() && !value.isArray()) profile.set(key, value);
            }
            profile.properties().forEach(entry -> {
                String key = switch (entry.getKey()) {
                    case "id" -> "userId";
                    case "code" -> "stuCode";
                    case "status" -> "isRegister";
                    case "hourUnit" -> "schoolHourunit";
                    default -> entry.getKey();
                };
                storage.put(key, entry.getValue().asText());
            });
            storage.put("Token", token);
            storage.put("schoolId", "10361");
            storage.put("resv", profile.toString());
            repository.verified(row, clock.instant());
            return new WebSession("https://win.9xueqi.com/#/home", java.util.Map.copyOf(storage));
        });
    }

    /**
     * @return freshly verified own profile; updates verification timestamp only after identity
     *     checks
     */
    public Profile me() {
        var row = sessions.require();
        var result =
                sessions.execute(
                        row, token -> adapter.profile(client.profile(token), row.studentCode()));
        repository.verified(row, clock.instant());
        return result;
    }
}
