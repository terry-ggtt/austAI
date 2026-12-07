package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.academic.exception.AcademicFailure;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;

@Component
public class AcademicTrainingPlanAdapter {
    /**
     * @param data observed plan object
     * @return courses plus intact opaque recursive group tree
     */
    public TrainingPlan adapt(JsonNode data) {
        AcademicValueReader.object(data);
        var groups = AcademicValueReader.array(data.get("plan_course_groups"));
        var courses = new ArrayList<PlanCourse>();
        // The supplied real plan omits this field when all courses belong to groups.
        // Absence is optional; a present null/object/string is still a contract error.
        Iterable<JsonNode> rootCourses =
                data.has("plan_courses")
                        ? AcademicValueReader.array(data.get("plan_courses"))
                        : List.of();
        for (var raw : rootCourses) {
            AcademicValueReader.object(raw);
            courses.add(
                    new PlanCourse(
                            AcademicValueReader.copy(raw.get("id")),
                            AcademicValueReader.text(raw.get("course_code")),
                            AcademicValueReader.text(raw.get("course_name")),
                            AcademicValueReader.decimal(raw.get("credits")),
                            AcademicValueReader.decimal(raw.get("period")),
                            AcademicValueReader.bool(raw.get("compulsory")),
                            AcademicValueReader.copy(raw.get("remark"))));
        }
        return new TrainingPlan(
                AcademicValueReader.text(data.get("name")),
                AcademicValueReader.copy(data.get("plan_type")),
                groups.deepCopy(),
                List.copyOf(courses),
                AcademicValueReader.copy(data.get("plan_contexts")),
                AcademicValueReader.copy(data.get("major_course_substitutions")),
                AcademicValueReader.copy(data.get("std_course_substitutions")),
                groups(groups, 0, new int[] {0}));
    }

    /**
     * @param rows recursive school groups
     * @param depth current depth
     * @param budget shared node counter
     * @return normalized groups without aggregating credits
     */
    private List<PlanGroup> groups(JsonNode rows, int depth, int[] budget) {
        var result = new ArrayList<PlanGroup>();
        for (var row : optionalArray(rows)) {
            bounded(depth, budget);
            AcademicValueReader.object(row);
            var courses = new ArrayList<PlanCourse>();
            for (var course : optionalArray(row.get("plan_courses"))) {
                bounded(depth, budget);
                AcademicValueReader.object(course);
                courses.add(
                        new PlanCourse(
                                AcademicValueReader.copy(course.get("id")),
                                AcademicValueReader.text(course.get("course_code")),
                                AcademicValueReader.text(course.get("course_name")),
                                AcademicValueReader.decimal(course.get("credits")),
                                AcademicValueReader.decimal(course.get("period")),
                                AcademicValueReader.bool(course.get("compulsory")),
                                AcademicValueReader.copy(course.get("remark"))));
            }
            result.add(
                    new PlanGroup(
                            AcademicValueReader.copy(row.get("id")),
                            AcademicValueReader.text(row.get("name")),
                            AcademicValueReader.text(row.get("course_type_name")),
                            AcademicValueReader.decimal(row.get("credits")),
                            AcademicValueReader.copy(row.get("remark")),
                            groups(row.get("plan_course_groups"), depth + 1, budget),
                            List.copyOf(courses)));
        }
        return List.copyOf(result);
    }

    /**
     * @param rows optional leaf collection
     * @return empty for absent leaves; rejects wrong types
     */
    private Iterable<JsonNode> optionalArray(JsonNode rows) {
        return rows == null || rows.isNull() ? List.of() : AcademicValueReader.array(rows);
    }

    /**
     * @param depth nesting depth
     * @param budget shared count
     * @throws AcademicFailure on excessive nesting/size
     */
    private void bounded(int depth, int[] budget) {
        if (depth > 32 || ++budget[0] > 10000) {
            throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        }
    }

    /**
     * @param data decoded detail array
     * @return typed recursive nodes retaining opaque content
     */
    public List<CourseDetailNode> details(JsonNode data) {
        return details(AcademicValueReader.array(data), 0, new int[] {0});
    }

    /**
     * @param data detail nodes
     * @param depth nesting depth
     * @param budget shared count
     * @return immutable detail nodes
     */
    private List<CourseDetailNode> details(JsonNode data, int depth, int[] budget) {
        var result = new ArrayList<CourseDetailNode>();
        for (var row : AcademicValueReader.array(data)) {
            bounded(depth, budget);
            AcademicValueReader.object(row);
            String type = AcademicValueReader.text(row.get("type"));
            JsonNode content = row.get("content");
            var children =
                    "list".equals(type) && content != null && content.isArray()
                            ? details(content, depth + 1, budget)
                            : List.<CourseDetailNode>of();
            result.add(
                    new CourseDetailNode(
                            AcademicValueReader.text(row.get("title")),
                            type,
                            row.has("content"),
                            AcademicValueReader.copy(content),
                            children));
        }
        return List.copyOf(result);
    }
}
