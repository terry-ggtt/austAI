package dev.austai.backend.cpdaily;

import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.model.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import javax.imageio.ImageIO;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.stream.StreamSupport;

@Service
public class CpdailyService {
    private static final String SIGN = "/wec-counselor-sign-apps";
    private static final String ATTENDANCE = "/wec-counselor-attendance-apps";
    private static final String DORM = "/wec-counselor-dorm-apps";
    private static final DateTimeFormatter SCHOOL_TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss");
    private static final Duration SESSION_CACHE_TTL = Duration.ofHours(2);
    private static final Duration CHECK_TTL = Duration.ofMinutes(2);
    private static final Duration WRITE_GUARD_TTL = Duration.ofHours(2);
    private static final Duration PREVIEW_TTL = Duration.ofMinutes(5);
    private static final Duration QR_TTL = Duration.ofMinutes(2);
    private final CpdailyClient upstream;
    private final Clock clock;
    private final CpdailySessionStore store;
    private final Map<UUID, Binding> bindings = new ConcurrentHashMap<>();
    private final Map<UUID, PendingQr> pendingQrs = new ConcurrentHashMap<>();
    private final Map<String, Object> passwordAttempts = new ConcurrentHashMap<>();
    private final Map<String, Instant> nextLogin = new ConcurrentHashMap<>();
    private final Map<String, Instant> uncertainWrites = new ConcurrentHashMap<>();
    private final Map<String, PendingReceipt> pendingReceipts = new ConcurrentHashMap<>();

    public record IntegrationState(String status, Instant verifiedAt) {}
    record SessionStatus(boolean connected, Instant verifiedAt, Instant expiresAt) {}
    private static final class Verification {
        volatile UUID generation;
        volatile Instant checkedAt;
        String snapshot;
    }
    record Binding(CpdailyClient.Session session, Instant verifiedAt, Instant cachedUntil, Verification verification,
                   Map<UUID, Draft> drafts, Set<String> leaveAttachments) {}
    private static final class PendingQr {
        final String owner;
        volatile CpdailyClient.QrChallenge challenge;
        final Instant expires;
        final Thread worker;
        volatile String status = "WAITING";
        volatile AuthFailure failure;
        volatile CpdailyClient.Session verified;

        PendingQr(String owner, Instant expires, java.util.function.Consumer<PendingQr> watch) {
            this.owner = owner;
            this.expires = expires;
            worker = Thread.ofVirtual().unstarted(() -> watch.accept(this));
        }
    }
    record Draft(Instant expires, Map<String, Object> payload, Map<String, Candidate> candidates, List<Map<String, Object>> ccHistory) {}
    record Login(@NotBlank @Size(max = 117) String password, Boolean verifyPassword) {
        Login(String password) {
            this(password, false);
        }

        @Override
        public String toString() {
            return "Login[password=redacted]";
        }
    }
    record QrStart(String qrId, String imageBase64, Instant expiresAt) {}
    record QrStatus(String status, boolean connected) {}
    record CcPersonInput(@NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{1,64}") String id,
                         @Size(max = 64) String userId,
                         @NotBlank @Size(max = 80) String name,
                         @Size(max = 120) String label,
                         @Min(0) @Max(1) int personType) {}
    record CcPerson(String id, String userId, String name, String label, int personType, String source) {}
    record LeaveInput(@Min(1) int type, @NotNull LocalDateTime start, @NotNull LocalDateTime end,
                      @NotBlank @Size(max = 300) String reason, boolean out, @Size(max = 300) String destination,
                      @Size(max = 30) String phone, @Size(max = 20) List<@Valid CcPersonInput> cc,
                      @Size(max = 4) List<@Size(max = 2048) String> attachments, @Pattern(regexp = "[01]") String attendance,
                      @Valid LeavePosition position) {
        LeaveInput(int type, LocalDateTime start, LocalDateTime end, String reason, boolean out, String destination,
                   String phone, List<CcPersonInput> cc, List<String> attachments, String attendance) {
            this(type, start, end, reason, out, destination, phone, cc, attachments, attendance, null);
        }
        LeaveInput(int type, LocalDateTime start, LocalDateTime end, String reason, boolean out, String destination,
                   String phone, List<CcPersonInput> cc, List<String> attachments) {
            this(type, start, end, reason, out, destination, phone, cc, attachments, null);
        }
        LeaveInput(int type, LocalDateTime start, LocalDateTime end, String reason, boolean out, String destination, String phone) {
            this(type, start, end, reason, out, destination, phone, List.of(), List.of(), null);
        }
    }
    record LeavePosition(@NotBlank @Size(max = 24) String longitude, @NotBlank @Size(max = 24) String latitude,
                         @NotBlank @Pattern(regexp = "WGS84") String coordSystem,
                         @NotNull @DecimalMin(value = "0", inclusive = false) @DecimalMax("50") Double accuracyMeters,
                         @NotNull Instant capturedAt) {}
    record ApproveFlowQuery(@Min(1) int type, @NotNull LocalDateTime start, @NotNull LocalDateTime end) {}
    record ApproveFlowResult(List<Approver> approvers, List<String> steps, String defaultApproverId) {}
    record Approver(String id, String name, String role, boolean counselor) {
        Approver(String id, String name, String role) {
            this(id, name, role, role != null && role.contains("辅导员"));
        }
    }
    record Candidate(String userId, Approver approver) {}
    record Preview(UUID id, String disclaimer, List<Approver> approvers, String defaultApproverId, List<String> steps) {
        Preview(UUID id, String disclaimer, List<Approver> approvers) {
            this(id, disclaimer, approvers, defaultApprover(approvers), List.of());
        }
    }
    record Confirm(@NotNull UUID id, @NotBlank @Size(max = 64) String approverId, @AssertTrue boolean confirmed,
                   boolean disclaimerAccepted) {
        Confirm(UUID id, String approverId, boolean confirmed) {
            this(id, approverId, confirmed, false);
        }
    }
    record LeaveReceipt(String id, String verification, LeaveDetail detail) {}
    private record PendingReceipt(String id, Instant expires) {}
    record ApprovalStep(String node, String approver, String opinion, String time, String status) {}
    record LeaveFormRules(int maxAttachments, boolean attachmentRequired, boolean chooseAttendance, String officialReason, boolean locationRequired) {}
    record WithdrawInput(@AssertTrue boolean confirmed) {}
    record UploadInput(@NotBlank @Size(max = 4_200_000) String base64,
                       @Pattern(regexp = "image/(png|jpeg|jpg)") String mimeType,
                       @Pattern(regexp = "leave|sign|attendance|dorm") String target) {}
    record CampusPlace(String id, String address, String longitude, String latitude, int radius) {}
    record UnreportedLeave(LeaveRow leave, boolean out, boolean autoReport, List<String> reportPlaces,
                           String suggestedLocation, String suggestedLongitude, String suggestedLatitude) {}
    record UnreportedLeaves(List<UnreportedLeave> items, List<CampusPlace> presetPlaces, String ipHint, boolean partial) {}
    record ReportInput(@NotBlank @Size(max = 240) String location,
                       @NotBlank @Pattern(regexp = "-?[0-9]{1,3}(\\.[0-9]{1,16})?") String longitude,
                       @NotBlank @Pattern(regexp = "-?[0-9]{1,2}(\\.[0-9]{1,16})?") String latitude,
                       @NotBlank @Pattern(regexp = "WGS84") String coordSystem,
                       @NotNull @DecimalMin(value = "0", inclusive = false) @DecimalMax("50") Double accuracyMeters,
                       @NotNull Instant capturedAt,
                       @Size(max = 300) String explain,
                       @AssertTrue boolean confirmed) {}
    record LeaveType(int code, String name, boolean mustOut, int reasonMin, int maxAttachments) {
        LeaveType(int code, String name, boolean mustOut, int reasonMin) {
            this(code, name, mustOut, reasonMin, 4);
        }
    }
    record LeaveRow(String id, String type, String status, String start, String end, String reason,
                    String submittedAt, String actualPeriod, String actStatus) {}
    record LeavePage(List<LeaveRow> rows, boolean more) {}
    record LeaveDetail(LeaveRow leave, String reportStatus, String reportHint, boolean autoReport, List<String> reportPlaces,
                       List<String> approvalSteps, boolean out, String destination, String phone,
                       List<String> ccNames, boolean canWithdraw, String duration,
                       List<ApprovalStep> approvalTimeline, String applyLocation, String disclaimer, String dormitory,
                       String reportRule, String shareUrl, String reportScope, boolean canReport) {}
    record Task(String group, String id, String instanceId, String name, String start, String end, String status) {}
    record CheckinDay(String channel, List<Task> tasks, boolean available) {}
    record CheckinStats(int totalCount, int signedCount, int unsignedCount, int leaveCount) {}
    record CheckinMonthSummary(String month, List<String> availableMonths, CheckinStats stats, List<Task> tasks) {}
    record CheckinDetail(String name, String description, boolean photo, boolean extra, String status,
                         List<String> places, List<String> photoRequirements, String sender, String start, String end,
                         List<CampusPlace> presetPlaces) {
        CheckinDetail(String name, String description, boolean photo, boolean extra, String status,
                      List<String> places, List<String> photoRequirements) {
            this(name, description, photo, extra, status, places, photoRequirements, "", "", "", List.of());
        }
    }
    record CheckinSubmitInput(@NotBlank @Size(max = 240) String position,
                              @NotBlank @Pattern(regexp = "-?[0-9]{1,3}(\\.[0-9]{1,16})?") String longitude,
                              @NotBlank @Pattern(regexp = "-?[0-9]{1,2}(\\.[0-9]{1,16})?") String latitude,
                              @NotBlank @Pattern(regexp = "WGS84") String coordSystem,
                              @NotNull @DecimalMin(value = "0", inclusive = false) @DecimalMax("50") Double accuracyMeters,
                              @NotNull Instant capturedAt,
                              @Size(max = 2048) String photoUrl,
                              @Size(max = 240) String abnormalReason,
                              @AssertTrue boolean confirmed) {}
    private record Channel(String app, String api, String page, String daily, String uploadPolicy) {}

