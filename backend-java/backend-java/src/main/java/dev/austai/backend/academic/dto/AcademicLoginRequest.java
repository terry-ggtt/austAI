package dev.austai.backend.academic.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;

public record AcademicLoginRequest(
        @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String studentId,
        @NotBlank @Size(max = 256) String password,
        LocalDate startDate,
        LocalDate endDate,
        @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String semesterId,
        @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String bizTypeId) {

    /**
     * @return safe diagnostic string without request credentials
     */
    @Override
    public String toString() {
        return "LoginRequest[REDACTED]";
    }
}
