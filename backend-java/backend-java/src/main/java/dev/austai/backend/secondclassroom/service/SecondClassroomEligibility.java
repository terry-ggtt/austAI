package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.client.SecondClassroomOperation.MY_ACTIVITIES;
import static dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.client.SecondClassroomReadClient;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import java.time.Instant;
import java.util.*;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** Shared decision for assistant recommendations and fresh enrollment checks. */
@Component
public class SecondClassroomEligibility {
    private final SecondClassroomReadClient client;

    /** @param client fixed school read operations */
    public SecondClassroomEligibility(SecondClassroomReadClient client) {
        this.client = client;
    }

    /**
     * @param token current school credential
     * @return complete participation index; throws if bounded pages cannot prove completeness
     */
    public Set<String> participation(String token) {
        return participationRecords(token, null).keySet();
    }

    Map<String, JsonNode> participationRecords(String token, String target) {
        Map<String, JsonNode> records = new LinkedHashMap<>();
        Long expected = null;
        for (int page = 1; page <= 10; page++) {
            var data = client.read(MY_ACTIVITIES, Map.of("pageNum", page, "pageSize", 100,
                    "applyStatus", "", "status", SecondClassroomMemberService.CATEGORIES.get("all"),
                    "queryType", ""), token);
            var total = data.path("total");
            var list = data.path("list");
            if (!total.isIntegralNumber() || !total.canConvertToLong() || total.longValue() < 0 || !list.isArray()
                    || data.has("pageNum") && data.path("pageNum").asInt(-1) != page
                    || expected != null && expected != total.longValue())
                throw new SecondClassroomFailure(ENROLLMENT_STATUS_UNVERIFIED);
            expected = total.longValue();
            for (var item : list) {
                String id = item.path("id").asText();
                if (!id.matches("[1-9][0-9]{0,18}") || records.putIfAbsent(id, item) != null)
                    throw new SecondClassroomFailure(ENROLLMENT_STATUS_UNVERIFIED);
            }
            if (records.size() > expected) break;
            if (records.size() == expected || target != null && records.containsKey(target)) return Map.copyOf(records);
            if (list.isEmpty()) break;
        }
        throw new SecondClassroomFailure(ENROLLMENT_STATUS_UNVERIFIED);
    }