    public CpdailyService(CpdailyClient upstream, Clock clock, CpdailySessionStore store) {
        this.upstream = upstream;
        this.clock = clock;
        this.store = store;
    }

    public IntegrationState status(AuthenticatedUser user) {
        var existing = activeBinding(user);
        if (existing != null) {
            // The shared status endpoint must not wait for an unrelated campus service.
            return new IntegrationState(recent(existing) ? "CONNECTED" : "UNKNOWN", existing.verifiedAt());
        }
        return new IntegrationState("NOT_BOUND", null);
    }

    SessionStatus sessionStatus(AuthenticatedUser user) {
        var existing = checkedBinding(user);
        if (existing != null) {
            return new SessionStatus(true, existing.verifiedAt(), existing.verification().generation == null ? existing.cachedUntil() : null);
        }
        return new SessionStatus(false, null, null);
    }

    Map<String, Boolean> login(AuthenticatedUser user, Login input) {
        if (input.password().getBytes(StandardCharsets.UTF_8).length > 117) {
            throw new AuthFailure(400, "CPDAILY_LOGIN_REJECTED");
        }
        var student = user.user().studentId();
        // Reserve before checking SSO: even that network call can outlive a disconnect.
        var attempt = new Object();
        if (passwordAttempts.putIfAbsent(user.id(), attempt) != null) throw new AuthFailure(429, "CPDAILY_LOGIN_RATE");
        try {
            if (!Boolean.TRUE.equals(input.verifyPassword()) && checkedBinding(user) != null) {
                return Map.of("connected", true);
            }
            if (passwordAttempts.get(user.id()) != attempt) throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
            var now = clock.instant();
            synchronized (nextLogin) {
                if (nextLogin.getOrDefault(student, Instant.EPOCH).isAfter(now) || nextLogin.size() >= 4096
                        || bindings.size() >= 4096) throw new AuthFailure(429, "CPDAILY_LOGIN_RATE");
                nextLogin.put(student, now.plusSeconds(60));
            }
            var device = UUID.nameUUIDFromBytes(("qingtu-cpdaily:" + user.id()).getBytes(StandardCharsets.UTF_8));
            var session = upstream.login(student, input.password(), device);
            passwordAttempts.compute(user.id(), (owner, current) -> {
                if (current != attempt) throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
                bind(user, session);
                cancelQrs(owner);
                return null;
            });
            return Map.of("connected", true, "passwordVerified", true);
        } catch (AuthFailure failure) {
            if (failure.getMessage().equals("CPDAILY_CAPTCHA")) nextLogin.put(student, clock.instant().plus(Duration.ofMinutes(30)));
            throw failure;
        } finally {
            passwordAttempts.remove(user.id(), attempt);
        }
    }

    QrStart startQrLogin(AuthenticatedUser user) {
        if (pendingQrs.size() >= 4096 || bindings.size() >= 4096) throw new AuthFailure(429, "CPDAILY_LOGIN_RATE");
        var pending = new PendingQr(user.id(), clock.instant().plus(QR_TTL), qr -> watchQr(user, qr));
        var previous = pendingQrs.put(user.sessionId(), pending);
        if (previous != null) previous.worker.interrupt();
        try {
            var challenge = upstream.startQrLogin();
            if (!currentQr(user.sessionId(), pending)) throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
            pending.challenge = challenge;
            pending.worker.start();
            return new QrStart(challenge.qrId(), challenge.imageBase64(), pending.expires);
        } catch (RuntimeException failure) {
            pendingQrs.remove(user.sessionId(), pending);
            throw failure;
        }
    }

    private void cancelQrs(String owner) {
        pendingQrs.forEach((id, qr) -> {
            if (qr.owner.equals(owner) && pendingQrs.remove(id, qr)) qr.worker.interrupt();
        });
    }

    private boolean currentQr(UUID id, PendingQr qr) {
        return pendingQrs.get(id) == qr && qr.expires.isAfter(clock.instant());
    }

