package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.client.AcademicHttpClient;
import dev.austai.backend.academic.dto.AcademicSemesterResponse;
import dev.austai.backend.academic.dto.AcademicSemesterResponse.Term;
import dev.austai.backend.academic.exception.AcademicFailure;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.TreeMap;

@Component
public class AcademicSemesterAdapter {
    /**
     * Validates the observed current-ID/list contract without inventing optional fields.
     *
     * @param data decoded school response
     * @return minimal immutable semester data
     * @throws AcademicFailure for malformed data or current ID missing from list
     */
    public AcademicSemesterResponse adapt(JsonNode data) {
        if (data == null || !data.isObject()) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        String current = AcademicHttpClient.id(data.get("cur_semester_id"));
        var items = data.get("semesters");
        if (items == null || !items.isArray() || items.size() > 1000) {
            throw new AcademicFailure("SCHOOL_RESPONSE_INVALID");
        }
        var terms = new LinkedHashMap<String, Term>();
        var chronology = new TreeMap<LocalDate, String>();
        boolean dated = true;
        for (var item : items) {
            var id = AcademicHttpClient.id(item.get("id"));
            terms.putIfAbsent(id, new Term(id, label(item.path("name")), label(item.path("year"))));
            try {
                var starts = LocalDate.parse(item.path("start_date").asString(""));
                if (chronology.putIfAbsent(starts, id) != null) dated = false;
            } catch (DateTimeParseException e) {
                dated = false;
            }
        }
        if (!terms.containsKey(current)) throw new AcademicFailure("SEMESTER_SELECTION_REQUIRED");

        String previous = null;
        String next = null;
        if (dated && chronology.size() == terms.size()) {
            var ordered = new ArrayList<>(chronology.values());
            int index = ordered.indexOf(current);
            if (index > 0) previous = ordered.get(index - 1);
            if (index + 1 < ordered.size()) next = ordered.get(index + 1);
        }
        return new AcademicSemesterResponse(current, List.copyOf(terms.keySet()), previous, next, List.copyOf(terms.values()));
    }

    private String label(JsonNode field) {
        if (field.isString()) return field.asString();
        return field.isIntegralNumber() ? field.toString() : null;
    }
}
