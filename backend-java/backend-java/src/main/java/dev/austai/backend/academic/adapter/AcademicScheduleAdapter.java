package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.exception.AcademicImportException;
import dev.austai.backend.schedule.model.CourseSession;

import jakarta.validation.Validator;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Component
public class AcademicScheduleAdapter implements ScheduleSourceAdapter {

    public static final int MAX_DECODED_BYTES = 1024 * 1024;

    private final Validator validator;
    private final JsonMapper json = JsonMapper.builder().build();

    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofPattern("HH:mm").withResolverStyle(ResolverStyle.STRICT);

    /**
     * @param validator standard DTO constraints
     */
    public AcademicScheduleAdapter(Validator validator) {
        this.validator = validator;
    }

    /**
     * Validates the envelope, decodes strict UTF-8 and maps every occurrence.
     *
     * @param semesterId target semester, never inferred from weeks
     * @param response acquired academic envelope
     * @return immutable course list
     * @throws AcademicImportException for malformed or unsuccessful source data
     */
    @Override
    public List<CourseSession> parse(String semesterId, JsonNode response) {
        if (semesterId == null || semesterId.isBlank() || semesterId.length() > 32) {
            fail("INVALID_REQUEST", null, "semesterId");
        }
        JsonNode array = AcademicResponseDecoder.decode(response, MAX_DECODED_BYTES, true);
        if (array == null || !array.isArray()) {
            fail("INVALID_STRUCTURE", null, "business_data");
        }
        if (array.size() > 1000) {
            fail("TOO_MANY_RECORDS", null, "business_data");
        }
        List<CourseSession> result = new ArrayList<>();
        for (int i = 0; i < array.size(); i++) {
            result.add(course(semesterId, array.get(i), i));
        }
        return List.copyOf(result);
    }

    /**
     * Maps a single source record without discarding array entries.
     *
     * @param semester target semester
     * @param row source record
     * @param index safe error location
     * @return validated DTO
     */
    private CourseSession course(String semester, JsonNode row, int index) {
        if (!row.isObject()) {
            fail("INVALID_STRUCTURE", index, "record");
        }
        JsonNode id = row.get("lesson_id");
        if (id == null || id.isNull()) {
            fail("MISSING_FIELD", index, "lesson_id");
        }
        // Observed IDs are integers; textual IDs are a documented compatibility extension.
        if (!id.isIntegralNumber() && !id.isString()) {
            fail("FIELD_TYPE_ERROR", index, "lesson_id");
        }
        String lesson = id.isString() ? id.asString() : id.toString();
        if (lesson.isBlank()) {
            fail("MISSING_FIELD", index, "lesson_id");
        }
        String name = text(row, "course_name", true, index);
        String code = text(row, "course_code", false, index);
        String date = text(row, "date", true, index);
        String start = text(row, "start_time", true, index);
        String end = text(row, "end_time", true, index);
        LocalDate day;
        LocalTime from;
        LocalTime to;
        try {
            if (!date.matches("\\d{4}-\\d{2}-\\d{2}")
                    || !start.matches("\\d{2}:\\d{2}")
                    || !end.matches("\\d{2}:\\d{2}")) {
                throw new DateTimeException("format");
            }
            day = LocalDate.parse(date);
            from = LocalTime.parse(start, TIME);
            to = LocalTime.parse(end, TIME);
            if (day.getYear() < 1 || !to.isAfter(from)) {
                throw new DateTimeException("range");
            }
        } catch (DateTimeException e) {
            throw new AcademicImportException("INVALID_DATE_TIME", index, "date/time");
        }
        Integer first = integer(row, "start_unit", index);
        Integer last = integer(row, "end_unit", index);
        if ((first == null) != (last == null) || first != null && (first < 1 || last < first)) {
            fail("INVALID_UNIT_RANGE", index, "start_unit/end_unit");
        }
        var rooms = objects(row, "rooms", index);
        var teachers = objects(row, "teachers", index);
        // Unknown fields remain uninterpreted; no schedule recurrence is derived from
        // weeks/weekstate.
        var course =
                new CourseSession(
                        semester,
                        lesson,
                        code,
                        name,
                        day,
                        from,
                        to,
                        first,
                        last,
                        display(rooms, 255),
                        display(teachers, 200),
                        rooms,
                        teachers);
        if (!validator.validate(course).isEmpty()) {
            fail("INVALID_FIELD", index, "record");
        }
        return course;
    }

    /**
     * Reads a strict string without coercing numbers or objects.
     *
     * @param node source object
     * @param field source key
     * @param required whether null/blank is forbidden
     * @param index record position, or null for envelope
     * @return string or null
     */
    private String text(JsonNode node, String field, boolean required, Integer index) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            if (required) {
                fail("MISSING_FIELD", index, field);
            }
            return null;
        }
        if (!value.isString()) {
            fail("FIELD_TYPE_ERROR", index, field);
        }
        String result = value.asString();
        if (required && result.isBlank()) {
            fail("MISSING_FIELD", index, field);
        }
        return result;
    }

    /**
     * Reads optional integer units with overflow protection.
     *
     * @param row source record
     * @param field unit key
     * @param index record position
     * @return integer or null
     */
    private Integer integer(JsonNode row, String field, int index) {
        JsonNode value = row.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isIntegralNumber() || !value.canConvertToInt()) {
            fail("FIELD_TYPE_ERROR", index, field);
        }
        return value.intValue();
    }

    /**
     * Preserves every structured object and validates known attribute types.
     *
     * @param row source record
     * @param field rooms or teachers
     * @param index safe record location
     * @return source objects; missing arrays normalize to empty
     */
    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> objects(JsonNode row, String field, int index) {
        JsonNode value = row.get(field);
        if (value == null || value.isNull()) {
            return List.of();
        }
        if (!value.isArray()) {
            fail("FIELD_TYPE_ERROR", index, field);
        }
        if (value.size() > 100) {
            fail("INVALID_FIELD", index, field);
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (JsonNode item : value) {
            if (!item.isObject()) {
                fail("FIELD_TYPE_ERROR", index, field);
            }
            for (String key : List.of("name", "code", "building", "address")) {
                text(item, key, false, index);
            }
            JsonNode id = item.get("id");
            if (id != null && !id.isNull() && !id.isIntegralNumber() && !id.isString()) {
                fail("FIELD_TYPE_ERROR", index, field + ".id");
            }
            result.add(json.convertValue(item, Map.class));
        }
        return List.copyOf(result);
    }

    /**
     * Builds a legacy display summary while JSONB retains the complete array.
     *
     * @param objects normalized rooms or teachers
     * @param max legacy column capacity
     * @return joined names, or null when absent/too long
     */
    private String display(List<Map<String, Object>> objects, int max) {
        String names =
                objects.stream()
                        .map(o -> o.get("name"))
                        .filter(Objects::nonNull)
                        .map(Object::toString)
                        .filter(s -> !s.isBlank())
                        .reduce((a, b) -> a + " / " + b)
                        .orElse(null);
        return names != null && names.length() > max ? null : names;
    }

    /**
     * Raises a safe input error.
     *
     * @param code stable category
     * @param index zero-based record location
     * @param field field name only
     * @throws AcademicImportException always
     */
    private void fail(String code, Integer index, String field) {
        throw new AcademicImportException(code, index, field);
    }
}