    // The official app may be in the foreground for the entire validation exchange.
    // Keep one upstream long poll per challenge. Only a matching authenticated read can bind it.
    private void watchQr(AuthenticatedUser user, PendingQr qr) {
        int failures = 0;
        try {
            while (currentQr(user.sessionId(), qr)) {
                CpdailyClient.QrPollResult result;
                try {
                    result = upstream.pollQrLogin(qr.challenge);
                    failures = 0;
                } catch (AuthFailure failure) {
                    if (!"CPDAILY_UPSTREAM".equals(failure.getMessage()) || ++failures > 3) throw failure;
                    Thread.sleep(1000L * failures);
                    continue;
                }
                if (!currentQr(user.sessionId(), qr)) return;
                switch (result.status()) {
                    case 1 -> { /* A long-poll timeout must not undo SCANNED. */ }
                    case 2, 3 -> qr.status = "SCANNED";
                    case 4 -> {
                        if (result.redirectUrl().isBlank()) throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
                        qr.status = "SCANNED";
                        qr.verified = upstream.completeQrLogin(qr.challenge, result.redirectUrl(), user.user().studentId());
                        return;
                    }
                    case 5 -> { qr.status = "EXPIRED"; return; }
                    default -> throw new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
                }
                Thread.sleep(500);
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (AuthFailure failure) {
            qr.failure = failure;
        } catch (RuntimeException failure) {
            qr.failure = new AuthFailure(502, "CPDAILY_LOGIN_UNAVAILABLE");
        }
    }

    QrStatus pollQrLogin(AuthenticatedUser user, String qrId) {
        var id = user.sessionId();
        var qr = pendingQrs.get(id);
        if (qr == null && checkedBinding(user) != null) return new QrStatus("CONNECTED", true);
        if (qr == null || qr.challenge == null || !qr.challenge.qrId().equals(qrId)) return new QrStatus("EXPIRED", false);
        if (!qr.expires.isAfter(clock.instant()) || "EXPIRED".equals(qr.status)) {
            if (pendingQrs.remove(id, qr)) qr.worker.interrupt();
            return new QrStatus("EXPIRED", false);
        }
        if (qr.failure != null) throw qr.failure;
        if (qr.verified == null) return new QrStatus(qr.status, false);
        // Cookie persistence is account-wide. Serialize only the handoff, never school I/O.
        passwordAttempts.compute(user.id(), (owner, attempt) -> {
            if (!qr.expires.isAfter(clock.instant()) || !pendingQrs.remove(id, qr)) return attempt;
            bind(user, qr.verified);
            cancelQrs(owner);
            return null;
        });
        return activeBinding(user) != null ? new QrStatus("CONNECTED", true) : new QrStatus("EXPIRED", false);
    }

    void disconnect(AuthenticatedUser user) {
        passwordAttempts.compute(user.id(), (owner, attempt) -> {
            cancelQrs(owner);
            if (store.enabled()) store.delete(owner);
            bindings.remove(user.sessionId());
            return null;
        });
    }

    @Scheduled(fixedDelay = 60_000)
    void expire() {
        var now = clock.instant();
        bindings.values().removeIf(binding -> !binding.cachedUntil().isAfter(now));
        pendingQrs.forEach((id, qr) -> {
            if (!qr.expires.isAfter(now) && pendingQrs.remove(id, qr)) qr.worker.interrupt();
        });
        nextLogin.values().removeIf(expiry -> !expiry.isAfter(now));
        uncertainWrites.values().removeIf(expiry -> !expiry.isAfter(now));
        pendingReceipts.values().removeIf(receipt -> !receipt.expires().isAfter(now));
    }

    LeavePage leaves(AuthenticatedUser user, int page) {
        var data = leave(user, "leave/stu/listOther", Map.of("pageNumber", page, "pageSize", 20));
        var rows = stream(requiredArray(data, "rows")).map(CpdailyService::leaveRow).toList();
        var total = data.path("totalSize").asInt(-1);
        if (total < 0) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        return new LeavePage(rows, page * 20 < total);
    }

    private JsonNode ownedLeave(AuthenticatedUser user, String id) {
        var data = leave(user, "leave/stu/detailOther", Map.of("id", id));
        if (data == null || !data.isObject()) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        var detail = data.path("detail");
        if (!id.equals(detail.path("id").asText())) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        if (!user.user().studentId().equals(value(detail, "userId"))) throw new AuthFailure(404, "CPDAILY_RECORD_MISSING");
        return data;
    }

    private static List<String> reportPlaces(JsonNode data) {
        return stream(data.path("reportPlaces")).map(place -> value(place, "address")).filter(s -> !s.isBlank()).toList();
    }

    LeaveDetail detail(AuthenticatedUser user, String id) {
        var data = ownedLeave(user, id);
        var detail = data.path("detail");
        var timeline = stream(detail.path("approvers")).map(step -> {
            var node = stream(step.path("approveNode"))
                    .filter(item -> value(step, "status").equals(value(item, "status"))).findFirst().orElse(step);
            return new ApprovalStep(first(node, "nodeName", "approveNode"),
                    step.path("approver").isObject() ? value(step.path("approver"), "userName") : value(step, "approver"),
                    first(step, "approveOption", "approverOpinion"), value(step, "createTime"), value(step, "status"));
        }).filter(step -> !step.node().isBlank() || !step.approver().isBlank() || !step.opinion().isBlank()
                || !step.status().isBlank()).toList();
        var steps = timeline.stream().map(step -> String.join(" · ",
                List.of(step.node(), step.approver(), step.opinion()).stream().filter(value -> !value.isBlank()).toList())).toList();
        // The school's notOutReportDisplay uses rule, not the flag controlling the explanation popup.
        var reportScope = switch (value(data.path("notOutReport"), "rule")) {
            case "1", "true" -> "REQUIRED";
            case "0", "false" -> "OUT_ONLY";
            default -> "UNKNOWN";
        };
        var ccNode = detail.path("ccInfo");
        var ccNames = new ArrayList<String>();
        stream(ccNode.path("teachers")).map(n -> first(n, "userName", "name2Id")).filter(s -> !s.isBlank())
                .forEach(name -> ccNames.add(name + "（老师）"));
        stream(ccNode.path("students")).map(n -> first(n, "userName", "name2Id")).filter(s -> !s.isBlank())
                .forEach(name -> ccNames.add(name + "（学生）"));
        var status = value(detail, "status");
        var leaveType = data.path("leaveType");
        var row = leaveRow(detail, value(data, "recordStatus"));
        var withdrawFlag = data.path("condition").path("allowWithdraw");
        // The campus page shows the withdrawal action when allowWithdraw is false (0).
        boolean canWithdraw = "1".equals(status)
                && (withdrawFlag.isMissingNode() || withdrawFlag.isNull() || "0".equals(withdrawFlag.asText())
                        || (withdrawFlag.isBoolean() && !withdrawFlag.asBoolean()));
        var reportRule = switch (value(leaveType, "reportApply")) {
            case "0" -> "SELF";
            case "1" -> "APPROVAL";
            default -> "UNKNOWN";
        };
        var needApproval = value(leaveType, "needApproval");
        var shareUrl = Set.of("2", "4").contains(status) && Set.of("0", "1").contains(needApproval)
                ? CpdailyClient.ORIGIN + CpdailyClient.LEAVE + "leave/share/index.html?id=" + row.id()
                        + "&needApproval=" + needApproval
                : null;
        var result = new LeaveDetail(row, value(detail, "reportStatus"), value(detail, "actEndTimeDesc"),
                false, reportPlaces(data), steps, flag(detail, "outStatus"), value(detail, "destination"), value(detail, "urgencyMobile"),
                List.copyOf(ccNames), canWithdraw, first(detail, "leaveTime", "totalDay"), timeline,
                detail.path("applyLocation").isObject() ? value(detail.path("applyLocation"), "address")
                        : value(detail, "applyLocation"), value(detail, "disclaimers"), value(detail, "dormitoryInfo"),
                reportRule, shareUrl, reportScope, reportEligibility(data, row) == ReportEligibility.ALLOWED);
        var student = user.user().studentId();
        var pending = pendingReceipts.get(student);
        if (pending != null && id.equals(pending.id()) && pendingReceipts.remove(student, pending)) {
            uncertainWrites.remove(student, pending.expires());
        }
        return result;
    }

    List<LeaveType> types(AuthenticatedUser user) {
        return stream(requiredArray(leave(user, "leave/queryLeaveTypes", Map.of()), "leaveType"))
                .filter(row -> row.path("code").asInt(0) > 0 && !value(row, "name").isBlank())
                .map(row -> new LeaveType(row.path("code").asInt(), value(row, "name"), flag(row, "mustOut"),
                        row.path("reasonWordLimit").asInt(10), Math.clamp(row.path("attachmentNumberLimit").asInt(4), 0, 4))).toList();
    }

    ApproveFlowResult approveFlow(AuthenticatedUser user, ApproveFlowQuery input) {
        if (!input.start().isBefore(input.end())) throw new AuthFailure(400, "CPDAILY_LEAVE_FIELDS");
        var start = SCHOOL_TIME.format(input.start());
        var end = SCHOOL_TIME.format(input.end());
        var flow = leave(user, "leave/stu/obtainApproveFlow", Map.of("leaveType", input.type(), "startTime", start, "endTime", end));
        var candidates = extractCandidates(flow);
        var approvers = candidates.values().stream().map(Candidate::approver).toList();
        return new ApproveFlowResult(approvers, flowSteps(flow), defaultApprover(approvers));
    }

    List<CcPerson> ccCandidates(AuthenticatedUser user, String role, String keyword) {
        int personType = "student".equalsIgnoreCase(role) ? 1 : 0;
        var results = new LinkedHashMap<String, CcPerson>();
        var q = strip(keyword);
        if (q.isEmpty()) {
            try {
                var last = leave(user, "leave/stu/queryLeaveLastCcList", Map.of());
                var arr = personType == 0 ? last.path("teachers") : last.path("students");
                stream(arr).forEach(node -> putCcPerson(results, node, personType, "上次抄送"));
            } catch (AuthFailure failure) {
                if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw failure;
            }
            try {
                var history = leave(user, "leave/stu/querySearchHistory4cc", Map.of("searchType", personType));
                stream(history.path("rows")).forEach(node -> putCcPerson(results, node, personType, "历史选择"));
            } catch (AuthFailure failure) {
                if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw failure;
            }
            return List.copyOf(results.values());
        }
        if (q.length() > 40) throw new AuthFailure(400, "INVALID_REQUEST");
        var searched = leave(user, "leave/stu/searchTeacherOrStudent4cc",
                Map.of("searchType", personType, "content", q, "pageNumber", 1, "pageSize", 30));
        stream(searched.path("rows")).forEach(node -> putCcPerson(results, node, personType, "搜索结果"));
        return List.copyOf(results.values());
    }

    Map<String, String> uploadAttachment(AuthenticatedUser user, UploadInput input) {
        var binding = binding(user);
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(input.base64().strip());
        } catch (IllegalArgumentException badBase64) {
            throw new AuthFailure(400, "INVALID_REQUEST");
        }
        if (bytes.length == 0 || bytes.length > 3 * 1024 * 1024) {
            throw new AuthFailure(400, "CPDAILY_ATTACHMENT_LIMIT");
        }
        var ext = checkedImageExtension(bytes, input.mimeType());
        var target = input.target() == null ? "leave" : input.target();
        try {
            String url;
            if ("leave".equals(target)) {
                url = upstream.uploadObs(binding.session(), CpdailyClient.LEAVE + "leave/obs/getUploadPolicy",
                        CpdailyClient.LEAVE + "leave/obs/previewAttachment", CpdailyClient.LEAVE_PAGE, bytes, ext);
            } else {
                var ch = channel(target);
                url = upstream.uploadObs(binding.session(), ch.uploadPolicy(),
                        ch.app() + ch.api() + "/previewAttachment", ch.app() + ch.page(), bytes, ext);
            }
            if ("leave".equals(target)) {
                synchronized (binding) {
                    if (binding.leaveAttachments().size() >= 64) throw new AuthFailure(429, "CPDAILY_ATTACHMENT_LIMIT");
                    binding.leaveAttachments().add(url);
                }
            }
            return Map.of("url", url);
        } catch (AuthFailure failure) {
            if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) binding.verification().checkedAt = null;
            throw failure;
        }
    }

