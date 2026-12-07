package dev.austai.backend.secondclassroom.adapter;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.service.SecondClassroomStatus;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.*;
import java.util.function.Function;

/** Strict structural validation with explicit unknown-value preservation. */
@Component
public class SecondClassroomAdapter {
    private static final String ACTIVITY_FIELDS =
            "logo classifyName classifySecondName organizationName address startTime endTime"
                + " enrollStartTime enrollEndTime isAbleEnroll enrollCount peopleLimit gradeLimit"
                + " collegeLimit organizationLimit genderLimit isRecommend isfull limitType"
                + " activityLimitType organizationStatus definedHours joinMemberCount gradeList"
                + " collegeList campusList attachment contact manager attendanceType signWay"
                + " isSubmitWork ranges hoursToCreditRatio longitude latitude organizationList"
                + " enrollMaterial honestLimit signLimit isLeave majorList";

    /**
     * @param n object
     * @return validated object
     */
    public JsonNode object(JsonNode n) {
        if (n == null || !n.isObject()) throw new SecondClassroomFailure(FIELD_INVALID);
        return n;
    }

    /**
     * @param n object
     * @param key field
     * @return nullable text, rejecting wrong types
     */
    public String text(JsonNode n, String key) {
        JsonNode v = n.get(key);
        if (v == null || v.isNull()) return null;
        if (!v.isString()) throw new SecondClassroomFailure(FIELD_INVALID);
        return v.asString();
    }

    /**
     * @param n object
     * @param key field
     * @return required nonblank string
     */
    public String required(JsonNode n, String key) {
        String v = text(object(n), key);
        if (v == null || v.isBlank()) throw new SecondClassroomFailure(FIELD_INVALID);
        return v;
    }

    /**
     * @param n object
     * @param key identifier
     * @return lossless text ID
     */
    public String id(JsonNode n, String key) {
        JsonNode v = object(n).get(key);
        if (v == null || !(v.isString() || v.isIntegralNumber()))
            throw new SecondClassroomFailure(FIELD_INVALID);
        String value = v.isString() ? v.asString() : v.toString();
        if (value.isBlank()) throw new SecondClassroomFailure(FIELD_INVALID);
        return value;
    }

    /**
     * @param n object
     * @param key number
     * @return nullable decimal with no rounding
     */
    public BigDecimal decimal(JsonNode n, String key) {
        JsonNode v = n.get(key);
        if (v == null || v.isNull()) return null;
        if (!v.isNumber()) throw new SecondClassroomFailure(FIELD_INVALID);
        return v.decimalValue();
    }

    /**
     * @param n object
     * @param key integral number
     * @return nullable exact integer
     */
    public Integer integer(JsonNode n, String key) {
        BigDecimal v = decimal(n, key);
        try {
            return v == null ? null : v.intValueExact();
        } catch (ArithmeticException e) {
            throw new SecondClassroomFailure(FIELD_INVALID);
        }
    }

    /**
     * @param n object
     * @param code requested student
     * @return minimum public identity
     */
    public Profile profile(JsonNode n, String code) {
        object(n);
        if (!"10361".equals(id(n, "schoolId"))) throw new SecondClassroomFailure(SCHOOL_MISMATCH);
        if (!code.equals(required(n, "code"))) throw new SecondClassroomFailure(ACCOUNT_MISMATCH);
        id(n, "id");
        return new Profile(
                code,
                required(n, "name"),
                text(n, "collegeName"),
                text(n, "majorName"),
                text(n, "className"),
                integer(n, "grade"),
                n.path("organizationName").isTextual() ? n.path("organizationName").asText() : null,
                optionalDecimal(n.path("credit")));
    }

    private static BigDecimal optionalDecimal(JsonNode node) {
        if (node.isNumber()) return node.decimalValue();
        if (node.isTextual() && node.asText().matches("[0-9]{1,12}(?:\\.[0-9]{1,8})?"))
            return new BigDecimal(node.asText());
        return null;
    }

    /**
     * @param n string-valued source
     * @param key decimal string
     * @return raw value and conversion status
     */
    public DecimalText decimalText(JsonNode n, String key) {
        JsonNode source = n.get(key);
        String raw =
                source == null || source.isNull()
                        ? null
                        : source.isString() ? source.asString() : source.toString();
        if (raw == null) return new DecimalText(null, null, "MISSING");
        if (raw.isBlank()) return new DecimalText(raw, null, "EMPTY");
        try {
            return new DecimalText(raw, new BigDecimal(raw.trim()), "PARSED");
        } catch (NumberFormatException e) {
            return new DecimalText(raw, null, "INVALID");
        }
    }

    /**
     * @param n transcript row
     * @return precise category without inferred qualification
     */
    public TranscriptCategory transcript(JsonNode n) {
        object(n);
        return new TranscriptCategory(
                decimal(n, "minHours"),
                decimal(n, "minScore"),
                text(n, "name"),
                decimalText(n, "rtScore"),
                integer(n, "isQualified"),
                n.get("type"),
                text(n, "classifyName"),
                decimalText(n, "rtHours"));
    }

