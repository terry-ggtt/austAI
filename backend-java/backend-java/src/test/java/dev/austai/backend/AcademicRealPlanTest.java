package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import dev.austai.backend.academic.adapter.AcademicTrainingPlanAdapter;
import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.academic.exception.AcademicFailure;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/** Regression against the user-supplied decoded responses, never live school requests. */
class AcademicRealPlanTest {
    /**
     * @param file local decoded fixture
     * @return original JSON
     * @throws Exception fixture failure
     */
    static JsonNode fixture(String file) throws Exception {
        Path fixture = Path.of("tests/fixtures/academic", file);
        assumeTrue(Files.isRegularFile(fixture), "Original decoded fixture is intentionally local");
        return tools.jackson.databind.json.JsonMapper.builder()
                .enable(tools.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                .build()
                .readTree(Files.readString(fixture));
    }

    static ObjectNode syntheticPlan() throws Exception {
        try (var input = AcademicRealPlanTest.class.getResourceAsStream("/academic/plan-tree.synthetic.json")) {
            var plan = (ObjectNode) AcademicFixtures.JSON.readTree(input);
            plan.remove("plan_courses");
            return plan;
        }
    }

    /**
     * Verifies all groups/courses field-by-field, including string IDs and fractional/zero credits.
     *
     * @throws Exception fixture failure
     */
    @Test
    void preservesFourCategoriesAndNinetyFiveCourses() throws Exception {
        var raw = fixture("aust_my_plan_decoded.json");
        assertFalse(raw.has("plan_courses"));
        var plan = new AcademicTrainingPlanAdapter().adapt(raw);
        assertEquals(4, plan.courseTree().size());
        assertEquals(raw.get("name").asString(), plan.name());
        assertTrue(plan.courses().isEmpty());
        assertEquals(raw.get("plan_course_groups"), plan.courseGroups());
        assertEquals(raw.get("plan_type"), plan.planType());
        assertEquals(raw.get("plan_contexts"), plan.contexts());
        assertEquals(raw.get("major_course_substitutions"), plan.majorCourseSubstitutions());
        assertEquals(raw.get("std_course_substitutions"), plan.studentCourseSubstitutions());
        var credits = new ArrayList<BigDecimal>();
        assertEquals(95, compare(raw.get("plan_course_groups"), plan.courseTree(), credits));
        assertTrue(credits.stream().anyMatch(value -> value.compareTo(BigDecimal.ZERO) == 0));
        assertTrue(
                credits.stream().anyMatch(value -> value.compareTo(new BigDecimal("0.75")) == 0));
        assertFalse(
                new AcademicTrainingPlanAdapter()
                        .details(fixture("aust_course_detail_decoded.json"))
                        .isEmpty());
    }

    /**
     * @param raw source group array
     * @param groups mapped tree
     * @param credits observed course credits
     * @return course count after equality checks
     */
    private int compare(JsonNode raw, List<PlanGroup> groups, List<BigDecimal> credits) {
        assertEquals(raw.size(), groups.size());
        int count = 0;
        for (int index = 0; index < groups.size(); index++) {
            var source = raw.get(index);
            var group = groups.get(index);
            assertEquals(source.get("id"), group.id());
            assertEquals(source.get("name").asString(), group.name());
            assertEquals(source.get("course_type_name").asString(), group.courseTypeName());
            assertEquals(source.get("remark"), group.remark());
            assertEquals(
                    0,
                    new BigDecimal(source.get("credits").toString())
                            .compareTo(group.credits().value()));
            assertEquals(source.get("plan_courses").size(), group.courses().size());
            for (int courseIndex = 0; courseIndex < group.courses().size(); courseIndex++) {
                var original = source.get("plan_courses").get(courseIndex);
                var course = group.courses().get(courseIndex);
                assertTrue(course.id().isString());
                assertEquals(original.get("id"), course.id());
                assertEquals(original.get("course_code").asString(), course.courseCode());
                assertEquals(original.get("course_name").asString(), course.courseName());
                assertEquals(original.get("remark"), course.remark());
                assertEquals(
                        original.get("compulsory").booleanValue(), course.compulsory().value());
                assertEquals(
                        0,
                        new BigDecimal(original.get("period").toString())
                                .compareTo(course.period().value()));
                assertEquals(
                        0,
                        new BigDecimal(original.get("credits").toString())
                                .compareTo(course.credits().value()));
                credits.add(course.credits().value());
                count++;
            }
            count += compare(source.get("plan_course_groups"), group.groups(), credits);
        }
        return count;
    }

    /**
     * Only absent top-level courses are optional; malformed present values still fail.
     *
     * @throws Exception fixture failure
     */
    @Test
    void rejectsMalformedPresentCourseCollections() throws Exception {
        var adapter = new AcademicTrainingPlanAdapter();
        for (String invalid : List.of("{}", "\"\"", "0", "null")) {
            var raw = syntheticPlan();
            raw.set("plan_courses", AcademicFixtures.JSON.readTree(invalid));
            assertEquals(
                    "SCHOOL_READ_RESPONSE_INVALID",
                    assertThrows(AcademicFailure.class, () -> adapter.adapt(raw)).code());
        }
        var raw = syntheticPlan();
        raw.putArray("plan_courses");
        assertEquals(1, adapter.adapt(raw).courseTree().size());
        ((ObjectNode) raw.get("plan_course_groups").get(0)).put("plan_courses", "invalid");
        assertThrows(AcademicFailure.class, () -> adapter.adapt(raw));
    }
}