    static String checkedImageExtension(byte[] bytes, String declaredMime) {
        try (var source = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            if (source == null) throw new AuthFailure(400, "CPDAILY_ATTACHMENT_FORMAT");
            var readers = ImageIO.getImageReaders(source);
            if (!readers.hasNext()) throw new AuthFailure(400, "CPDAILY_ATTACHMENT_FORMAT");
            var reader = readers.next();
            try {
                var ext = switch (reader.getFormatName().toLowerCase(Locale.ROOT)) {
                    case "jpeg" -> "jpg";
                    case "png" -> "png";
                    default -> throw new AuthFailure(400, "CPDAILY_ATTACHMENT_FORMAT");
                };
                boolean matches = declaredMime == null || ("png".equals(ext) ? "image/png".equals(declaredMime)
                        : Set.of("image/jpeg", "image/jpg").contains(declaredMime));
                reader.setInput(source, true, true);
                long width = reader.getWidth(0);
                long height = reader.getHeight(0);
                if (!matches || width * height > 12_000_000 || Math.max(width, height) > 6500
                        || reader.read(0) == null) throw new AuthFailure(400, "CPDAILY_ATTACHMENT_FORMAT");
                return ext;
            } finally {
                reader.dispose();
            }
        } catch (IOException | IllegalArgumentException failure) {
            throw new AuthFailure(400, "CPDAILY_ATTACHMENT_FORMAT");
        }
    }

    LeaveFormRules formRules(AuthenticatedUser user, int type) {
        var condition = leave(user, "leave/checkApplyCondition", Map.of("type", 1));
        var settings = leaveSettings(user, type);
        var questions = leave(user, "leave/stu/queryHolidayAutoDefine", Map.of("leaveTypeWid", value(settings, "wid")));
        return new LeaveFormRules(attachmentLimit(settings), flag(settings, "enableAttach") || flag(settings, "mustAttach"),
                leaveFlag(settings, "chooseAttendance") == 1, unsupportedLeaveRule(condition, settings, questions),
                leaveFlag(condition, "uploadlocation") == 1);
    }

    private JsonNode leaveSettings(AuthenticatedUser user, int type) {
        var settings = leave(user, "leave/stu/queryLeaveTypeCfg", Map.of("code", type));
        if (settings.path("code").asInt(-1) != type || value(settings, "wid").isBlank()) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
        return settings;
    }

    private static String unsupportedLeaveRule(JsonNode condition, JsonNode settings, JsonNode questions) {
        int reason = leaveFlag(settings, "isOpenReason");
        leaveFlag(settings, "chooseAttendance");
        leaveFlag(settings, "enableAttach");
        if (!questions.isArray()) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        if (reason == 1) return "CPDAILY_LEAVE_REASON_RULE_REQUIRED";
        if (!questions.isEmpty()) return "CPDAILY_LEAVE_QUESTIONS_REQUIRED";
        if (flag(condition, "openDisclaimers") && value(condition, "disclaimers").isBlank()) {
            return "CPDAILY_USE_OFFICIAL";
        }
        return "";
    }

    private static int attachmentLimit(JsonNode settings) {
        return Math.clamp(settings.path("attachmentNumberLimit").asInt(4), 0, 4);
    }

    private static int leaveFlag(JsonNode node, String name) {
        var wire = value(node, name);
        return switch (wire) {
            case "0", "false" -> 0;
            case "1", "true" -> 1;
            default -> throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        };
    }

    Preview preview(AuthenticatedUser user, LeaveInput input) {
        var binding = binding(user);
        assertWriteKnown(user);
        var type = types(user).stream().filter(row -> row.code() == input.type()).findFirst()
                .orElseThrow(() -> new AuthFailure(400, "CPDAILY_LEAVE_FIELDS"));
        var destination = strip(input.destination());
        var phone = strip(input.phone());
        var reason = input.reason().strip();
        var out = input.out() || type.mustOut();
        boolean validTravel = !out || (destination.matches("[^/]+/[^/]+/[^/]+/.+")
                && (phone.isEmpty() || phone.matches("[+0-9 -]{6,30}")));
        if (!input.start().isBefore(input.end()) || reason.codePointCount(0, reason.length()) < type.reasonMin()
                || !validTravel) {
            throw new AuthFailure(400, "CPDAILY_LEAVE_FIELDS");
        }

        var condition = leave(user, "leave/checkApplyCondition", Map.of("type", 1));
        int allow = condition.path("allowLeave").asInt(-1);
        if (allow < 0) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        if (allow != 0) throw new AuthFailure(409, "CPDAILY_OPEN_LEAVE");
        var settings = leaveSettings(user, type.code());
        var questions = leave(user, "leave/stu/queryHolidayAutoDefine", Map.of("leaveTypeWid", value(settings, "wid")));
        var official = unsupportedLeaveRule(condition, settings, questions);
        if (!official.isEmpty()) throw new AuthFailure(409, official);
        boolean locationRequired = leaveFlag(condition, "uploadlocation") == 1;
        var position = input.position();
        double[] bd = null;
        if (position != null) {
            bd = validatedPhonePosition(position.longitude(), position.latitude(), position.coordSystem(),
                    position.accuracyMeters(), position.capturedAt());
        } else if (locationRequired) {
            throw new AuthFailure(409, "CPDAILY_LEAVE_LOCATION_REQUIRED");
        }
        var attachments = validateAttachments(input.attachments(), Math.min(type.maxAttachments(), attachmentLimit(settings)));
        if (((flag(settings, "enableAttach") || flag(settings, "mustAttach")) && attachments.isEmpty())
                || !binding.leaveAttachments().containsAll(attachments)) {
            throw new AuthFailure(400, "CPDAILY_LEAVE_ATTACHMENT_REQUIRED");
        }
        boolean attendanceRequired = out && leaveFlag(settings, "chooseAttendance") == 1;
        if (attendanceRequired && !Set.of("0", "1").contains(strip(input.attendance()))) {
            throw new AuthFailure(400, "CPDAILY_LEAVE_FIELDS");
        }
        leave(user, "leave/stu/checkOnceLeave", Map.of());
        var start = SCHOOL_TIME.format(input.start());
        var end = SCHOOL_TIME.format(input.end());
        var flow = leave(user, "leave/stu/obtainApproveFlow", Map.of("leaveType", type.code(), "startTime", start, "endTime", end));
        var candidates = extractCandidates(flow);
        if (candidates.isEmpty()) throw new AuthFailure(409, "CPDAILY_USE_OFFICIAL");
        var disclaimer = flag(condition, "openDisclaimers") ? value(condition, "disclaimers") : "";

        var ccTeachers = new ArrayList<Map<String, Object>>();
        var ccStudents = new ArrayList<Map<String, Object>>();
        var ccHistory = new ArrayList<Map<String, Object>>();
        if (input.cc() != null) {
            for (var person : input.cc()) {
                var entry = new LinkedHashMap<String, Object>();
                entry.put("userWid", person.id().strip());
                entry.put("userId", strip(person.userId()));
                entry.put("userName", person.name().strip());
                entry.put("name2Id", strip(person.label()).isEmpty() ? person.name().strip() : person.label().strip());
                entry.put("personType", person.personType());
                if (person.personType() == 1) ccStudents.add(entry);
                else ccTeachers.add(entry);
                ccHistory.add(entry);
            }
        }

        var payload = new HashMap<String, Object>();
        payload.put("leaveType", type.code());
        payload.put("startTime", start);
        payload.put("endTime", end);
        payload.put("leaveReason", reason);
        payload.put("outStatus", out);
        payload.put("destination", out ? destination : "");
        var parts = destination.split("/", 4);
        payload.put("address", out ? String.join("/", parts[0], parts[1], parts[2]) : "");
        payload.put("detailAddress", out ? parts[3] : "");
        payload.put("urgencyMobile", out ? phone : "");
        payload.put("disclaimers", disclaimer);
        if (bd == null) {
            payload.put("location", Map.of("address", "", "longitude", "", "latitude", ""));
        } else {
            payload.put("location", Map.of("address", "手机实时定位",
                    "longitude", Double.toString(bd[0]), "latitude", Double.toString(bd[1])));
            payload.put("locationType", 0);
        }
        payload.put("isAttendance", attendanceRequired ? input.attendance() : null);
        payload.put("applyAttach", attachments.stream().map(url -> Map.of("url", url, "type", 1)).toList());
        payload.put("holidayAutoDefineVos", List.of());
        payload.put("ccInfo", Map.of("teachers", List.copyOf(ccTeachers), "students", List.copyOf(ccStudents)));
        payload.put("cheatType", null);
        payload.put("source", 1);
        payload.put("uaIsCpadaily", false);
        payload.put("appVersion", "");
        payload.put("deviceId", "");
        payload.put("leaveApplyExplain", "");
        var id = UUID.randomUUID();
        synchronized (binding) {
            // A preview is tied to this authenticated device and can be consumed only once.
            binding.drafts().clear();
            binding.drafts().put(id, new Draft(clock.instant().plus(PREVIEW_TTL),
                    payload, candidates, List.copyOf(ccHistory)));
        }
        var approvers = candidates.values().stream().map(Candidate::approver).toList();
        return new Preview(id, disclaimer, approvers, defaultApprover(approvers), flowSteps(flow));
    }

