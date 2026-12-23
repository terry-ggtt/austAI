package dev.austai.backend.academic.controller;

import dev.austai.backend.academic.dto.AcademicSemesterResponse;
import dev.austai.backend.academic.service.AcademicContextService;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/v1/academic")
public class AcademicContextController {
    private final AcademicContextService service;

    /**
     * @param service identity-scoped context reads
     */
    public AcademicContextController(AcademicContextService service) {
        this.service = service;
    }

    public record SessionStatus(boolean connected) {}

    /** A live check independent of directory, semester and timetable availability. */
    @GetMapping("/session")
    public ResponseEntity<SessionStatus> session(HttpServletRequest request) {
        service.verifySession(request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new SessionStatus(true));
    }

    /**
     * @param request authenticated request
     * @return authorized project identifiers, no student details
     */
    @GetMapping("/projects")
    public List<String> projects(HttpServletRequest request) {
        return service.projects(request);
    }

    /**
     * @param request authenticated request
     * @param project optional project ID
     * @return observed semester identifiers only
     */
    @GetMapping("/semesters")
    public AcademicSemesterResponse semesters(
            HttpServletRequest request,
            @RequestParam(required = false, name = "bizTypeId")
                    @Pattern(regexp = "[A-Za-z0-9_-]{1,32}")
                    String project) {
        return service.semesters(request, project);
    }
}
