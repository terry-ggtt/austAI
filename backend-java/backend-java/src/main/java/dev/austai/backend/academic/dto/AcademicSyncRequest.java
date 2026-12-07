package dev.austai.backend.academic.dto;

import jakarta.validation.constraints.Pattern;

import java.time.LocalDate;

public record AcademicSyncRequest(
        LocalDate startDate,
        LocalDate endDate,
        @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String semesterId,
        @Pattern(regexp = "[A-Za-z0-9_-]{1,32}") String bizTypeId) {}