    LeaveReceipt confirm(AuthenticatedUser user, Confirm input) {
        if (!input.confirmed()) throw new AuthFailure(400, "CPDAILY_LEAVE_FIELDS");
        var binding = binding(user);
        synchronized (binding) {
            assertWriteKnown(user);
            var draft = binding.drafts().get(input.id());
            if (draft == null || !draft.expires().isAfter(clock.instant())) throw new AuthFailure(409, "CPDAILY_PREVIEW_EXPIRED");
            var candidates = draft.candidates();
            var candidate = candidates.get(input.approverId());
            if (candidate == null) throw new AuthFailure(400, "CPDAILY_LEAVE_FIELDS");
            var payload = draft.payload();
            if (!"".equals(payload.get("disclaimers")) && !input.disclaimerAccepted()) {
                throw new AuthFailure(400, "CPDAILY_DISCLAIMER_REQUIRED");
            }
            binding.drafts().remove(input.id());
            payload.put("approverWid", candidate.approver().id());
            payload.put("approverName", candidate.approver().name());
            payload.put("approverId", candidate.userId());
            return writeOnce(user, binding, reservation -> {
                var result = upstream.apply(binding.session(), payload);
                var id = result == null ? "" : result.isString() ? result.asText() : value(result, "id");
                if (!id.matches("[A-Za-z0-9_-]{1,64}")) throw new AuthFailure(502, "CPDAILY_WRITE_UNKNOWN");
                LeaveDetail verified;
                try {
                    verified = detail(user, id);
                } catch (AuthFailure failure) {
                    pendingReceipts.put(user.user().studentId(), new PendingReceipt(id, reservation));
                    return new LeaveReceipt(id, "PENDING", null);
                }
                if (!draft.ccHistory().isEmpty()) {
                    try {
                        upstream.leave(binding.session(), "leave/stu/addSearchHistory4cc", Map.of("personInfos", draft.ccHistory()));
                    } catch (AuthFailure ignored) {
                        // A history update cannot change a verified leave receipt.
                    }
                }
                return new LeaveReceipt(id, "VERIFIED", verified);
            });
        }
    }

    Map<String, String> withdraw(AuthenticatedUser user, String id, WithdrawInput input) {
        if (!input.confirmed()) throw new AuthFailure(400, "INVALID_REQUEST");
        var binding = binding(user);
        synchronized (binding) {
            assertWriteKnown(user);
            var record = detail(user, id);
            if (!"1".equals(record.leave().status()) || !record.canWithdraw()) {
                throw new AuthFailure(409, "CPDAILY_NOT_WITHDRAWABLE");
            }
            return writeOnce(user, binding, () -> {
                var receipt = upstream.withdraw(binding.session(), Map.of("id", id, "type", 1, "operType", 1));
                if (receipt == null || !id.equals(value(receipt, "id"))) {
                    throw new AuthFailure(502, "CPDAILY_WRITE_UNKNOWN");
                }
                return Map.of("id", id, "status", "WITHDRAWN");
            });
        }
    }

    private enum ReportEligibility { ALLOWED, BLOCKED, UNKNOWN }

    // The campus list uses 2 for approval and 3 for rejection. The detail page uses a
    // separate phase (recordStatus), plus isReport to decide whether to show 去销假.
    private static final Set<String> APPROVED = Set.of("2", "5", "6", "7", "9");
    private static final Set<String> NOT_REPORTABLE = Set.of("1", "3", "4", "10");
    private static final Set<String> CLOSED_PHASES = Set.of("4", "8", "10", "100");
    private static final int MAX_REPORT_PAGES = 5;
    private static final int MAX_REPORT_DETAILS = 10;
    private static final Duration REPORT_SEARCH_BUDGET = Duration.ofSeconds(3);

    private static ReportEligibility reportEligibility(JsonNode data, LeaveRow row) {
        if (NOT_REPORTABLE.contains(row.status()) || CLOSED_PHASES.contains(row.actStatus())) {
            return ReportEligibility.BLOCKED;
        }
        if (!APPROVED.contains(row.status())) return ReportEligibility.UNKNOWN;
        var extensions = data.path("leaveExtends");
        if (extensions.isArray() && !extensions.isEmpty()
                && "1".equals(value(extensions.get(extensions.size() - 1), "status"))) return ReportEligibility.BLOCKED;
        var reportStatus = value(data.path("detail"), "reportStatus");
        // Campus report flow (468f): 1 pending, 3 complete, 9 approved; 2 is rejected.
        if (Set.of("1", "3", "9").contains(reportStatus)) return ReportEligibility.BLOCKED;
        return switch (value(data, "isReport")) {
            case "1", "true" -> Set.of("", "0", "2").contains(reportStatus)
                    ? ReportEligibility.ALLOWED : ReportEligibility.UNKNOWN;
            case "0", "false" -> ReportEligibility.BLOCKED;
            default -> ReportEligibility.UNKNOWN;
        };
    }

    UnreportedLeaves unreported(AuthenticatedUser user) {
        // School reads share the session cookie jar. Bound the serial scan and keep verified
        // rows if a later record disappears, but never swallow a session or identity failure.
        var deadline = clock.instant().plus(REPORT_SEARCH_BUDGET);
        var checked = new HashSet<String>();
        var items = new ArrayList<UnreportedLeave>();
        boolean partial = false;
        pages: for (int number = 1; number <= MAX_REPORT_PAGES; number++) {
            LeavePage page;
            try {
                page = leaves(user, number);
            } catch (AuthFailure failure) {
                if (number == 1 || !partialReadFailure(failure)) throw failure;
                partial = true;
                break;
            }
            var sorted = page.rows().stream().sorted(Comparator.comparing(row -> !"7".equals(row.actStatus()))).toList();
            for (var candidate : sorted) {
                if (NOT_REPORTABLE.contains(candidate.status()) || CLOSED_PHASES.contains(candidate.actStatus())) continue;
                if (!APPROVED.contains(candidate.status())) {
                    partial = true;
                    continue;
                }
                if (!checked.add(candidate.id())) continue;
                if (checked.size() > MAX_REPORT_DETAILS || !clock.instant().isBefore(deadline)) {
                    partial = true;
                    break pages;
                }
                JsonNode data;
                try {
                    data = ownedLeave(user, candidate.id());
                } catch (AuthFailure failure) {
                    if (!partialReadFailure(failure)) throw failure;
                    partial = true;
                    continue;
                }
                var detail = data.path("detail");
                var row = leaveRow(detail, value(data, "recordStatus"));
                switch (reportEligibility(data, row)) {
                    case UNKNOWN -> partial = true;
                    case ALLOWED -> items.add(new UnreportedLeave(row, flag(detail, "outStatus"), false,
                            reportPlaces(data), "", "", ""));
                    case BLOCKED -> { }
                }
            }
            if (!page.more()) break;
            if (number == MAX_REPORT_PAGES || page.rows().isEmpty() || !clock.instant().isBefore(deadline)) {
                partial = true;
                break;
            }
        }
        return new UnreportedLeaves(List.copyOf(items), List.of(), "", partial);
    }

    private static boolean partialReadFailure(AuthFailure failure) {
        return Set.of("CPDAILY_RECORD_MISSING", "CPDAILY_UPSTREAM", "CPDAILY_SCHOOL_REJECTED").contains(failure.getMessage());
    }

