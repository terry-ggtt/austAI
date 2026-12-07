package dev.austai.backend.academic.dto;

import java.util.List;

/** Term identifiers and optional labels consumed by the school frontend. */
public record AcademicSemesterResponse(String currentSemesterId, List<String> semesterIds,
        String previousSemesterId, String nextSemesterId, List<Term> terms) {
    public record Term(String id, String name, String year) {}

    public String select(String semesterId) {
        if (semesterId == null) return currentSemesterId;
        if (!semesterIds.contains(semesterId)) {
            throw new dev.austai.backend.academic.exception.AcademicFailure("SEMESTER_SELECTION_REQUIRED");
        }
        return semesterId;
    }
}