    /**
     * @param list personalized activity list row with the platform eligibility flag
     * @param detail optional fresh detail, used to corroborate restrictions and current conditions
     * @param profile optional identity verified by the caller against the bound account
     * @param participating whether a record exists, or null if the participation index is incomplete
     * @param now decision time
     * @return evidence-based qualification and separate enrollment window/availability
     */
    public static Eligibility evaluate(Activity list, Activity detail, Profile profile, Boolean participating, Instant now) {
        var fields = new HashMap<>(list.fields());
        if (detail != null) fields.putAll(detail.fields());
        Set<String> reasons = new LinkedHashSet<>();
        Set<String> unknown = new LinkedHashSet<>();
        Set<String> restrictions = new LinkedHashSet<>();
        EnrollmentWindow window = window(fields, now, reasons, unknown);
        var allowed = list.fields().get("isAbleEnroll");
        var detailAllowed = detail == null ? null : detail.fields().get("isAbleEnroll");
        boolean platformAllows = allowed != null && (allowed.isBoolean() && allowed.booleanValue() || number(allowed, 1));
        boolean platformDenies = denies(allowed) || denies(detailAllowed);
        boolean restrictionUnknown = false;
        if (detail != null && profile != null) {
            restrictionUnknown |= restriction(fields, "collegeList", profile.collegeName(), "COLLEGE", restrictions);
            restrictionUnknown |= restriction(fields, "majorList", profile.majorName(), "MAJOR", restrictions);
            restrictionUnknown |= restriction(fields, "gradeList", profile.grade() == null ? null : profile.grade().toString(),
                    "GRADE", restrictions);
            restrictionUnknown |= restriction(fields, "organizationList", profile.organizationName(),
                    "ORGANIZATION", restrictions);
            var threshold = fields.get("honestLimit");
            if (hasConstraint(threshold)) {
                try {
                    var minimum = new java.math.BigDecimal(threshold.asText());
                    if (minimum.signum() > 0) {
                        if (profile.conductCredit() == null) restrictionUnknown = true;
                        else if (profile.conductCredit().compareTo(minimum) < 0) restrictions.add("CONDUCT_CREDIT_MISMATCH");
                    }
                } catch (NumberFormatException ex) {
                    restrictionUnknown = true;
                }
            }
            restrictionUnknown |= hasConstraint(fields.get("genderLimit"))
                    || unresolvedIdRestriction(fields, "gradeLimit", "gradeList")
                    || unresolvedIdRestriction(fields, "collegeLimit", "collegeList")
                    || unresolvedIdRestriction(fields, "organizationLimit", "organizationList");
        }
        var state = detail != null && detail.activityStatus() != null ? detail.activityStatus() : list.activityStatus();
        var ends = stamp(fields.get("endTime"));
        var starts = stamp(fields.get("startTime"));
        if (starts != null && !now.isBefore(starts) || ends != null && !now.isBefore(ends)
                || Set.of("ONGOING", "ENDED").contains(SecondClassroomStatus.lifecycle(state))
                || Set.of("ONGOING", "ENDED").contains(SecondClassroomStatus.lifecycle(list.activityStatus())))
            reasons.add("STARTED_OR_ENDED");
        else if (window == EnrollmentWindow.OPEN && (!number(state, 5)
                || list.activityStatus() != null && !number(list.activityStatus(), 5)))
            unknown.add("ACTIVITY_STATUS_UNVERIFIED");

        var full = fields.get("isfull");
        var limit = fields.get("peopleLimit");
        var count = fields.getOrDefault("joinMemberCount", fields.get("enrollCount"));
        if (full(fields) || full(list.fields()))
            reasons.add("FULL");
        else if (!(number(full, 2) || full != null && full.isBoolean()
                || limit != null && limit.isNumber() && limit.decimalValue().signum() > 0
                    && count != null && count.isNumber() && count.decimalValue().signum() >= 0))
            unknown.add("CAPACITY_UNVERIFIED");

        if (Boolean.TRUE.equals(participating)) reasons.add("ALREADY_ENROLLED");
        else if (participating == null) unknown.add("PARTICIPATION_UNVERIFIED");
        if (detail != null) {
            var material = fields.get("enrollMaterial");
            if (material != null && (material.isArray() && !material.isEmpty()
                    || material.isIntegralNumber() && material.asInt() > 0)) reasons.add("MATERIAL_REQUIRED");
            else if (!materialFree(material)) unknown.add("MATERIAL_UNVERIFIED");
        }
        boolean platformRestricted = platformDenies && reasons.isEmpty() && window == EnrollmentWindow.OPEN;
        Qualification qualification = !restrictions.isEmpty() || platformRestricted ? Qualification.INELIGIBLE
                : platformAllows && !platformDenies && !restrictionUnknown ? Qualification.ELIGIBLE : Qualification.UNKNOWN;
        reasons.addAll(restrictions);
        if (platformDenies && restrictions.isEmpty() && reasons.isEmpty()) reasons.add("PLATFORM_RESTRICTED");
        if (qualification == Qualification.UNKNOWN && !platformDenies) unknown.add("QUALIFICATION_UNVERIFIED");
        if (detail != null && window == EnrollmentWindow.OPEN) {
            var original = window(list.fields(), now, reasons, new HashSet<>());
            if (original == EnrollmentWindow.CLOSED || original == EnrollmentWindow.NOT_STARTED) window = original;
        }
        boolean excluded = !reasons.isEmpty();
        if (!excluded) reasons.addAll(unknown);
        return new Eligibility(qualification, window, !excluded && unknown.isEmpty(), excluded, List.copyOf(reasons));
    }

    /**
     * @param material observed detail flag or empty requirements array
     * @return whether no enrollment material is needed
     */
    static boolean materialFree(JsonNode material) {
        return number(material, 0) || material != null && material.isArray() && material.isEmpty();
    }

