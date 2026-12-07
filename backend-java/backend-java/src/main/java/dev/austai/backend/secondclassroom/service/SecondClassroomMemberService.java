package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.client.SecondClassroomOperation.*;
import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.client.*;
import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.Page;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;

import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;

import java.util.*;

/** Current-user reads; unknown enums and absent/null/empty values remain distinct. */
@Service
public class SecondClassroomMemberService {
    public static final Map<String, String> CATEGORIES =
            Map.of(
                    "all",
                    "1,3,4,5,6,7,8,9,10,11,12",
                    "pending",
                    "4",
                    "enrolling",
                    "5",
                    "upcoming",
                    "6",
                    "ongoing",
                    "7",
                    "ended",
                    "8,9,10,11,12");
    public static final String PARTICIPANT_FIELDS =
            "id name status applyStatus cancelStatus hours isSigner isLeave signInCount signOutCount signSwitch"
                + " isPostHomework isAppraise grantHours applyRejectReason cancelAuditRemark"
                + " reportRejectReason attachment activityExampleId signType organizationStatus";
    private final SecondClassroomSessionService sessions;
    private final SecondClassroomHttpClient http;
    private final SecondClassroomAdapter adapter;
    private final SecondClassroomEligibility eligibility;

    /**
     * @param sessions current identity @param http protocol @param adapter explicit projections
     */
    public SecondClassroomMemberService(
            SecondClassroomSessionService sessions,
            SecondClassroomHttpClient http,
            SecondClassroomAdapter adapter, SecondClassroomEligibility eligibility) {
        this.sessions = sessions;
        this.http = http;
        this.adapter = adapter;
        this.eligibility = eligibility;
    }

    /**
     * @param operation fixed read @param params captured fields @return authenticated data
     */
    public JsonNode read(SecondClassroomOperation operation, Map<String, ?> params) {
        if (operation == LOGIN || operation == ENROLL || operation == CANCEL)
            throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        return sessions.execute(row, token -> http.request(operation, params, token));
    }

    /**
     * @param page one-based page @param size bounded size @return upstream pagination
     */
    public Map<String, Object> pagination(int page, int size) {
        if (page < 1 || size < 1 || size > 100) throw new SecondClassroomFailure(INVALID_INPUT);
        return new LinkedHashMap<>(Map.of("pageNum", page, "pageSize", size));
    }

    /**
     * @param n page envelope @param page requested page @param size requested size @param fields
     *     allowlist @return validated page; absent page metadata uses request values
     */
    public Page<Map<String, JsonNode>> page(JsonNode n, int page, int size, String fields) {
        adapter.object(n);
        var total = adapter.decimal(n, "total");
        if (total == null || total.signum() < 0) throw new SecondClassroomFailure(FIELD_INVALID);
        try {
            if ((n.has("pageNum")
                            && (adapter.integer(n, "pageNum") == null
                                    || adapter.integer(n, "pageNum") < 1))
                    || (n.has("pageSize")
                            && (adapter.integer(n, "pageSize") == null
                                    || adapter.integer(n, "pageSize") < 0)))
                throw new SecondClassroomFailure(FIELD_INVALID);
            return new Page<>(
                    total.longValueExact(),
                    n.has("pageNum") ? Objects.requireNonNull(adapter.integer(n, "pageNum")) : page,
                    n.has("pageSize")
                            ? Objects.requireNonNull(adapter.integer(n, "pageSize"))
                            : size,
                    adapter.array(n.get("list"), row -> adapter.select(row, fields)));
        } catch (ArithmeticException | NullPointerException ex) {
            throw new SecondClassroomFailure(FIELD_INVALID);
        }
    }

    /**
     * @param page requested page @param size page size @param category centralized filter or
     *     cancelled @return own activities without inferred cancellation semantics
     */
    public Page<Map<String, JsonNode>> mine(int page, int size, String category) {
        var params = pagination(page, size);
        params.put("applyStatus", "");
        if (!category.equals("cancelled")) {
            if (!CATEGORIES.containsKey(category)) throw new SecondClassroomFailure(INVALID_INPUT);
            params.put("status", CATEGORIES.get(category));
            params.put("queryType", "");
        }
        var result = page(
                read(MY_ACTIVITIES, params),
                page,
                size,
                "id name classifyName organizationName startTime endTime address hours grantHours"
                        + " applyStatus status cancelStatus isSigner isPostHomework isAppraise"
                        + " isRemindAudit auditRejectReason applyRejectReason cancelAuditRemark"
                        + " reportRejectReason manager applyId");
        if (category.equals("cancelled")) return result;
        return new Page<>(result.total(), result.pageNum(), result.pageSize(),
                result.list().stream().map(record -> SecondClassroomStatus.participation(record, true)).toList());
    }

