package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.austai.backend.academic.adapter.AcademicScheduleAdapter;
import dev.austai.backend.academic.exception.AcademicImportException;

import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.Base64;

class AcademicScheduleAdapterTest {

    private ValidatorFactory factory;

    private AcademicScheduleAdapter adapter;

    /** Sets up real Jakarta validation without Spring or a database. */
    @BeforeEach
    void setup() {
        factory = Validation.buildDefaultValidatorFactory();
        adapter = new AcademicScheduleAdapter(factory.getValidator());
    }

    /** Releases validator resources. */
    @AfterEach
    void close() {
        factory.close();
    }

    /**
     * @param code expected error category
     * @param envelope raw response
     * @return safe parsing exception
     */
    private AcademicImportException rejects(String code, JsonNode envelope) {
        var error =
                assertThrows(AcademicImportException.class, () -> adapter.parse("340", envelope));
        assertEquals(code, error.code());
        return error;
    }

    /**
     * Verifies observed integer IDs, strict formats and all structured entries.
     *
     * @throws Exception for fixture failures
     */
    @Test
    void mapsObservedShapeAndAllArrayEntries() throws Exception {
        var courses =
                adapter.parse("340", AcademicFixtures.envelope(AcademicFixtures.rows().toString()));
        assertEquals(2, courses.size());
        assertEquals("900001", courses.getFirst().lessonId());
        assertEquals(2, courses.getFirst().teachers().size());
        assertEquals(2, courses.getFirst().rooms().size());
        assertEquals("Synthetic address", courses.getFirst().rooms().getFirst().get("address"));
        assertEquals("Test Room A / Test Room B", courses.getFirst().classroom());
    }

    /** Invalid alphabet never becomes an empty successful schedule. */
    @Test
    void rejectsInvalidBase64() {
        rejects("INVALID_BASE64", AcademicFixtures.envelope("[]").put("business_data", "!!!!"));
    }

    /** Truncation removing padding is explicitly rejected. */
    @Test
    void rejectsTruncatedBase64() {
        rejects("INVALID_BASE64", AcademicFixtures.envelope("[]").put("business_data", "W10"));
    }

    /** Decodable Base64 containing truncated JSON is reported as JSON failure. */
    @Test
    void rejectsTruncatedJson() {
        rejects("INVALID_JSON", AcademicFixtures.envelope("[{"));
    }

    /** A syntactically valid object is not a course array. */
    @Test
    void rejectsWrongRoot() {
        rejects("INVALID_STRUCTURE", AcademicFixtures.envelope("{}"));
    }

    /** Rejects trailing roots rather than silently accepting the first array. */
    @Test
    void rejectsTrailingJson() {
        rejects("INVALID_JSON", AcademicFixtures.envelope("[] {}"));
    }

    /** Rejects duplicate JSON keys with ambiguous meanings. */
    @Test
    void rejectsDuplicateKeys() {
        rejects("INVALID_JSON", AcademicFixtures.envelope("[{\"lesson_id\":1,\"lesson_id\":2}]"));
    }

    /** Upstream error messages are never copied into exceptions. */
    @Test
    void rejectsBusinessErrorWithoutLeakingMessage() {
        var error =
                rejects(
                        "ACADEMIC_BUSINESS_ERROR",
                        AcademicFixtures.envelope("[]")
                                .put("err_code", "DENIED")
                                .put("err_msg", "PRIVATE_TEST_SECRET"));
        assertFalse(error.toString().contains("PRIVATE_TEST_SECRET"));
    }

    /** Distinguishes missing envelope data from an empty course list. */
    @Test
    void rejectsMissingBusinessData() {
        var response = AcademicFixtures.envelope("[]");
        response.remove("business_data");
        rejects("MISSING_FIELD", response);
    }

    /** Rejects ill-formed UTF-8 bytes rather than substituting replacement characters. */
    @Test
    void rejectsInvalidUtf8() {
        rejects(
                "INVALID_UTF8",
                AcademicFixtures.envelope("[]")
                        .put(
                                "business_data",
                                Base64.getEncoder()
                                        .encodeToString(new byte[] {(byte) 0xc3, 0x28})));
    }

    /**
     * @throws Exception for fixture failures
     */
    @Test
    void rejectsMissingCourseField() throws Exception {
        var rows = AcademicFixtures.rows();
        ((ObjectNode) rows.get(0)).remove("course_name");
        var error = rejects("MISSING_FIELD", AcademicFixtures.envelope(rows.toString()));
        assertEquals(0, error.recordIndex());
        assertEquals("course_name", error.field());
    }

    /**
     * @throws Exception for fixture failures
     */
    @Test
    void rejectsWrongFieldType() throws Exception {
        var rows = AcademicFixtures.rows();
        ((ObjectNode) rows.get(0)).put("start_unit", "1");
        rejects("FIELD_TYPE_ERROR", AcademicFixtures.envelope(rows.toString()));
    }

    /**
     * @throws Exception for fixture failures
     */
    @Test
    void rejectsInvalidDatesAndTimes() throws Exception {
        for (String[] change :
                new String[][] {
                    {"date", "2026-02-30"},
                    {"start_time", "25:00"},
                    {"end_time", "07:00"},
                    {"start_time", "08:00:00"}
                }) {
            var rows = AcademicFixtures.rows();
            ((ObjectNode) rows.get(0)).put(change[0], change[1]);
            rejects("INVALID_DATE_TIME", AcademicFixtures.envelope(rows.toString()));
        }
    }

    /**
     * @throws Exception for fixture failures
     */
    @Test
    void rejectsMalformedArrays() throws Exception {
        var rows = AcademicFixtures.rows();
        ((ObjectNode) rows.get(0)).put("rooms", "Room");
        rejects("FIELD_TYPE_ERROR", AcademicFixtures.envelope(rows.toString()));
    }

    /**
     * @throws Exception for fixture failures
     */
    @Test
    void acceptsDocumentedOptionalFieldsAndTextIds() throws Exception {
        var rows = AcademicFixtures.rows();
        var row = (ObjectNode) rows.get(0);
        row.put("lesson_id", "external-id");
        row.remove("rooms");
        row.remove("teachers");
        row.remove("start_unit");
        row.remove("end_unit");
        var c = adapter.parse("340", AcademicFixtures.envelope(rows.toString())).getFirst();
        assertTrue(c.rooms().isEmpty());
        assertNull(c.startUnit());
    }

    /** Empty arrays are successful only after the envelope and encoding validate. */
    @Test
    void acceptsEmptyArray() {
        assertTrue(adapter.parse("340", AcademicFixtures.envelope("[]")).isEmpty());
    }

    /** Caps decoded content before parsing. */
    @Test
    void rejectsOversizedContent() {
        rejects(
                "PAYLOAD_TOO_LARGE",
                AcademicFixtures.envelope(
                        " ".repeat(AcademicScheduleAdapter.MAX_DECODED_BYTES + 1)));
    }
}