    /**
     * @param n upstream page
     * @param mapper safe row mapping
     * @param <T> DTO type
     * @return validated page
     */
    public <T> Page<T> page(JsonNode n, Function<JsonNode, T> mapper) {
        object(n);
        var rows = array(n.get("list"), mapper);
        Integer page = integer(n, "pageNum"), size = integer(n, "pageSize");
        BigDecimal total = decimal(n, "total");
        try {
            if (page == null
                    || size == null
                    || total == null
                    || page < 1
                    || size < 0
                    || total.signum() < 0) throw new ArithmeticException();
            return new Page<>(total.longValueExact(), page, size, rows);
        } catch (ArithmeticException e) {
            throw new SecondClassroomFailure(FIELD_INVALID);
        }
    }

    /**
     * @param n array
     * @param mapper row adapter
     * @param <T> DTO type
     * @return immutable list including valid empty lists
     */
    public <T> List<T> array(JsonNode n, Function<JsonNode, T> mapper) {
        if (n == null || !n.isArray()) throw new SecondClassroomFailure(FIELD_INVALID);
        List<T> rows = new ArrayList<>();
        for (var row : n) rows.add(mapper.apply(row));
        return List.copyOf(rows);
    }

    /**
     * @param n activity
     * @return known projection plus unknown field names, never unknown private values
     */
    public Activity activity(JsonNode n) {
        return activity(n, false);
    }

    /**
     * @param n activity payload
     * @param detail whether the full activity endpoint was read successfully
     * @return public projection with documented activity hours
     */
    public Activity activity(JsonNode n, boolean detail) {
        object(n);
        Map<String, JsonNode> fields = new LinkedHashMap<>(select(n, ACTIVITY_FIELDS));
        fields.put("activityPhase", tools.jackson.databind.node.StringNode.valueOf(
                SecondClassroomStatus.lifecycle(n.get("activityStatus"))));
        List<String> unknown = new ArrayList<>();
        Set<String> known =
                new HashSet<>(
                        Arrays.asList(
                                (ACTIVITY_FIELDS + " id name introduce hours credit activityStatus")
                                        .split(" ")));
        for (String key : n.propertyNames()) if (!known.contains(key)) unknown.add(key);
        var hours = decimal(n, "hours");
        var category = n.path("classifyName");
        var credits = hours != null && hours.signum() > 0 && category.isTextual()
                        && !category.asText().isBlank()
                ? List.of(new Credit(null, category.asText(), hours)) : List.<Credit>of();
        var status = !credits.isEmpty() ? CreditStatus.AVAILABLE
                : detail && (hours == null || hours.signum() == 0)
                        ? CreditStatus.NOT_PUBLISHED : CreditStatus.UNAVAILABLE;
        return new Activity(
                id(n, "id"),
                required(n, "name"),
                text(n, "introduce"),
                hours,
                decimal(n, "credit"),
                n.get("activityStatus"),
                Map.copyOf(fields),
                unknown,
                credits,
                status);
    }

    /**
     * @param n organization
     * @return ID-preserving row without deduplication
     */
    public Organization organization(JsonNode n) {
        object(n);
        return new Organization(
                id(n, "id"),
                required(n, "name"),
                n.get("nature"),
                text(n, "natureName"),
                n.get("level"));
    }

    /**
     * @param n ranking row
     * @param ownCode verified current account
     * @return minimized rank with peer code masked
     */
    public Rank rank(JsonNode n, String ownCode) {
        object(n);
        String code = required(n, "code");
        String masked =
                code.equals(ownCode)
                        ? code
                        : (code.length() > 4
                                ? code.substring(0, 2) + "****" + code.substring(code.length() - 2)
                                : "****");
        return new Rank(
                decimal(n, "rownum"),
                decimal(n, "score"),
                decimal(n, "hours"),
                masked,
                text(n, "name"),
                text(n, "className"),
                text(n, "majorName"));
    }

    /**
     * @param n object
     * @param names allowlist
     * @return only known business fields, preserving raw types
     */
    public Map<String, JsonNode> select(JsonNode n, String names) {
        object(n);
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String key : names.split(" ")) if (n.has(key)) out.put(key, n.get(key));
        return Collections.unmodifiableMap(out);
    }

    /**
     * @param settings decimal data
     * @param unit dictionary object or array
     * @return school configuration without inferred calculations
     */
    public SchoolConfig config(JsonNode settings, JsonNode unit) {
        String keys =
                "activityApplyNumberLimit decimalPlaces compulsoryName electiveName hourUnit"
                        + " hourUnitShow scoreReportModel waysConvert name id logo status";
        List<Map<String, JsonNode>> units =
                unit.isArray()
                        ? array(unit, n -> select(n, "des name id"))
                        : List.of(select(unit, "des name id"));
        return new SchoolConfig(select(settings, keys), units);
    }
}
