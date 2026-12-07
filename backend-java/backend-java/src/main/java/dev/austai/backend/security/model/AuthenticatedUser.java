package dev.austai.backend.security.model;

import dev.austai.backend.user.dto.UserResponse;

import java.util.UUID;

/** Identity resolved exclusively from an active database session. */
public record AuthenticatedUser(UserResponse user, UUID sessionId) {
    /**
     * @return internal ownership key
     */
    public String id() {
        return user.id();
    }
}
