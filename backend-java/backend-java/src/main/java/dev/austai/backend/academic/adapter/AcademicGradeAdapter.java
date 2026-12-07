package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.dto.AcademicReadModels.*;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.util.*;

@Component
public class AcademicGradeAdapter {
    /**
     * @param data current user's grade object
     * @return exact decimals, source texts and intact exam components
     */
    public Grades adapt(JsonNode data) {
        AcademicValueReader.object(data);
        var semesters = new ArrayList<SemesterGrades>();
        for (var semester : AcademicValueReader.array(data.get("semester_lessons"))) {
            AcademicValueReader.object(semester);
            var lessons = new ArrayList<LessonGrade>();
            for (var raw : AcademicValueReader.array(semester.get("lessons"))) {
                AcademicValueReader.object(raw);
                var exams = AcademicValueReader.array(raw.get("exam_grades"));
                lessons.add(
                        new LessonGrade(
                                AcademicValueReader.text(raw.get("course_code")),
                                AcademicValueReader.text(raw.get("course_name")),
                                AcademicValueReader.decimal(raw.get("course_credit")),
                                AcademicValueReader.decimal(raw.get("course_gp")),
                                AcademicValueReader.text(raw.get("score_text")),
                                AcademicValueReader.decimal(raw.get("score_text")),
                                AcademicValueReader.bool(raw.get("passed")),
                                exams.deepCopy()));
            }
            semesters.add(
                    new SemesterGrades(
                            AcademicValueReader.copy(semester.get("id")),
                            AcademicValueReader.copy(semester.get("code")),
                            List.copyOf(lessons),
                            AcademicValueReader.decimal(semester.get("semester_credits")),
                            AcademicValueReader.decimal(semester.get("semester_gp"))));
        }
        return new Grades(
                List.copyOf(semesters),
                AcademicValueReader.decimal(data.get("total_credits")),
                AcademicValueReader.decimal(data.get("total_gp")));
    }
}