    Map<String, String> report(AuthenticatedUser user, String id, ReportInput input) {
        if (!input.confirmed()) throw new AuthFailure(400, "INVALID_REQUEST");
        var binding = binding(user);
        var bd = validatedPhonePosition(input.longitude(), input.latitude(), input.coordSystem(), input.accuracyMeters(), input.capturedAt());
        synchronized (binding) {
            assertWriteKnown(user);
            var data = ownedLeave(user, id);
            if (reportEligibility(data, leaveRow(data.path("detail"), value(data, "recordStatus"))) != ReportEligibility.ALLOWED) {
                throw new AuthFailure(409, "CPDAILY_NOT_REPORTABLE");
            }

            var fences = data.path("reportPlaces");
            var fence = matchingFence(bd[0], bd[1], fences);
            if (fences.isArray() && !fences.isEmpty() && fence.isEmpty()) throw new AuthFailure(409, "CPDAILY_OUT_OF_RANGE");

            var leaveTypeNode = data.path("leaveType");
            int needApproval = leaveTypeNode.path("needApproval").asInt(1);
            var leaveCode = first(leaveTypeNode, "code", "id");
            if (leaveCode.isBlank()) leaveCode = "14";
            var explain = strip(input.explain());
            if (explain.isEmpty()) explain = value(leaveTypeNode, "reportApplyExplain");
            var approverWid = "";
            if (flag(leaveTypeNode, "reportApply")) {
                approverWid = resolveReportApprover(user, id, leaveCode, needApproval, flag(leaveTypeNode, "reportApplyFlow"));
            }

            var payload = new LinkedHashMap<String, Object>();
            payload.put("id", id);
            payload.put("needApproval", needApproval);
            payload.put("leaveType", leaveCode);
            payload.put("reportLocation", fence.map(node -> value(node, "address")).filter(address -> !address.isBlank()).orElse("手机实时定位"));
            payload.put("approverWid", approverWid);
            payload.put("reportApplyExplain", explain);
            payload.put("reportAttach", List.of());
            payload.put("uaIsCpadaily", false);
            payload.put("longitude", String.format(Locale.ROOT, "%.6f", bd[0]));
            payload.put("latitude", String.format(Locale.ROOT, "%.6f", bd[1]));

            return writeOnce(user, binding, () -> {
                upstream.report(binding.session(), payload);
                return Map.of("id", id, "status", "REPORTED");
            });
        }
    }

    List<CheckinDay> today(AuthenticatedUser user) {
        var binding = binding(user);
        return List.of("sign", "attendance", "dorm").stream().map(name -> {
            var channel = channel(name);
            try {
                var data = checkin(user, binding, channel, channel.daily(), Map.of());
                if (!data.isObject() || !data.path("unSignedTasks").isArray()) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
                return new CheckinDay(name, tasks(data), true);
            } catch (AuthFailure failure) {
                if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw failure;
                return new CheckinDay(name, List.of(), false);
            }
        }).toList();
    }

    List<Task> history(AuthenticatedUser user, String source, YearMonth month) {
        var data = checkin(user, binding(user), channel(source), "getStuSignInfosByWeekMonth", Map.of("statisticYearMonth", month.toString()));
        return stream(requiredArray(data, "rows")).flatMap(row -> tasks(row).stream()).toList();
    }

    CheckinMonthSummary checkinSummary(AuthenticatedUser user, String source, YearMonth month) {
        var binding = binding(user);
        var ch = channel(source);
        var months = new ArrayList<String>();
        try {
            var mData = checkin(user, binding, ch, "getStuIntervalMonths", Map.of());
            stream(mData.path("rows")).map(r -> first(r, "yearMonth", "statisticYearMonth"))
                    .filter(s -> s.matches("\\d{4}-\\d{2}")).forEach(months::add);
        } catch (AuthFailure failure) {
            if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw failure;
        }
        CheckinStats stats = new CheckinStats(0, 0, 0, 0);
        try {
            var sData = checkin(user, binding, ch, "getSignStatisticsInfoByMonth", Map.of("statisticYearMonth", month.toString()));
            stats = new CheckinStats(
                    sData.path("totalSignNum").asInt(0),
                    sData.path("signNum").asInt(0),
                    sData.path("unSignNum").asInt(0),
                    sData.path("leaveNum").asInt(0)
            );
        } catch (AuthFailure failure) {
            if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw failure;
        }
        var monthTasks = history(user, source, month);
        if (stats.totalCount() == 0 && !monthTasks.isEmpty()) {
            int signed = (int) monthTasks.stream().filter(t -> "1".equals(t.status()) || "signedTasks".equals(t.group())).count();
            int leaveCnt = (int) monthTasks.stream().filter(t -> "3".equals(t.status()) || "leaveTasks".equals(t.group())).count();
            int unsigned = (int) monthTasks.stream().filter(t -> "2".equals(t.status()) || "unSignedTasks".equals(t.group())).count();
            stats = new CheckinStats(monthTasks.size(), signed, unsigned, leaveCnt);
        }
        return new CheckinMonthSummary(month.toString(), List.copyOf(months), stats, monthTasks);
    }

    private JsonNode checkinDetail(AuthenticatedUser user, Binding binding, Channel channel, String id, String instance) {
        var data = checkin(user, binding, channel, "detailSignInstance", Map.of("signWid", id, "signInstanceWid", instance));
        var taskId = value(data, "signWid");
        if (!instance.equals(value(data, "signInstanceWid")) || (!taskId.isBlank() && !id.equals(taskId))) {
            throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        }
        return data;
    }

    CheckinDetail task(AuthenticatedUser user, String source, String id, String instance) {
        var data = checkinDetail(user, binding(user), channel(source), id, instance);
        var places = stream(data.path("signPlaceSelected")).map(place -> value(place, "address")).filter(s -> !s.isBlank()).toList();
        return new CheckinDetail(value(data, "taskName"), value(data, "taskDesc"), flag(data, "isPhoto"),
                flag(data, "isNeedExtra"), value(data, "signStatus"), places,
                stream(data.path("photograph")).map(row -> value(row, "content")).filter(s -> !s.isBlank()).toList(),
                value(data, "senderUserName"), first(data, "singleTaskBeginTime", "rateTaskBeginTime"),
                first(data, "singleTaskEndTime", "rateTaskEndTime"),
                List.of());
    }

    Map<String, String> submitCheckin(AuthenticatedUser user, String source, String id, String instance, CheckinSubmitInput input) {
        if (!input.confirmed()) throw new AuthFailure(400, "INVALID_REQUEST");
        var binding = binding(user);
        var bd = validatedPhonePosition(input.longitude(), input.latitude(), input.coordSystem(), input.accuracyMeters(), input.capturedAt());
        var ch = channel(source);
        synchronized (binding) {
            assertWriteKnown(user);
            var detail = checkinDetail(user, binding, ch, id, instance);
            var status = value(detail, "signStatus");
            if ("1".equals(status)) return Map.of("instanceId", instance, "status", "SIGNED");
            // Some channels omit status in the detail. Only the current pending list can confirm eligibility then.
            if (status.isBlank()) {
                var today = checkin(user, binding, ch, ch.daily(), Map.of());
                if (!today.path("unSignedTasks").isArray()) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
                if (stream(today.path("unSignedTasks")).noneMatch(task -> id.equals(value(task, "signWid"))
                        && instance.equals(value(task, "signInstanceWid")))) {
                    throw new AuthFailure(409, "CPDAILY_CHECKIN_UNAVAILABLE");
                }
            } else if (!"2".equals(status)) {
                throw new AuthFailure(409, "CPDAILY_CHECKIN_UNAVAILABLE");
            }
            if (flag(detail, "isNeedExtra")) throw new AuthFailure(409, "CPDAILY_USE_OFFICIAL");
            var photoUrl = strip(input.photoUrl());
            if (flag(detail, "isPhoto") && photoUrl.isEmpty()) throw new AuthFailure(400, "CPDAILY_PHOTO_REQUIRED");
            if (!photoUrl.isEmpty() && !CpdailyClient.attachmentUrl(photoUrl)) {
                throw new AuthFailure(400, "INVALID_REQUEST");
            }
            var fences = detail.path("signPlaceSelected");
            var fence = matchingFence(bd[0], bd[1], fences);
            boolean outside = fences.isArray() && !fences.isEmpty() && fence.isEmpty();
            var reason = outside ? strip(input.abnormalReason()) : "";
            if (outside && reason.isBlank()) throw new AuthFailure(409, "CPDAILY_CHECKIN_REASON_REQUIRED");
            var payload = new LinkedHashMap<String, Object>();
            payload.put("signInstanceWid", instance);
            payload.put("longitude", String.format(Locale.ROOT, "%.6f", bd[0]));
            payload.put("latitude", String.format(Locale.ROOT, "%.6f", bd[1]));
            payload.put("isMalposition", outside ? 1 : 0);
            payload.put("abnormalReason", reason);
            payload.put("signPhotoUrl", photoUrl);
            payload.put("isNeedExtra", 0);
            payload.put("position", fence.map(node -> value(node, "address")).filter(address -> !address.isBlank()).orElse("手机实时定位"));
            payload.put("ticket", "");
            payload.put("uaIsCpadaily", false);
            payload.put("deviceId", "");
            payload.put("systemName", "");
            payload.put("systemVersion", "");
            payload.put("model", "");

            return writeOnce(user, binding, () -> {
                upstream.api(binding.session(), ch.app() + ch.api() + "/submitSign", ch.app() + ch.page(), payload, true);
                return Map.of("instanceId", instance, "status", "SIGNED");
            });
        }
    }

