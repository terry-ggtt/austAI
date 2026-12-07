package dev.austai.backend.academic.adapter;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

@Component
public class AcademicCalendarAdapter {
    /**
     * @param data observed array (only empty response currently verified)
     * @return raw array copy; nonempty element schemas are deliberately not invented
     */
    public JsonNode adapt(JsonNode data) {
        return AcademicValueReader.array(data).deepCopy();
    }
}
