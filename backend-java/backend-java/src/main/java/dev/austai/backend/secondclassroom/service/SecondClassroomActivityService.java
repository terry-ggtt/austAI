package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.client.SecondClassroomOperation.*;
import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.client.*;
import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.Activity;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.repository.SecondClassroomOperationRepository;

import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.*;

/** Side effects are explicit, never retried, and followed by a separate participant-state read. */
@Service
public class SecondClassroomActivityService {
    public record Command(
            UUID requestId, boolean confirmed, List<JsonNode> personMaterial, String applyInfo) {}

    public record Result(
            String submission,
            Map<String, JsonNode> acknowledgement,
            Map<String, JsonNode> participant,
            String refreshError) {}

    private record VerifiedEnrollment(Activity activity, Map<String, JsonNode> student) {}

    private final SecondClassroomSessionService sessions;
    private final SecondClassroomHttpClient http;
    private final SecondClassroomAdapter adapter;
    private final SecondClassroomOperationRepository operations;
    private final SecondClassroomReadService reads;
    private final SecondClassroomEligibility eligibility;

    /**
     * @param sessions identity and credentials @param http transport @param adapter
     *     projections @param operations durable deduplication @param reads personalized activity list
     *     @param eligibility shared personal eligibility decisions
     */
    public SecondClassroomActivityService(
            SecondClassroomSessionService sessions,
            SecondClassroomHttpClient http,
            SecondClassroomAdapter adapter,
            SecondClassroomOperationRepository operations,
            SecondClassroomReadService reads,
            SecondClassroomEligibility eligibility) {
        this.sessions = sessions;
        this.http = http;
        this.adapter = adapter;
        this.operations = operations;
        this.reads = reads;
        this.eligibility = eligibility;
    }

    /**
     * @param id target activity @return conditions and explicit unknowns for user review
     */
    public Map<String, Object> preflight(long id) {
        if (id < 1) throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        return sessions.execute(
                row,
                token -> {
                    var verified = verifiedEnrollment(id, token, row.studentCode());
                    String campusNotice = campusWarning(verified.activity(), verified.student());
                    return Map.of(
                            "requestId", UUID.randomUUID().toString(),
                            "activity",
                            verified.activity(),
                            "student",
                            verified.student(),
                            "qualification",
                            "ELIGIBLE",
                            "notice",
                            "已核验报名资格和名额。提交时将重新核验，最终报名状态以平台记录为准。"
                                    + (campusNotice.isEmpty() ? "" : "\n" + campusNotice));
                });
    }

    /** Build an explicit Huainan/Hefei campus location reminder before confirming enrollment. */
    private static String campusWarning(Activity activity, Map<String, JsonNode> student) {
        var fields = activity.fields();
        String address = fields.get("address") != null && fields.get("address").isString()
                ? fields.get("address").asString().strip() : "";
        String org = fields.get("organizationName") != null && fields.get("organizationName").isString()
                ? fields.get("organizationName").asString().strip() : "";
        StringBuilder campusListText = new StringBuilder();
        var campusList = fields.get("campusList");
        if (campusList != null && campusList.isArray()) {
            for (var item : campusList) {
                var name = item.get("name");
                if (name != null && name.isString()) campusListText.append(name.asString()).append(' ');
            }
        }
        if (address.matches("^(线上|网络|云端|线上活动|线上开展|无需到场)$")
                || address.contains("腾讯会议") || address.contains("钉钉会议")) {
            return "活动形式：线上活动（淮南、合肥两校区均可参加）。";
        }
        String combined = campusListText + " " + address + " " + activity.name() + " " + org;
        boolean hefei = combined.matches("(?s).*(合肥|高研院|高等研究院|长丰|双凤|产教融合).*");
        boolean huainan = (campusListText + " " + address + " " + activity.name()).matches(
                "(?s).*(淮南|山南|校本部|本部|明理|博学|厚德|秉心|宁远|润德|崇礼|求本|至诚|笃行|弘毅|慎思|明德|义苑|仁苑|礼苑|智苑|信苑|舜耕|信勇).*");
        String studentCampus = student.get("campusName") != null && student.get("campusName").isString()
                ? student.get("campusName").asString().strip() : "";
        if (hefei && !huainan) {
            boolean mismatch = studentCampus.contains("淮南") || studentCampus.contains("本部") || studentCampus.contains("山南");
            return (mismatch ? "【异地跨校区警告】你的账号所属为「" + studentCampus + "」，而" : "【合肥校区提醒】")
                    + "本活动位于合肥校区（" + (address.isEmpty() ? "线下" : address)
                    + "）。淮南与合肥两校区异地，报名后若无法到场签到可能影响诚信记录，请务必确认所在校区！";
        }
        if (huainan && !hefei) {
            boolean mismatch = studentCampus.contains("合肥");
            return (mismatch ? "【异地跨校区警告】你的账号所属为「" + studentCampus + "」，而" : "活动校区：")
                    + "淮南校区（" + (address.isEmpty() ? "线下" : address)
                    + "）。合肥校区同学请留意异地距离，避免误报。";
        }
        if (!address.isEmpty()) {
            return "活动地点：" + address + "（未明确标注淮南或合肥校区，请结合主办单位核实所在校区后再报名）。";
        }
        return "";
    }