    private String resolveReportApprover(AuthenticatedUser user, String leaveId, String leaveCode, int needApproval, boolean flow) {
        JsonNode list;
        if (flow && needApproval == 1) {
            list = leave(user, "leave/stu/queryReportApproveFlow", Map.of("leaveId", leaveId, "leaveType", leaveCode)).path("approvers");
        } else {
            list = leave(user, "leave/stu/queryReportApprover", Map.of("leaveId", leaveId, "needApproval", needApproval));
        }
        return stream(list).map(n -> value(n, "userWid")).filter(s -> !s.isBlank()).findFirst().orElse("");
    }

    private static Map<String, Candidate> extractCandidates(JsonNode flow) {
        var candidates = new LinkedHashMap<String, Candidate>();
        stream(flow.path("approvers")).forEach(node -> addCandidate(candidates, node, "", false));
        stream(flow.path("approveNodes")).flatMap(level -> stream(level.path("approveNode"))).forEach(node -> {
            var role = value(node, "nodeName");
            boolean counselor = role.contains("辅导员") || "1003".equals(value(node, "nodeWid"));
            stream(node.path("approvers")).forEach(person -> addCandidate(candidates, person, role, counselor));
        });
        return candidates;
    }

    private static List<String> flowSteps(JsonNode flow) {
        return stream(flow.path("approveNodes")).flatMap(level -> stream(level.path("approveNode")))
                .map(node -> value(node, "nodeName")).filter(name -> !name.isBlank()).distinct().toList();
    }

    private static String defaultApprover(List<Approver> approvers) {
        return approvers.size() == 1 ? approvers.getFirst().id() : "";
    }

    private static List<String> validateAttachments(List<String> attachments, int maxAttachments) {
        if (attachments == null || attachments.isEmpty()) return List.of();
        if (attachments.size() > maxAttachments) throw new AuthFailure(400, "CPDAILY_ATTACHMENT_LIMIT");
        var clean = new ArrayList<String>(attachments.size());
        for (var item : attachments) {
            var u = strip(item);
            if (!CpdailyClient.attachmentUrl(u)) {
                throw new AuthFailure(400, "CPDAILY_LEAVE_FIELDS");
            }
            clean.add(u);
        }
        return List.copyOf(clean);
    }

    private static void putCcPerson(Map<String, CcPerson> target, JsonNode node, int fallbackType, String source) {
        var id = value(node, "userWid");
        var name = value(node, "userName");
        if (!id.matches("[A-Za-z0-9_-]{1,64}") || name.isBlank()) return;
        int type = node.hasNonNull("personType") ? node.path("personType").asInt(fallbackType) : fallbackType;
        var label = first(node, "name2Id", "userName");
        target.putIfAbsent(id, new CcPerson(id, value(node, "userId"), name, label, type, source));
    }

    private double[] validatedPhonePosition(String longitude, String latitude, String crs,
                                            Double accuracy, Instant capturedAt) {
        var now = clock.instant();
        if (longitude == null || latitude == null || !"WGS84".equals(crs) || accuracy == null || !Double.isFinite(accuracy) || accuracy <= 0 || accuracy > 50
                || capturedAt == null || capturedAt.isBefore(now.minusSeconds(60)) || capturedAt.isAfter(now.plusSeconds(10))) {
            throw new AuthFailure(400, "CPDAILY_LOCATION_INVALID");
        }
        try {
            double lon = Double.parseDouble(longitude);
            double lat = Double.parseDouble(latitude);
            if (!Double.isFinite(lon) || !Double.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
                throw new AuthFailure(400, "CPDAILY_LOCATION_INVALID");
            }
            double[] gcj = wgs84ToGcj02(lon, lat);
            return gcj02ToBd09(gcj[0], gcj[1]);
        } catch (NumberFormatException error) {
            throw new AuthFailure(400, "CPDAILY_LOCATION_INVALID");
        }
    }

    private static double[] gcj02ToBd09(double lon, double lat) {
        double xPi = Math.PI * 3000.0 / 180.0;
        double z = Math.hypot(lon, lat) + 0.00002 * Math.sin(lat * xPi);
        double theta = Math.atan2(lat, lon) + 0.000003 * Math.cos(lon * xPi);
        return new double[]{z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006};
    }

    private static double[] wgs84ToGcj02(double lon, double lat) {
        if (lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271) return new double[]{lon, lat};
        double a = 6378245.0;
        double ee = 0.00669342162296594323;
        double dLat = transformLat(lon - 105.0, lat - 35.0);
        double dLon = transformLon(lon - 105.0, lat - 35.0);
        double radLat = lat / 180.0 * Math.PI;
        double magic = Math.sin(radLat);
        magic = 1 - ee * magic * magic;
        double sqrtMagic = Math.sqrt(magic);
        dLat = (dLat * 180.0) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
        dLon = (dLon * 180.0) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
        return new double[]{lon + dLon, lat + dLat};
    }

    private static double transformLat(double x, double y) {
        double ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
        ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin(y / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (160.0 * Math.sin(y / 12.0 * Math.PI) + 320 * Math.sin(y * Math.PI / 30.0)) * 2.0 / 3.0;
        return ret;
    }

    private static double transformLon(double x, double y) {
        double ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
        ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin(x / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (150.0 * Math.sin(x / 12.0 * Math.PI) + 300.0 * Math.sin(x / 30.0 * Math.PI)) * 2.0 / 3.0;
        return ret;
    }

    private static Optional<JsonNode> matchingFence(double lon, double lat, JsonNode fences) {
        return stream(fences).filter(fence -> {
            try {
                double centerLon = Double.parseDouble(value(fence, "longitude"));
                double centerLat = Double.parseDouble(value(fence, "latitude"));
                double radius = fence.path("radius").asDouble(0);
                return radius > 0 && Double.isFinite(radius)
                        && haversineMeters(lon, lat, centerLon, centerLat) <= radius;
            } catch (NumberFormatException error) {
                return false;
            }
        }).findFirst();
    }

    private static double haversineMeters(double lon1, double lat1, double lon2, double lat2) {
        double r = 6371004.0;
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = Math.toRadians(lat2 - lat1);
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2)
                + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    private JsonNode checkin(AuthenticatedUser user, Binding binding, Channel channel, String endpoint, Object data) {
        return schoolRead(user, binding, () -> upstream.api(binding.session(), channel.app() + channel.api() + "/" + endpoint,
                channel.app() + channel.page(), data, false));
    }

    private JsonNode leave(AuthenticatedUser user, String path, Object data) {
        var binding = binding(user);
        return schoolRead(user, binding, () -> upstream.leave(binding.session(), path, data));
    }

    private <T> T schoolRead(AuthenticatedUser user, Binding binding, Supplier<T> request) {
        synchronized (binding) {
            requireCurrent(user, binding);
            T result;
            try {
                result = request.get();
            } catch (AuthFailure failure) {
                if (!"CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) throw failure;
                resume(user, binding);
                try {
                    result = request.get();
                } catch (AuthFailure repeated) {
                    throw invalidateIfExpired(user, binding, repeated);
                }
            }
            rememberCookies(user, binding);
            return result;
        }
    }

    /** Reserve the student's one write until its outcome is known, including across app sessions. */
    private <T> T writeOnce(AuthenticatedUser user, Binding binding, Supplier<T> request) {
        return writeOnce(user, binding, reservation -> request.get());
    }

    private <T> T writeOnce(AuthenticatedUser user, Binding binding, java.util.function.Function<Instant, T> request) {
        var key = user.user().studentId();
        var reservation = clock.instant().plus(WRITE_GUARD_TTL);
        if (uncertainWrites.putIfAbsent(key, reservation) != null) throw new AuthFailure(409, "CPDAILY_WRITE_UNKNOWN");
        boolean unknown = false;
        try {
            // Never replay a write, even when the school asks for a new login.
            return request.apply(reservation);
        } catch (AuthFailure failure) {
            unknown = "CPDAILY_WRITE_UNKNOWN".equals(failure.getMessage());
            if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) binding.verification().checkedAt = null;
            throw failure;
        } finally {
            var pending = pendingReceipts.get(key);
            if (!unknown && (pending == null || !reservation.equals(pending.expires()))) {
                uncertainWrites.remove(key, reservation);
            }
        }
    }

    private AuthFailure invalidateIfExpired(AuthenticatedUser user, Binding binding, AuthFailure failure) {
        binding.verification().checkedAt = null;
        if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage()) || "CPDAILY_ACCOUNT_MISMATCH".equals(failure.getMessage())) {
            var generation = binding.verification().generation;
            if (generation != null) store.invalidate(user.id(), generation);
            bindings.remove(user.sessionId(), binding);
        }
        return failure;
    }

