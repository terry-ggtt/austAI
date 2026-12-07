package dev.austai.backend.notice;

import jakarta.validation.Valid;
import dev.austai.backend.college.CollegeRepository;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import java.time.LocalDate;
import java.util.List;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;

import org.springframework.web.bind.annotation.*;

/** Public read API and separately authenticated service-only import. */
@RestController
public class NoticeController {
    private final NoticeService service;
    private final CollegeRepository colleges;

    /**
     * @param service transactional notice operations
     * @param colleges public teaching unit lookup
     */
    public NoticeController(NoticeService service, CollegeRepository colleges) {
        this.service = service;
        this.colleges = colleges;
    }

    /**
     * @param batch validated bounded records @return committed import statistics
     */
    @PostMapping("/internal/v1/notices/import")
    public NoticeDtos.Result ingest(@Valid @RequestBody NoticeDtos.Batch batch) {
        return service.ingest(batch);
    }

    /**
     * @param page zero based @param size at most100 @param category optional @param q literal
     *     keyword @return public list
     */
    @GetMapping("/api/notices")
    public NoticeDtos.Page list(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String q) {
        return service.list(page, size, category, q);
    }

    /**
     * @param page zero-based page
     * @param size number of records, at most 100
     * @param collegeId optional college filter
     * @param keyword optional literal substring in the title or stored body
     * @param category optional exact category
     * @param sourceCode optional official source key
     * @param includeBody also match the stored notice body
     * @param startDate inclusive earliest publication date
     * @param endDate inclusive latest publication date
     * @return matching notices and total
     */
    @GetMapping("/api/v1/notices")
    public NoticeDtos.Page search(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) Long collegeId,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String sourceCode,
            @RequestParam(defaultValue = "true") boolean includeBody,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate) {
        return service.search(page, size, category, keyword, collegeId, startDate, endDate, sourceCode, includeBody);
    }

    /**
     * @param collegeId optional college filter
     * @return coverage of configured sources independently of notice matches
     */
    @GetMapping("/api/v1/notices/sources")
    public List<NoticeDtos.SourceFreshness> sources(@RequestParam(required = false) Long collegeId) {
        return service.sources(collegeId);
    }

    /**
     * @param collegeId optional teaching unit filter
     * @return configured coverage or 404 for an unknown teaching unit
     */
    @GetMapping("/api/v1/notices/coverage")
    public ResponseEntity<?> coverage(@RequestParam(required = false) Long collegeId) {
        var sources = service.sources(collegeId);
        var college = collegeId == null ? null : colleges.findById(collegeId).orElse(null);
        if (collegeId != null && college == null) {
            return ResponseEntity.status(404).body(
                    Map.of("code", "COLLEGE_NOT_FOUND", "message", "College not found"));
        }
        var state = sources.isEmpty() ? NoticeDtos.ConfigurationStatus.NO_SOURCE
                : NoticeDtos.ConfigurationStatus.CONFIGURED;
        return ResponseEntity.ok(new NoticeDtos.Coverage(college, state, sources));
    }

    /** @return authenticated configuration registry including per-source selectors and budgets */
    @GetMapping("/internal/v1/notices/sources")
    public List<NoticeDtos.CollectorSource> collectorSources() {
        return service.collectorSources();
    }

    /** @param result authenticated outcome after the worker finishes or fails */
    @PostMapping("/internal/v1/notices/run-result")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void runResult(@Valid @RequestBody NoticeDtos.RunResult result) {
        service.recordRun(result);
    }

    /**
     * @param completion report from the configured collector after database commits
     */
    @PostMapping("/internal/v1/notices/scan-completion")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void completeScan(@Valid @RequestBody NoticeDtos.ScanCompletion completion) {
        service.recordScan(completion);
    }

    /**
     * @param id local database ID @return public detail and links
     */
    @GetMapping({"/api/notices/{id}", "/api/v1/notices/{id}"})
    public NoticeDtos.Detail detail(@PathVariable long id) {
        return service.detail(id);
    }

    /**
     * @param error missing notice @return existing code/message error convention
     */
    @ExceptionHandler(org.springframework.web.server.ResponseStatusException.class)
    public org.springframework.http.ResponseEntity<java.util.Map<String, String>> missing(
            org.springframework.web.server.ResponseStatusException error) {
        return org.springframework.http.ResponseEntity.status(error.getStatusCode())
                .body(java.util.Map.of("code", "NOTICE_NOT_FOUND", "message", "Notice not found"));
    }
}
