package dev.austai.backend.academic.service;

import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.security.model.AuthFailure;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Projects official grade records and calculates the credit-weighted academic year GPA. */
public final class GradeCenter {
    private static final Pattern TERM = Pattern.compile("(\\d{4})[-–/]\\s*(\\d{4})(?:学年)?[-–/\\s]*(?:第)?([12一二])(?:学期)?");

    private static final Pattern COMPACT_TERM = Pattern.compile("([0-9]{4})([0-9]{4})0([12])");

    public record Term(String id, String label, Integer year, Integer semester, int courseCount,
            DecimalValue credits, DecimalValue gp) {}
    public record Year(String academicYear, DecimalValue gp, List<Term> semesters) {}
    public record Overview(DecimalValue totalCredits, DecimalValue totalGp, int courseCount, Instant fetchedAt,
            String coverage, List<Year> years) {}
    public record Row(int ordinal, String code, String name, DecimalValue credits, DecimalValue gp, String score,
            DecimalValue numericScore, String courseType) {}
    public record Semester(Term summary, List<Row> courses) {}

    private GradeCenter() {}

    /**
     * Returns official totals and calculates the annual GPA from the reported course rows.
     */
    public static Overview overview(Grades grades, Instant fetchedAt) {
        var order = Comparator.comparing(Term::year, Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(Term::semester, Comparator.nullsLast(Comparator.reverseOrder()));
        var terms = grades.semesters().stream().map(item -> java.util.Map.entry(term(item), item))
                .sorted(java.util.Map.Entry.comparingByKey(order)).toList();
        var years = terms.stream().map(entry -> entry.getKey().year()).distinct().map(year -> {
            var matching = terms.stream()
                    .filter(entry -> java.util.Objects.equals(year, entry.getKey().year())).toList();
            return new Year(year == null ? null : year + "–" + (year + 1),
                    year == null ? null : weightedGpa(matching.stream().map(java.util.Map.Entry::getValue).toList()),
                    matching.stream().map(java.util.Map.Entry::getKey).toList());
        }).toList();
        return new Overview(grades.totalCredits(), grades.totalGp(),
                terms.stream().mapToInt(entry -> entry.getKey().courseCount()).sum(),
                fetchedAt, "OFFICIAL_RESPONSE", years);
    }

    private static DecimalValue weightedGpa(List<SemesterGrades> semesters) {
        BigDecimal credits = BigDecimal.ZERO;
        BigDecimal weighted = BigDecimal.ZERO;
        for (var semester : semesters) {
            if (semester.lessons().isEmpty()) {
                var summaryCredits = parsed(semester.credits());
                if (summaryCredits != null && summaryCredits.signum() > 0) return null;
            }
            for (var lesson : semester.lessons()) {
                var weight = parsed(lesson.credits());
                if (weight == null || weight.signum() < 0) return null;
                if (weight.signum() == 0) continue;
                var gp = courseGpa(lesson);
                if (gp == null) return null;
                credits = credits.add(weight);
                weighted = weighted.add(gp.multiply(weight));
            }
        }
        if (credits.signum() == 0) return null;
        var gpa = weighted.divide(credits, 2, RoundingMode.HALF_UP);
        return new DecimalValue(gpa.toPlainString(), gpa, "PARSED");
    }

    private static BigDecimal courseGpa(LessonGrade lesson) {
        var gp = parsed(lesson.gp());
        if (gp != null && gp.signum() >= 0 && gp.compareTo(BigDecimal.valueOf(5)) <= 0) return gp;
        var score = parsed(lesson.numericScore());
        if (score == null || score.signum() < 0 || score.compareTo(BigDecimal.valueOf(100)) > 0) return null;
        return score.compareTo(BigDecimal.valueOf(60)) < 0
                ? BigDecimal.ZERO : score.subtract(BigDecimal.valueOf(50)).movePointLeft(1);
    }

    private static BigDecimal parsed(DecimalValue field) {
        return field != null && "PARSED".equals(field.status()) ? field.value() : null;
    }

    /** Lists an owned semester's courses, with optional case-insensitive name filtering. */
    public static Semester semester(Grades grades, String semesterId, String keyword) {
        var item = find(grades, semesterId);
        var rows = java.util.stream.IntStream.range(0, item.lessons().size())
                .mapToObj(index -> row(index, item.lessons().get(index)))
                .filter(row -> keyword == null || row.name() != null && row.name().toLowerCase(Locale.ROOT)
                        .contains(keyword.strip().toLowerCase(Locale.ROOT))).toList();
        return new Semester(term(item), rows);
    }

    /** Returns a single owned course grade, including available official exam breakdown fields. */
    public static LessonGrade course(Grades grades, String semesterId, int ordinal) {
        var items = find(grades, semesterId).lessons();
        if (ordinal < 0 || ordinal >= items.size()) throw new AuthFailure(404, "GRADE_NOT_FOUND");
        return items.get(ordinal);
    }

    /** Selects exactly one semester from the server-fetched current-user data. */
    private static SemesterGrades find(Grades grades, String id) {
        var matches = grades.semesters().stream().filter(item -> id.equals(text(item.id()))).toList();
        if (matches.size() != 1) throw new AuthFailure(404, "GRADE_SEMESTER_NOT_FOUND");
        return matches.getFirst();
    }

    /** Uses an explicit chronological code when present and preserves opaque school labels otherwise. */
    private static Term term(SemesterGrades semester) {
        var code = text(semester.code());
        var id = text(semester.id());
        var match = TERM.matcher(code == null ? "" : code);
        if (!match.matches()) match = COMPACT_TERM.matcher(code != null ? code : id == null ? "" : id);
        Integer year = null;
        Integer number = null;
        if (match.matches() && Integer.parseInt(match.group(1)) + 1 == Integer.parseInt(match.group(2))) {
            year = Integer.parseInt(match.group(1));
            number = match.group(3).matches("[1一]") ? 1 : 2;
        }
        String label = year == null ? (code != null ? code : id)
                : "%d-%d学年第%d学期".formatted(year, year + 1, number);
        return new Term(id, label, year, number,
                semester.lessons().size(), semester.credits(), semester.gp());
    }

    /** Converts an upstream scalar identifier or label while preserving absence. */
    private static String text(JsonNode value) {
        if (value == null || value.isNull() || !(value.isTextual() || value.isIntegralNumber())) return null;
        String text = value.asText().strip();
        return text.isBlank() ? null : text;
    }

    /** Projects a grade without sending raw exam breakdown data in the list. */
    private static Row row(int index, LessonGrade grade) {
        return new Row(index, grade.courseCode(), grade.courseName(), grade.credits(), grade.gp(), grade.scoreText(),
                grade.numericScore(), null);
    }
}