    /**
     * @param id activity ID @return distinct participant state
     */
    public Map<String, JsonNode> participant(long id) {
        if (id < 1) throw new SecondClassroomFailure(INVALID_INPUT);
        var owner = sessions.require();
        return sessions.execute(owner, token -> {
            var row = eligibility.participationRecords(token, Long.toString(id)).get(Long.toString(id));
            if (row == null) return SecondClassroomStatus.participation(Map.of(), false);
            var detail = new LinkedHashMap<>(adapter.select(http.request(PARTICIPANT, Map.of("id", id), token),
                    PARTICIPANT_FIELDS));
            detail.putAll(adapter.select(row, "status applyStatus cancelStatus grantHours"));
            return SecondClassroomStatus.participation(detail, true);
        });
    }

    /**
     * @return own credit and dynamic rules; blacklist membership cannot be inferred from rules
     */
    public Map<String, Object> integrity() {
        return Map.of(
                "profile",
                adapter.select(
                        read(PROFILE, Map.of()),
                        "credit hours score gender grade collegeName campusName"),
                "rules",
                adapter.array(
                        read(CREDIT_RULES, Map.of()),
                        n ->
                                adapter.select(
                                        n,
                                        "id grade minScore maxScore minViolateNumber"
                                                + " maxViolateNumber")),
                "blacklistRules",
                adapter.array(
                        read(UNIT, Map.of("fieldType", "blackList")),
                        n -> adapter.select(n, "des name id")),
                "blacklistStatus",
                "UNVERIFIED");
    }

    /**
     * @param page requested page @param size size @param search captured searchName @return appeal
     *     records with no invented row schema
     */
    public Page<Map<String, JsonNode>> appeals(int page, int size, String search) {
        var p = pagination(page, size);
        if (search.length() > 512) throw new SecondClassroomFailure(INVALID_INPUT);
        p.put("searchName", search);
        // Do not silently replace nonempty records with empty projections.
        var n = read(APPEALS, p);
        if (!n.path("list").isArray()) throw new SecondClassroomFailure(FIELD_INVALID);
        if (!n.path("list").isEmpty())
            throw new SecondClassroomFailure(FIELD_INVALID, "申诉记录已返回，但非空记录字段尚待抓包确认；请在学校官方平台查看。");
        return page(n, page, size, "");
    }

    /**
     * @param page requested page @param size size @return notices sorted within the received page
     *     only
     */
    public Page<Map<String, JsonNode>> notices(int page, int size) {
        var result =
                page(
                        read(NOTICES, pagination(page, size)),
                        page,
                        size,
                        "id type typeName subType subTypeName content ctime isRead showDelete"
                                + " extras");
        var rows = new ArrayList<>(result.list());
        rows.sort(Comparator.comparingLong(SecondClassroomMemberService::noticeTime).reversed());
        return new Page<>(result.total(), result.pageNum(), result.pageSize(), rows);
    }

    /**
     * @param row notice @return sortable timestamp; unknown formats remain at end
     */
    private static long noticeTime(Map<String, JsonNode> row) {
        var n = row.get("ctime");
        return n != null && n.isIntegralNumber() ? n.longValue() : Long.MIN_VALUE;
    }

    /**
     * @return unread count with strict structural validation
     */
    public Map<String, JsonNode> unread() {
        var n = read(UNREAD, Map.of());
        var count = adapter.integer(n, "unReadCount");
        if (count == null || count < 0) throw new SecondClassroomFailure(FIELD_INVALID);
        return adapter.select(n, "unReadCount");
    }

    /**
     * @return raw documented feature switches
     */
    public Map<String, JsonNode> modules() {
        return adapter.select(
                read(MODULES, Map.of()), "historyActivity interlocution sport coordination");
    }

    /**
     * @return captured template array; no dynamic form assumptions
     */
    public List<Map<String, JsonNode>> templates() {
        return adapter.array(read(FLOW_TEMPLATES, Map.of()), n -> adapter.select(n, "id"));
    }
}
