package dev.austai.backend.secondclassroom.model;

import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.Profile;

import java.time.Instant;
import java.util.UUID;

/** Internal database row, never returned from controllers. */
public record SecondClassroomSession(
        String userId,
        String schoolId,
        String studentCode,
        String externalUserId,
        String encryptedToken,
        String status,
        Instant createdAt,
        Instant verifiedAt,
        UUID generation,
        Profile profile) {
    /**
     * @return credential-free diagnostic
     */
    @Override
    public String toString() {
        return "SecondClassroomSession[REDACTED]";
    }
}
