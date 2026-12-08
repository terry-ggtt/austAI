package dev.austai.backend.cpdaily;

import dev.austai.backend.cpdaily.CpdailyService.*;
import dev.austai.backend.security.model.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;

import java.time.YearMonth;
import java.util.List;
import java.util.Map;

@Validated
@RestController
@RequestMapping("/api/v1/cpdaily")
class CpdailyController {
    private final CpdailyService campus;

    CpdailyController(CpdailyService campus) {
        this.campus = campus;
    }

    @GetMapping("/session")
    SessionStatus sessionStatus(@AuthenticationPrincipal AuthenticatedUser user) {
        return campus.sessionStatus(user);
    }

    @PostMapping("/session")
    Map<String, Boolean> login(@AuthenticationPrincipal AuthenticatedUser user, @Valid @RequestBody Login input) {
        return campus.login(user, input);
    }

    @PostMapping("/session/qrcode")
    QrStart startQrLogin(@AuthenticationPrincipal AuthenticatedUser user) {
        return campus.startQrLogin(user);
    }

    @PostMapping("/session/qrcode/{qrId}")
    QrStatus pollQrLogin(@AuthenticationPrincipal AuthenticatedUser user,
                         @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{6,128}") String qrId) {
        return campus.pollQrLogin(user, qrId);
    }

    @DeleteMapping("/session")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disconnect(@AuthenticationPrincipal AuthenticatedUser user) {
        campus.disconnect(user);
    }

    @GetMapping("/leaves")
    LeavePage leaves(@AuthenticationPrincipal AuthenticatedUser user, @RequestParam(defaultValue = "1") @Min(1) @Max(500) int page) {
        return campus.leaves(user, page);
    }

    @GetMapping("/leaves/unreported")
    UnreportedLeaves unreported(@AuthenticationPrincipal AuthenticatedUser user) {
        return campus.unreported(user);
    }

    @GetMapping("/leaves/{id}")
    LeaveDetail detail(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String id) {
        return campus.detail(user, id);
    }

    @PostMapping("/leaves/{id}/withdraw")
    Map<String, String> withdraw(@AuthenticationPrincipal AuthenticatedUser user,
                                 @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String id,
                                 @Valid @RequestBody WithdrawInput input) {
        return campus.withdraw(user, id, input);
    }

    @PostMapping("/leaves/{id}/report")
    Map<String, String> report(@AuthenticationPrincipal AuthenticatedUser user,
                               @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String id,
                               @Valid @RequestBody ReportInput input) {
        return campus.report(user, id, input);
    }

    @GetMapping("/leave-types")
    List<LeaveType> types(@AuthenticationPrincipal AuthenticatedUser user) {
        return campus.types(user);
    }

    @GetMapping("/leave-form-rules")
    LeaveFormRules formRules(@AuthenticationPrincipal AuthenticatedUser user, @RequestParam int type) {
        return campus.formRules(user, type);
    }

    @PostMapping("/approve-flow")
    ApproveFlowResult approveFlow(@AuthenticationPrincipal AuthenticatedUser user, @Valid @RequestBody ApproveFlowQuery input) {
        return campus.approveFlow(user, input);
    }

    @GetMapping("/cc-candidates")
    List<CcPerson> ccCandidates(@AuthenticationPrincipal AuthenticatedUser user,
                                @RequestParam(defaultValue = "teacher") @Pattern(regexp = "teacher|student") String role,
                                @RequestParam(defaultValue = "") @Size(max = 40) String keyword) {
        return campus.ccCandidates(user, role, keyword);
    }

    @PostMapping("/attachments")
    Map<String, String> uploadAttachment(@AuthenticationPrincipal AuthenticatedUser user, @Valid @RequestBody UploadInput input) {
        return campus.uploadAttachment(user, input);
    }

    @PostMapping("/leave-preview")
    Preview preview(@AuthenticationPrincipal AuthenticatedUser user, @Valid @RequestBody LeaveInput input) {
        return campus.preview(user, input);
    }

    @PostMapping("/leave-confirm")
    LeaveReceipt confirm(@AuthenticationPrincipal AuthenticatedUser user, @Valid @RequestBody Confirm input) {
        return campus.confirm(user, input);
    }

    @GetMapping("/checkins")
    List<CheckinDay> today(@AuthenticationPrincipal AuthenticatedUser user) {
        return campus.today(user);
    }

    @GetMapping("/checkins/{source}/history")
    List<Task> history(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable String source, @RequestParam YearMonth month) {
        return campus.history(user, source, month);
    }

    @GetMapping("/checkins/{source}/summary")
    CheckinMonthSummary checkinSummary(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable String source, @RequestParam YearMonth month) {
        return campus.checkinSummary(user, source, month);
    }

    @GetMapping("/checkins/{source}/{id}/{instance}")
    CheckinDetail task(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable String source,
                       @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String id,
                       @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String instance) {
        return campus.task(user, source, id, instance);
    }

    @PostMapping("/checkins/{source}/{id}/{instance}/submit")
    Map<String, String> submitCheckin(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable String source,
                                      @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String id,
                                      @PathVariable @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String instance,
                                      @Valid @RequestBody CheckinSubmitInput input) {
        return campus.submitCheckin(user, source, id, instance, input);
    }
}