    private void bind(AuthenticatedUser user, CpdailyClient.Session session) {
        var verified = clock.instant();
        var generation = store.enabled() ? store.save(user.id(), session, verified) : null;
        var binding = newBinding(session, verified, verified, generation);
        binding.verification().checkedAt = verified;
        bindings.put(user.sessionId(), binding);
    }

    private Binding activeBinding(AuthenticatedUser user) {
        var now = clock.instant();
        if (!store.enabled()) {
            var cached = bindings.get(user.sessionId());
            return cached != null && cached.cachedUntil().isAfter(now) ? cached : null;
        }
        return bindings.compute(user.sessionId(), (sessionId, cached) -> {
            var saved = store.find(user.id());
            if (saved == null) return null;
            if (cached != null && saved.generation().equals(cached.verification().generation) && cached.cachedUntil().isAfter(now)) {
                return cached;
            }
            var session = store.restore(user.id(), saved, now);
            if (session != null) return newBinding(session, saved.verifiedAt(), now, saved.generation());
            store.invalidate(user.id(), saved.generation());
            return null;
        });
    }

    private Binding newBinding(CpdailyClient.Session session, Instant verifiedAt, Instant now, UUID generation) {
        var verification = new Verification();
        verification.generation = generation;
        if (generation != null) verification.snapshot = upstream.exportCookies(session, now);
        return new Binding(session, verifiedAt, now.plus(SESSION_CACHE_TTL), verification,
                new HashMap<>(), ConcurrentHashMap.newKeySet());
    }

    private boolean recent(Binding binding) {
        var checked = binding.verification().checkedAt;
        return checked != null && checked.plus(CHECK_TTL).isAfter(clock.instant());
    }

    private void requireCurrent(AuthenticatedUser user, Binding binding) {
        if (bindings.get(user.sessionId()) != binding) throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
    }

    private void rememberCookies(AuthenticatedUser user, Binding binding) {
        var state = binding.verification();
        if (state.generation == null) return;
        var now = clock.instant();
        var snapshot = upstream.exportCookies(binding.session(), now);
        if (Objects.equals(snapshot, state.snapshot)) return;
        // Serialize publication with activeBinding so concurrent reads keep this device's drafts.
        bindings.computeIfPresent(user.sessionId(), (id, current) -> {
            if (current != binding) return current;
            var next = store.refresh(user.id(), state.generation, snapshot, now);
            if (next == null) return null;
            state.generation = next;
            state.snapshot = snapshot;
            return current;
        });
        requireCurrent(user, binding);
    }

    private void resume(AuthenticatedUser user, Binding binding) {
        try {
            upstream.resume(binding.session(), user.user().studentId());
        } catch (AuthFailure failure) {
            throw invalidateIfExpired(user, binding, failure);
        }
        requireCurrent(user, binding);
        rememberCookies(user, binding);
        binding.verification().checkedAt = clock.instant();
    }

    private Binding checkedBinding(AuthenticatedUser user) {
        var binding = activeBinding(user);
        if (binding == null) return null;
        synchronized (binding) {
            requireCurrent(user, binding);
            if (recent(binding)) return binding;
            try {
                upstream.verifyIdentity(binding.session(), user.user().studentId());
                requireCurrent(user, binding);
                rememberCookies(user, binding);
                binding.verification().checkedAt = clock.instant();
                return binding;
            } catch (AuthFailure failure) {
                if ("CPDAILY_SESSION_REQUIRED".equals(failure.getMessage())) {
                    requireCurrent(user, binding);
                    try {
                        resume(user, binding);
                        return binding;
                    } catch (AuthFailure rejected) {
                        if ("CPDAILY_SESSION_REQUIRED".equals(rejected.getMessage())) return null;
                        throw rejected;
                    }
                }
                if ("CPDAILY_ACCOUNT_MISMATCH".equals(failure.getMessage())) throw invalidateIfExpired(user, binding, failure);
                throw failure;
            }
        }
    }

    private Binding binding(AuthenticatedUser user) {
        var binding = checkedBinding(user);
        if (binding == null) throw new AuthFailure(409, "CPDAILY_SESSION_REQUIRED");
        return binding;
    }

    private void assertWriteKnown(AuthenticatedUser user) {
        if (uncertainWrites.containsKey(user.user().studentId())) throw new AuthFailure(409, "CPDAILY_WRITE_UNKNOWN");
    }

    private static void addCandidate(Map<String, Candidate> candidates, JsonNode row, String role, boolean counselor) {
        var id = value(row, "userWid");
        var name = value(row, "userName");
        if (id.isBlank() || name.isBlank()) return;
        var prev = candidates.get(id);
        var effectiveRole = !role.isBlank() ? role : (prev != null ? prev.approver().role() : "");
        boolean effectiveCounselor = counselor || (prev != null && prev.approver().counselor()) || effectiveRole.contains("辅导员");
        candidates.put(id, new Candidate(value(row, "userId"), new Approver(id, name, effectiveRole, effectiveCounselor)));
    }

    private static LeaveRow leaveRow(JsonNode row) {
        return leaveRow(row, value(row, "recordStatus"));
    }

    private static LeaveRow leaveRow(JsonNode row, String phase) {
        var id = value(row, "id");
        if (!id.matches("[A-Za-z0-9_-]{1,64}")) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        var status = value(row, "status");
        var actualStatus = value(row, "actStatus");
        if (phase.isBlank()) phase = actualStatus;
        if (phase.isBlank() && Set.of("5", "6", "7").contains(status)) phase = status;
        var start = first(row, "startDate", "startTime");
        var actualEnd = value(row, "actEndTime");
        var actualPeriod = "8".equals(actualStatus) && "8".equals(phase) && !start.isBlank() && !actualEnd.isBlank()
                ? start + " 至 " + actualEnd : "";
        return new LeaveRow(id, first(row, "leaveName", "leaveType"), status,
                start, first(row, "endDate", "endTime"), value(row, "leaveReason"),
                first(row, "applyTime", "leaveCreateTime"), actualPeriod, phase);
    }

    private static List<Task> tasks(JsonNode day) {
        return List.of("unSignedTasks", "signedTasks", "leaveTasks", "codeRcvdTasks").stream().flatMap(group ->
                stream(day.path(group)).map(row -> new Task(group, value(row, "signWid"), value(row, "signInstanceWid"),
                        value(row, "taskName"), first(row, "singleTaskBeginTime", "rateTaskBeginTime"),
                        first(row, "singleTaskEndTime", "rateTaskEndTime"), value(row, "signStatus")))).distinct().toList();
    }

    private static Channel channel(String name) {
        return switch (name) {
            case "sign" -> new Channel(SIGN, "/stu/sign", "/stu/mobile/index.html", "getStuSignInfosInOneDay",
                    SIGN + "/stu/obs/getUploadPolicy");
            case "attendance" -> new Channel(ATTENDANCE, "/student/attendance", "/student/mobileStudent/index.html", "getStuAttendacesInOneDay",
                    ATTENDANCE + "/student/attendance/getUploadPolicy");
            case "dorm" -> new Channel(DORM, "/student/attendance", "/student/index.html", "getStuAttendacesInOneDay",
                    DORM + "/student/attendance/getUploadPolicy");
            default -> throw new AuthFailure(400, "INVALID_REQUEST");
        };
    }

    private static JsonNode requiredArray(JsonNode root, String field) {
        var list = root.path(field);
        if (!list.isArray()) throw new AuthFailure(502, "CPDAILY_UPSTREAM");
        return list;
    }

    private static java.util.stream.Stream<JsonNode> stream(JsonNode node) {
        return node.isArray() ? StreamSupport.stream(node.spliterator(), false) : java.util.stream.Stream.empty();
    }

    private static String value(JsonNode row, String key) {
        return row.path(key).asText("");
    }

    private static String first(JsonNode row, String key, String fallback) {
        var value = value(row, key);
        return value.isBlank() ? value(row, fallback) : value;
    }

    private static String strip(String s) {
        return s == null ? "" : s.strip();
    }

    private static boolean flag(JsonNode row, String key) {
        return row.path(key).asBoolean(false) || row.path(key).asInt(0) == 1;
    }
}
