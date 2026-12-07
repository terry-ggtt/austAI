package dev.austai.backend.user.dto;

import dev.austai.backend.academic.dto.AcademicSyncResponse;

import java.time.Instant;

/** App token only; school secrets never enter response DTOs. */
public record LoginResponse(
        String accessToken,
        String tokenType,
        Instant expiresAt,
        UserResponse user,
        AcademicSyncResponse scheduleSync) {
    /**
     * @return redacted diagnostic
     */
    @Override
    public String toString() {
        return "LoginResponse[REDACTED]";
    }
}
