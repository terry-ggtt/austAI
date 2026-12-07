package dev.austai.backend.secondclassroom.controller;

import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import dev.austai.backend.secondclassroom.service.*;

import jakarta.validation.Valid;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/second-classroom")
public class SecondClassroomAuthController {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(SecondClassroomAuthController.class);
    private final SecondClassroomAuthService auth;
    private final SecondClassroomSessionService sessions;

    /**
     * @param auth verified login flow
     * @param sessions current-user storage
     */
    public SecondClassroomAuthController(
            SecondClassroomAuthService auth, SecondClassroomSessionService sessions) {
        this.auth = auth;
        this.sessions = sessions;
    }

    /**
     * @param request transient credentials
     * @return identity only
     */
    @PostMapping("/auth/login")
    public LoginResponse login(@Valid @RequestBody LoginRequest request) {
        try {
            var result = auth.login(request);
            LOG.info("Second classroom authorization result=SUCCESS");
            return result;
        } catch (dev.austai.backend.secondclassroom.exception.SecondClassroomFailure error) {
            LOG.warn("Second classroom authorization result={}", error.kind().name());
            throw error;
        }
    }

    /**
     * @param request explicit current-user browser action, never credentials
     * @return non-cacheable official-browser bootstrap; authentication and identity are checked upstream
     */
    @PostMapping("/auth/web-session")
    public org.springframework.http.ResponseEntity<WebSession> webSession(@Valid @RequestBody WebSessionRequest request) {
        return org.springframework.http.ResponseEntity.ok()
                .cacheControl(org.springframework.http.CacheControl.noStore())
                .header("Pragma", "no-cache").body(auth.webSession());
    }

    /** Deletes the local binding; no upstream revocation claim. */
    @DeleteMapping("/auth/session")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete() {
        sessions.delete();
    }

    /**
     * @return verified current profile
     */
    @GetMapping("/me")
    public Profile me() {
        return auth.me();
    }

    /**
     * @return binding state with no school credentials
     */
    @GetMapping("/auth/status")
    public Object status() {
        return sessions.status();
    }
}
