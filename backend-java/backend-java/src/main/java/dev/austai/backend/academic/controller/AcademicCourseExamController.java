package dev.austai.backend.academic.controller;

import dev.austai.backend.academic.dto.AcademicMaxUnit;
import dev.austai.backend.academic.dto.AcademicSemesterLessons;
import dev.austai.backend.academic.dto.ExamSchedule;
import dev.austai.backend.academic.service.AcademicExamService;
import dev.austai.backend.academic.service.AcademicReadService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/academic")
public class AcademicCourseExamController {
    private static final String ID = "[A-Za-z0-9_-]{1,32}";
    private final AcademicReadService reads;
    private final AcademicExamService exams;

    public AcademicCourseExamController(AcademicReadService reads, AcademicExamService exams) {
        this.reads = reads;
        this.exams = exams;
    }

    @GetMapping("/exams/me")
    public ResponseEntity<ExamSchedule> exams(HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = ID) String bizTypeId,
            @RequestParam(required = false) @Pattern(regexp = ID) String semesterId,
            @RequestParam(defaultValue = "false") boolean refresh) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(exams.exams(request, bizTypeId, semesterId, refresh));
    }

    @GetMapping("/schedule/max-unit")
    public AcademicMaxUnit maxUnit(HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = ID) String bizTypeId) {
        return reads.maxUnit(request, bizTypeId);
    }

    @GetMapping("/schedule/semester-lessons")
    public AcademicSemesterLessons lessons(HttpServletRequest request,
            @RequestParam(required = false) @Pattern(regexp = ID) String bizTypeId,
            @RequestParam(required = false) @Pattern(regexp = ID) String semesterId) {
        return reads.semesterLessons(request, bizTypeId, semesterId);
    }
}
