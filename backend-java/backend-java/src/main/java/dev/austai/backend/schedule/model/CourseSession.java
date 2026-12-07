package dev.austai.backend.schedule.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;

/**
 * Public import/query DTO; legacy display fields remain compatible, arrays preserve source
 * structure.
 */
public record CourseSession(
        @NotBlank @Size(max = 32) String semesterId,
        @NotBlank @Size(max = 128) String lessonId,
        @Size(max = 64) String courseCode,
        @NotBlank @Size(max = 200) String courseName,
        @NotNull LocalDate date,
        @NotNull LocalTime startTime,
        @NotNull LocalTime endTime,
        @Positive Integer startUnit,
        @Positive Integer endUnit,
        @Size(max = 255) String classroom,
        @Size(max = 200) String teacher,
        @Size(max = 100) List<@NotNull Map<String, Object>> rooms,
        @Size(max = 100) List<@NotNull Map<String, Object>> teachers) {}