    /**
     * @param id target activity
     * @param token current server-only school credential
     * @param studentCode expected school identity for the bound application user
     * @return fresh detail and the existing minimal student projection after all conditions are confirmed
     */
    private VerifiedEnrollment verifiedEnrollment(long id, String token, String studentCode) {
        var detail = adapter.activity(http.request(DETAIL, Map.of("id", id), token), true);
        if (!detail.id().equals(Long.toString(id))) throw new SecondClassroomFailure(FIELD_INVALID);
        var student = http.request(PROFILE, Map.of(), token);
        var profile = adapter.profile(student, studentCode);
        if (eligibility.participation(token).contains(detail.id()))
            throw new SecondClassroomFailure(ALREADY_PARTICIPATING);
        var page = reads.activityPage(Map.of("search", detail.name(), "pageSize", "40"), token);
        var current = page.list().stream().filter(a -> a.id().equals(detail.id())).findFirst()
                .orElseThrow(() -> new SecondClassroomFailure(QUALIFICATION_UNVERIFIED));
        var decision = SecondClassroomEligibility.evaluate(current, detail, profile, false, Instant.now());
        if (decision.canEnroll())
            return new VerifiedEnrollment(detail, adapter.select(student, "grade gender collegeName campusName credit"));
        var reasons = decision.reasons();
        if (reasons.contains("FULL")) throw new SecondClassroomFailure(ACTIVITY_FULL);
        if (reasons.contains("MATERIAL_REQUIRED") || reasons.contains("MATERIAL_UNVERIFIED"))
            throw new SecondClassroomFailure(MATERIAL_UNVERIFIED);
        if (reasons.contains("STARTED_OR_ENDED") || reasons.contains("DEADLINE_PASSED") || reasons.contains("NOT_STARTED"))
            throw new SecondClassroomFailure(ENROLLMENT_CLOSED);
        throw new SecondClassroomFailure(decision.excluded() ? INELIGIBLE : QUALIFICATION_UNVERIFIED);
    }

    /**
     * @param id activity @param command explicit confirmation and request ID @param cancel selects
     *     captured cancellation endpoint @return acknowledgement separate from final state; unknown
     *     submissions must not be retried
     */
    public Result submit(long id, Command command, boolean cancel) {
        if (id < 1 || command == null || command.requestId() == null)
            throw new SecondClassroomFailure(INVALID_INPUT);
        if (!command.confirmed()) throw new SecondClassroomFailure(CONFIRMATION_REQUIRED);
        if (cancel && (command.applyInfo() == null || command.applyInfo().isBlank() || command.applyInfo().strip().length() > 500))
            throw new SecondClassroomFailure(INVALID_INPUT);
        if (!cancel && (command.personMaterial() == null || !command.personMaterial().isEmpty()))
            throw new SecondClassroomFailure(MATERIAL_UNVERIFIED);
        var row = sessions.require();
        return sessions.execute(
                row,
                token -> {
                    if (cancel) {
                        adapter.profile(http.request(PROFILE, Map.of(), token), row.studentCode());
                        if (!eligibility.participation(token).contains(Long.toString(id)))
                            throw new SecondClassroomFailure(NOT_PARTICIPATING);
                        adapter.object(http.request(PARTICIPANT, Map.of("id", id), token));
                    } else verifiedEnrollment(id, token, row.studentCode());
                    var op = cancel ? CANCEL : ENROLL;
                    operations.reserve(row.userId(), command.requestId(), id, op.name());
                    JsonNode acknowledgement;
                    try {
                        acknowledgement =
                                http.request(
                                        op,
                                        cancel
                                                ? Map.of("id", id, "applyInfo", command.applyInfo().strip())
                                                : Map.of("id", id, "personMaterial", List.of()),
                                        token);
                    } catch (SecondClassroomFailure ex) {
                        boolean rejected =
                                Set.of(
                                                BUSINESS,
                                                UNAUTHORIZED,
                                                FORBIDDEN,
                                                RATE_LIMITED,
                                                DISABLED,
                                                NOT_BOUND)
                                        .contains(ex.kind());
                        operations.finish(
                                row.userId(),
                                command.requestId(),
                                rejected ? "REJECTED" : "UNKNOWN");
                        if (rejected) throw ex;
                        return new Result("UNKNOWN", Map.of(), null, ex.getMessage());
                    }
                    operations.finish(row.userId(), command.requestId(), "ACKNOWLEDGED");
                    Map<String, JsonNode> ack =
                            cancel ? Map.of() : adapter.select(acknowledgement, "applyStatus");
                    try {
                        return new Result(
                                "ACKNOWLEDGED",
                                ack,
                                adapter.select(
                                        http.request(PARTICIPANT, Map.of("id", id), token),
                                        SecondClassroomMemberService.PARTICIPANT_FIELDS),
                                null);
                    } catch (SecondClassroomFailure ex) {
                        if (ex.kind() == UNAUTHORIZED) sessions.invalidate(row);
                        return new Result("ACKNOWLEDGED", ack, null, ex.getMessage());
                    }
                });
    }
}
