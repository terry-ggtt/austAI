package dev.austai.backend.secondclassroom.controller;

import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import dev.austai.backend.secondclassroom.service.SecondClassroomReadService;
import dev.austai.backend.secondclassroom.service.SecondClassroomSnapshots;
import dev.austai.backend.secondclassroom.service.SecondClassroomRecommendations;
import static dev.austai.backend.secondclassroom.service.SecondClassroomSnapshots.Operation.*;

import org.springframework.web.bind.annotation.*;

import java.util.*;
import java.time.LocalDate;

@RestController
@RequestMapping("/api/v1/second-classroom")
public class SecondClassroomReadController {
    private final SecondClassroomReadService service;
    private final SecondClassroomSnapshots snapshots;
    private final SecondClassroomRecommendations recommendations;

    /**
     * @param service business read operations @param snapshots read health @param recommendations evaluated listing
     */
    public SecondClassroomReadController(SecondClassroomReadService service, SecondClassroomSnapshots snapshots,
            SecondClassroomRecommendations recommendations) {
        this.service = service;
        this.snapshots = snapshots;
        this.recommendations = recommendations;
    }

    /**
     * @param filters captured filter names
     * @return safe activity page
     */
    @GetMapping(value = "/activities", params = "!section")
    public Page<Activity> activities(@RequestParam Map<String, String> filters) {
        return snapshots.track(ACTIVITIES, () -> service.activities(filters));
    }

    /**
     * @param search source search @param category source category ID @param start earliest activity day
     * @param end latest activity day @param deadline latest signup deadline
     * @param competitionOnly explicit second-classroom competition filter @param mode disclosure mode
     * @return current user's evaluated activity query
     */
    @GetMapping("/activities/recommendations")
    public ActivityQuery recommendations(@RequestParam(defaultValue = "") String search,
            @RequestParam(required = false) Integer category, @RequestParam(required = false) LocalDate start,
            @RequestParam(required = false) LocalDate end, @RequestParam(required = false) LocalDate deadline,
            @RequestParam(defaultValue = "false") boolean competitionOnly,
            @RequestParam(defaultValue = "ELIGIBLE") ActivityMode mode, @RequestParam(defaultValue = "1") int firstPage) {
        return recommendations.query(new SecondClassroomRecommendations.Filters(search, category, start, end,
                deadline, competitionOnly, mode), firstPage);
    }

    /** Pages the school's live activity list and applies verified status and date filters for the current account. */
    @GetMapping("/activities/browse")
    public SecondClassroomRecommendations.Browse browse(@RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String search, @RequestParam(defaultValue = "") String organization,
            @RequestParam(required = false) String category, @RequestParam(required = false) LocalDate start,
            @RequestParam(required = false) LocalDate end,
            @RequestParam(required = false) Integer categoryId, @RequestParam(required = false) Integer sortType,
            @RequestParam(defaultValue = "ELIGIBLE") SecondClassroomRecommendations.BrowseStatus status) {
        return recommendations.browse(new SecondClassroomRecommendations.Filters(search, categoryId, start, end,
                null, false, ActivityMode.ALL, sortType), page, category, organization, status);
    }

    /**
     * @param id activity ID
     * @return detail
     */
    @GetMapping(value = "/activities/{id}", params = "!section")
    public Activity detail(@PathVariable long id) {
        return snapshots.track(DETAIL, () -> service.detail(id));
    }

    @GetMapping(value = "/activities/{id}", params = "section")
    public Object activitySection(@PathVariable long id, @RequestParam String section) {
        return service.activitySection(id, section);
    }

    @GetMapping(value = "/activities", params = "section=choices")
    public Object activityChoices() {
        return service.activityChoices();
    }

    /**
     * @param nature raw captured categories
     * @return organizations by ID
     */
    @GetMapping("/organizations")
    public List<Organization> organizations(
            @RequestParam(defaultValue = "1,2,3,4,7,19") String nature) {
        return service.organizations(nature);
    }

    /**
     * @param pageNum page
     * @param pageSize size
     * @param scoreStatus confirmed status
     * @return own transcript
     */
    @GetMapping("/transcript")
    public Page<TranscriptCategory> transcript(
            @RequestParam(defaultValue = "1") int pageNum,
            @RequestParam(defaultValue = "10") int pageSize,
            @RequestParam(defaultValue = "0") int scoreStatus) {
        return snapshots.track(TRANSCRIPT, () -> service.transcript(pageNum, pageSize, scoreStatus));
    }

    /** Local read health and timestamps for the current binding, without remote traffic. */
    @GetMapping("/sync-status")
    public List<SecondClassroomSnapshots.Status> syncStatus() { return snapshots.status(); }

    /**
     * @param pageNum page
     * @param pageSize size
     * @param level class or major
     * @return masked leaderboard
     */
    @GetMapping("/rankings")
    public Page<Rank> rankings(
            @RequestParam(defaultValue = "1") int pageNum,
            @RequestParam(defaultValue = "10") int pageSize,
            @RequestParam(defaultValue = "10") int level) {
        return service.rankings(pageNum, pageSize, level);
    }

    /**
     * @param level class or major
     * @return own rank
     */
    @GetMapping("/rankings/self")
    public Rank self(@RequestParam(defaultValue = "10") int level) {
        return service.self(level);
    }

    /**
     * @return school configuration and scoring units
     */
    @GetMapping("/config")
    public SchoolConfig config() {
        return service.config();
    }
}
