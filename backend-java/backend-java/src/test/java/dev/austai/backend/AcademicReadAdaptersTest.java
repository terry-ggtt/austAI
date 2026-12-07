package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;

import dev.austai.backend.academic.adapter.*;
import dev.austai.backend.academic.client.*;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.service.GradeCenter;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.net.URI;
import java.time.Instant;

class AcademicReadAdaptersTest {
    /**
     * @param name fixture section @return synthetic tree @throws Exception fixture IO failure
     */
    static JsonNode fixture(String name) throws Exception {
        try (var input =
                AcademicReadAdaptersTest.class.getResourceAsStream(
                        "/academic/read-contracts.synthetic.json")) {
            return AcademicFixtures.JSON.readTree(input).get(name);
        }
    }

    /**
     * Verifies two campuses, 18 buildings and distinct IDs/codes.
     *
     * @throws Exception fixture failure
     */
    @Test
    void campuses() throws Exception {
        var data = fixture("campuses");
        var adapter = new AcademicBuildingAdapter();
        var result = adapter.adapt(data);
        assertEquals(2, result.size());
        assertEquals(18, result.stream().mapToInt(item -> item.buildings().size()).sum());
        assertNotEquals(result.getFirst().id(), result.getFirst().code());
        assertNotEquals(
                result.getFirst().buildings().getFirst().id(),
                result.getFirst().buildings().getFirst().code());
        ((ObjectNode) data.get(0)).remove("buildings");
        assertFalse(adapter.adapt(data).getFirst().buildingsAvailable());
        assertTrue(adapter.adapt(data).getFirst().buildings().isEmpty());
    }

    /**
     * Preserves the exact group tree, optional types, decimals and empty courses.
     *
     * @throws Exception fixture failure
     */
    @Test
    void plans() throws Exception {
        var data = fixture("plan");
        var adapter = new AcademicTrainingPlanAdapter();
        var result = adapter.adapt(data);
        assertEquals(data.get("plan_course_groups"), result.courseGroups());
        assertEquals(new BigDecimal("2.50"), result.courses().getFirst().credits().value());
        assertEquals(new BigDecimal("32"), result.courses().getFirst().period().value());
        assertTrue(result.courses().getFirst().compulsory().value());
        assertFalse(result.courses().get(1).compulsory().value());
        assertEquals("UNPARSEABLE", result.courses().get(1).credits().status());
        ((ObjectNode) data).putArray("plan_courses");
        assertTrue(adapter.adapt(data).courses().isEmpty());
    }

    /** Known W10= is a valid empty calendar; no holiday DTO schema is invented. */
    @Test
    void holidays() {
        var http = new AcademicHttpClient(URI.create("http://127.0.0.1:1/"), "unused", false);
        var envelope =
                AcademicFixtures.JSON
                        .createObjectNode()
                        .put("err_code", "00000")
                        .put("business_data", "W10=");
        assertTrue(new AcademicCalendarAdapter().adapt(http.data(envelope)).isEmpty());
        envelope.put("err_code", "DENIED");
        assertEquals(
                "SCHOOL_BUSINESS_REJECTED",
                assertThrows(AcademicFailure.class, () -> http.data(envelope)).code());
    }

    /**
     * Keeps string booleans, BigDecimal values, nonnumeric scores and all exam components.
     *
     * @throws Exception fixture failure
     */
    @Test
    void grades() throws Exception {
        var data = fixture("grades");
        var adapter = new AcademicGradeAdapter();
        var result = adapter.adapt(data);
        var course = result.semesters().getFirst().lessons().getFirst();
        assertEquals(new BigDecimal("2.50"), course.credits().value());
        assertEquals(new BigDecimal("3.00"), course.gp().value());
        assertEquals("优秀", course.scoreText());
        assertEquals("UNPARSEABLE", course.numericScore().status());
        assertTrue(course.passed().value());
        assertEquals(2, course.examGrades().size());
        assertFalse(result.toString().contains("SENSITIVE"));
        var raw = (ObjectNode) data.get("semester_lessons").get(0).get("lessons").get(0);
        raw.put("passed", "false").put("score_text", "82.50").put("course_credit", "not-number");
        var updated = adapter.adapt(data).semesters().getFirst().lessons().getFirst();
        assertFalse(updated.passed().value());
        assertEquals(new BigDecimal("82.50"), updated.numericScore().value());
        assertEquals("not-number", updated.credits().rawText());
        assertNull(updated.credits().value());
    }

    @Test
    void academicYearUsesCourseCreditsAcrossSemesters() throws Exception {
        var raw = (ObjectNode) fixture("grades");
        var first = (ObjectNode) raw.get("semester_lessons").get(0);
        first.put("code", "2025202601");
        var firstCourse = (ObjectNode) first.get("lessons").get(0);
        firstCourse.put("course_credit", "1").put("score_text", "90").remove("course_gp");
        var second = first.deepCopy().put("code", "2025202602").put("id", "second");
        var secondCourse = (ObjectNode) second.get("lessons").get(0);
        secondCourse.put("course_credit", "2").put("course_gp", "3.0").put("score_text", "良");
        ((tools.jackson.databind.node.ArrayNode) raw.get("semester_lessons")).add(second);
        var adapter = new AcademicGradeAdapter();

        assertEquals(new BigDecimal("3.33"), GradeCenter.overview(adapter.adapt(raw), Instant.EPOCH)
                .years().getFirst().gp().value());
        firstCourse.put("score_text", "95");
        assertEquals(new BigDecimal("3.50"), GradeCenter.overview(adapter.adapt(raw), Instant.EPOCH)
                .years().getFirst().gp().value());
        firstCourse.put("score_text", "59");
        assertEquals(new BigDecimal("2.00"), GradeCenter.overview(adapter.adapt(raw), Instant.EPOCH)
                .years().getFirst().gp().value());
        firstCourse.put("score_text", "待录入");
        assertNull(GradeCenter.overview(adapter.adapt(raw), Instant.EPOCH).years().getFirst().gp());
    }

    /**
     * Required structural arrays fail with safe codes rather than accepting missing data.
     *
     * @throws Exception fixture failure
     */
    @Test
    void missingFields() throws Exception {
        var empty = AcademicFixtures.JSON.createObjectNode();
        assertThrows(AcademicFailure.class, () -> new AcademicTrainingPlanAdapter().adapt(empty));
        assertThrows(AcademicFailure.class, () -> new AcademicGradeAdapter().adapt(empty));
        assertThrows(AcademicFailure.class, () -> new AcademicCalendarAdapter().adapt(empty));
    }
}
