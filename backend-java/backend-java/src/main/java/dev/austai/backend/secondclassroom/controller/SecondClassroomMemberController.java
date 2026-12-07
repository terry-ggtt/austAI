package dev.austai.backend.secondclassroom.controller;

import dev.austai.backend.secondclassroom.service.*;

import org.springframework.web.bind.annotation.*;

/** Fixed routes only; identity always comes from the existing application security context. */
@RestController
@RequestMapping("/api/v1/second-classroom")
public class SecondClassroomMemberController {
    private final SecondClassroomMemberService reads;
    private final SecondClassroomActivityService activities;
    private final SecondClassroomSnapshots snapshots;

    /**
     * @param reads member queries @param activities confirmed mutations
     */
    public SecondClassroomMemberController(
            SecondClassroomMemberService reads, SecondClassroomActivityService activities, SecondClassroomSnapshots snapshots) {
        this.reads = reads;
        this.activities = activities;
        this.snapshots = snapshots;
    }

    /**
     * @param pageNum page @param pageSize size @param category centralized category @return own
     *     activity page
     */
    @GetMapping("/my-activities")
    public Object mine(
            @RequestParam(defaultValue = "1") int pageNum,
            @RequestParam(defaultValue = "10") int pageSize,
            @RequestParam(defaultValue = "all") String category) {
        return snapshots.track(SecondClassroomSnapshots.Operation.ENROLLMENTS, () -> reads.mine(pageNum, pageSize, category));
    }

    /**
     * @return verified category mappings for UI
     */
    @GetMapping("/activity-categories")
    public Object categories() {
        return SecondClassroomMemberService.CATEGORIES;
    }

    /**
     * @param id activity @return own participant status
     */
    @GetMapping("/activities/{id}/participant")
    public Object participant(@PathVariable long id) {
        return snapshots.track(SecondClassroomSnapshots.Operation.PARTICIPANT, () -> reads.participant(id));
    }

    /**
     * @param id activity @return enrollment conditions
     */
    @GetMapping("/activities/{id}/preflight")
    public Object preflight(@PathVariable long id) {
        return activities.preflight(id);
    }

    /**
     * @param id activity @param command confirmed action @return submission and refreshed state
     */
    @PostMapping("/activities/{id}/enroll")
    public Object enroll(
            @PathVariable long id, @RequestBody SecondClassroomActivityService.Command command) {
        return activities.submit(id, command, false);
    }

    /**
     * @param id activity @param command confirmed reason @return cancellation application, not
     *     audit completion
     */
    @PostMapping("/activities/{id}/cancel")
    public Object cancel(
            @PathVariable long id, @RequestBody SecondClassroomActivityService.Command command) {
        return activities.submit(id, command, true);
    }

    /**
     * @return credit and dynamic rules
     */
    @GetMapping("/integrity")
    public Object integrity() {
        return reads.integrity();
    }

    /**
     * @param pageNum page @param pageSize size @param searchName search @return appeals
     */
    @GetMapping("/appeals")
    public Object appeals(
            @RequestParam(defaultValue = "1") int pageNum,
            @RequestParam(defaultValue = "10") int pageSize,
            @RequestParam(defaultValue = "") String searchName) {
        return reads.appeals(pageNum, pageSize, searchName);
    }

    /**
     * @param pageNum page @param pageSize size @return notices
     */
    @GetMapping("/notices")
    public Object notices(
            @RequestParam(defaultValue = "1") int pageNum,
            @RequestParam(defaultValue = "10") int pageSize) {
        return reads.notices(pageNum, pageSize);
    }

    /**
     * @return unread count
     */
    @GetMapping("/notices/unread")
    public Object unread() {
        return reads.unread();
    }

    /**
     * @return raw module switches
     */
    @GetMapping("/modules")
    public Object modules() {
        return reads.modules();
    }

    /**
     * @return captured templates, no inferred forms
     */
    @GetMapping("/flow-templates")
    public Object templates() {
        return reads.templates();
    }
}
