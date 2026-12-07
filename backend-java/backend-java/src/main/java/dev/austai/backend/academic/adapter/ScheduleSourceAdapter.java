package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.exception.AcademicImportException;
import dev.austai.backend.schedule.model.CourseSession;

import tools.jackson.databind.JsonNode;

import java.util.List;

/** Small input boundary: adapters normalize data; they never access persistence or credentials. */
public interface ScheduleSourceAdapter {

    /**
     * Parses an acquired source response without network calls.
     *
     * @param semesterId caller-selected semester
     * @param response source envelope
     * @return validated standard occurrences; an empty list means a successful empty response
     * @throws AcademicImportException for invalid input
     */
    List<CourseSession> parse(String semesterId, JsonNode response);
}
