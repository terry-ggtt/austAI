package dev.austai.backend.academic.dto;

import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.List;

/**
 * Minimal app responses. Opaque JSON fields preserve structure without asserting an unknown schema.
 */
public final class AcademicReadModels {
    private AcademicReadModels() {}

    public record DecimalValue(String rawText, BigDecimal value, String status) {}

    public record BooleanValue(String rawText, Boolean value, String status) {}

    public record Building(String id, String code, String name, String campusId) {}

    public record Campus(
            String id,
            String code,
            String name,
            boolean buildingsAvailable,
            List<Building> buildings) {}

    public record PlanCourse(
            JsonNode id,
            String courseCode,
            String courseName,
            DecimalValue credits,
            DecimalValue period,
            BooleanValue compulsory,
            JsonNode remark) {}

    public record TrainingPlan(
            String name,
            JsonNode planType,
            JsonNode courseGroups,
            List<PlanCourse> courses,
            JsonNode contexts,
            JsonNode majorCourseSubstitutions,
            JsonNode studentCourseSubstitutions,
            List<PlanGroup> courseTree) {
        /**
         * @return diagnostic without personal plan content
         */
        @Override
        public String toString() {
            return "TrainingPlan[REDACTED]";
        }
    }

    public record PlanGroup(
            JsonNode id,
            String name,
            String courseTypeName,
            DecimalValue credits,
            JsonNode remark,
            List<PlanGroup> groups,
            List<PlanCourse> courses) {}

    /** Unknown type/content remains intact; children is populated only for list arrays. */
    public record CourseDetailNode(
            String title,
            String type,
            boolean contentPresent,
            JsonNode content,
            List<CourseDetailNode> children) {}

    public record LessonGrade(
            String courseCode,
            String courseName,
            DecimalValue credits,
            DecimalValue gp,
            String scoreText,
            DecimalValue numericScore,
            BooleanValue passed,
            JsonNode examGrades) {
        /**
         * @return diagnostic without personal grades
         */
        @Override
        public String toString() {
            return "LessonGrade[REDACTED]";
        }
    }

    public record SemesterGrades(
            JsonNode id,
            JsonNode code,
            List<LessonGrade> lessons,
            DecimalValue credits,
            DecimalValue gp) {
        /**
         * @return diagnostic without grades
         */
        @Override
        public String toString() {
            return "SemesterGrades[REDACTED]";
        }
    }

    public record Grades(
            List<SemesterGrades> semesters, DecimalValue totalCredits, DecimalValue totalGp) {
        /**
         * @return diagnostic without grades
         */
        @Override
        public String toString() {
            return "Grades[REDACTED]";
        }
    }
}
