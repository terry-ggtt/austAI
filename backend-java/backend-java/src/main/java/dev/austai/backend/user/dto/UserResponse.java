package dev.austai.backend.user.dto;

/** Public identity only; no provider credentials or persistence entity. */
public record UserResponse(String id, String studentId, String displayName) {}