    /** @param value platform qualification marker @return explicit boolean or numeric denial */
    private static boolean denies(JsonNode value) {
        return number(value, 0) || value != null && value.isBoolean() && !value.booleanValue();
    }

    private static boolean hasConstraint(JsonNode value) {
        if (value == null || value.isNull()) return false;
        if (value.isNumber()) return value.decimalValue().signum() != 0;
        return !value.isTextual() || !value.asText().strip().matches("(?:0(?:\\.0+)?)?");
    }

    private static boolean unresolvedIdRestriction(Map<String, JsonNode> fields, String idKey, String nameKey) {
        var names = fields.get(nameKey);
        return hasConstraint(fields.get(idKey)) && (names == null || names.isNull() || names.isEmpty());
    }

    /** @param fields one consistent source row @return whether capacity is explicitly exhausted */
    private static boolean full(Map<String, JsonNode> fields) {
        var flag = fields.get("isfull");
        var limit = fields.get("peopleLimit");
        var count = fields.getOrDefault("joinMemberCount", fields.get("enrollCount"));
        return number(flag, 1) || flag != null && flag.isBoolean() && flag.booleanValue()
                || limit != null && limit.isNumber() && limit.decimalValue().signum() > 0
                && count != null && count.isNumber() && count.decimalValue().compareTo(limit.decimalValue()) >= 0;
    }

    /**
     * @param fields latest activity timestamps
     * @param now decision time
     * @param reasons confirmed exclusions to update
     * @param unknown unverified conditions to update
     * @return window independent of identity, capacity and participation
     */
    private static EnrollmentWindow window(Map<String, JsonNode> fields, Instant now, Set<String> reasons, Set<String> unknown) {
        var start = stamp(fields.get("enrollStartTime"));
        var end = stamp(fields.get("enrollEndTime"));
        if (start != null && end != null && !start.isBefore(end)) {
            unknown.add("WINDOW_UNVERIFIED");
            return EnrollmentWindow.UNKNOWN;
        }
        if (end != null && !now.isBefore(end)) {
            reasons.add("DEADLINE_PASSED");
            return EnrollmentWindow.CLOSED;
        }
        if (start != null && now.isBefore(start)) {
            reasons.add("NOT_STARTED");
            return EnrollmentWindow.NOT_STARTED;
        }
        if (start != null && end != null) return EnrollmentWindow.OPEN;
        unknown.add("WINDOW_UNVERIFIED");
        return EnrollmentWindow.UNKNOWN;
    }

    /**
     * @param fields current detail
     * @param key field containing name objects
     * @param identity exact identity attribute from the bound profile
     * @param code exclusion reason
     * @param reasons confirmed reasons to update
     * @return whether a supplied restriction cannot be interpreted
     */
    private static boolean restriction(Map<String, JsonNode> fields, String key, String identity, String code,
            Set<String> reasons) {
        var values = fields.get(key);
        if (values == null || values.isNull() || values.isArray() && values.isEmpty()) return false;
        if (!values.isArray() || identity == null || identity.isBlank()) return true;
        boolean invalid = false;
        for (var item : values) {
            var name = item.path("name");
            if (!name.isTextual() || name.asText().isBlank()) invalid = true;
            else if (name.asText().strip().equals(identity.strip())
                    || code.equals("GRADE") && name.asText().strip().equals(identity.strip() + "级")) return false;
            else if (code.equals("GRADE") && !name.asText().strip().matches("[12][0-9]{3}级?")) invalid = true;
        }
        if (!invalid) reasons.add(code);
        return invalid;
    }

    /** @param value raw platform time @return verified epoch-millisecond instant or null */
    static Instant stamp(JsonNode value) {
        return value != null && value.isIntegralNumber() && value.canConvertToLong()
                && value.longValue() > 0 && value.longValue() < 4_102_444_800_001L
                ? Instant.ofEpochMilli(value.longValue()) : null;
    }

    /** @param value raw enum @param expected evidenced numeric value @return exact match */
    private static boolean number(JsonNode value, int expected) {
        return value != null && value.isIntegralNumber() && value.canConvertToInt() && value.intValue() == expected;
    }
}
