package dev.austai.backend.schedule.controller;

import dev.austai.backend.schedule.service.ManualCourseService;
import dev.austai.backend.security.model.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

/** Routes manual course changes exclusively through the verified application identity. */
@RestController
@RequestMapping("/api/v1/academic/schedule/manual-courses")
public class ManualCourseController {
    public record Confirm(Boolean allowConflict) {}
    public record Update(@Valid @NotNull ManualCourseService.Input course, Boolean allowConflict) {}
    public record Confirmed(UUID id) {}
    public record Selection(@NotNull @jakarta.validation.constraints.Size(min=1,max=150)
            java.util.List<@NotNull UUID> ids) {}
    private final ManualCourseService service;

    /** Binds the authenticated manual course service. */
    public ManualCourseController(ManualCourseService service) { this.service = service; }

    /** Creates only a draft for the current user and current semester. */
    @PostMapping("/drafts")
    public ManualCourseService.Draft preview(@AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody ManualCourseService.Input input) {
        return service.draft(user.id(), input);
    }

    /** Confirms the exact server-side proposal; no model-supplied course fields are accepted here. */
    @PostMapping("/drafts/{id}/confirm")
    public Confirmed confirm(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id,
            @RequestBody Confirm intent) {
        return new Confirmed(service.confirm(user.id(), id, Boolean.TRUE.equals(intent.allowConflict())));
    }

    /** Returns checked dates and collisions for the authenticated user's proposed batch. */
    @PostMapping("/batch-drafts")
    public ManualCourseService.BatchDraft previewBatch(@AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody ManualCourseService.BatchInput input) {
        return service.draftBatch(user.id(), input);
    }

    /** Commits an owned batch only after explicit confirmation, returning the stable receipt. */
    @PostMapping("/batch-drafts/{id}/confirm")
    public ManualCourseService.BatchReceipt confirmBatch(@AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID id, @RequestBody Confirm input) {
        return service.confirmBatch(user.id(), id, Boolean.TRUE.equals(input.allowConflict()));
    }

    /** Discards the authenticated user's immutable course batch preview. */
    @PostMapping("/batch-drafts/{id}/cancel")
    public Confirmed cancelBatch(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id) {
        return new Confirmed(service.cancelBatch(user.id(), id));
    }

    /** Returns assistant course records for this identity, optionally including revocation history. */
    @GetMapping("/assistant")
    public java.util.List<ManualCourseService.AssistantCourse> assistant(@AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam(defaultValue = "false") boolean includeRevoked,
            @RequestParam(required=false) String courseName, @RequestParam(defaultValue="false") boolean revokedOnly,
            @RequestParam(defaultValue="false") boolean checkConflict) {
        return service.assistantCourses(user.id(), includeRevoked, courseName, revokedOnly, checkConflict);
    }

    /** Revokes a course only when its persisted origin is the assistant and it belongs to this user. */
    @PostMapping("/assistant/{id}/revoke")
    public ManualCourseService.AssistantRevocation revoke(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id) {
        return service.revokeAssistant(user.id(), id);
    }

    /** Updates an owned current-term manual course after validating input and overlap policy. */
    @PutMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void update(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id,
            @Valid @RequestBody Update input) {
        service.update(user.id(), id, input.course(), Boolean.TRUE.equals(input.allowConflict()));
    }

    /** Deletes the authenticated student's manual course only. */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id) {
        service.delete(user.id(), id);
    }
    /** Creates an owned review snapshot for the requested AI course operation.
     * @param user authenticated application principal
     * @param body operation kind and target scope
     * @return exact courses for review
     */
    @PostMapping("/assistant/operations")
    public ManualCourseService.OperationPreview previewOperation(@AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody ManualCourseService.OperationRequest body) {
        return service.previewOperation(user.id(), body);
    }

    /** Cancel an owned preview without changing its course definitions or occurrences.
     * @param user authenticated application principal
     * @param id immutable preview identifier
     * @return acknowledgement for this exact preview
     */
    @PostMapping("/assistant/operations/{id}/cancel")
    public Confirmed cancelOperation(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id) {
        return new Confirmed(service.cancelOperation(user.id(), id));
    }

    /** Confirms the reviewed snapshot under the authenticated user's identity.
     * @param user authenticated application principal
     * @param id immutable preview identifier
     * @return persisted execution receipt
     */
    @PostMapping("/assistant/operations/{id}/confirm")
    public ManualCourseService.OperationReceipt confirmOperation(@AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID id) {
        return service.confirmOperation(user.id(), id);
    }

    /** Confirm selected IDs within the original owner-bound removal snapshot. */
    @PostMapping("/assistant/operations/{id}/confirm-selection")
    public ManualCourseService.OperationReceipt confirmSelection(@AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID id, @Valid @RequestBody Selection body) {
        return service.confirmOperation(user.id(), id, body.ids());
    }
}
