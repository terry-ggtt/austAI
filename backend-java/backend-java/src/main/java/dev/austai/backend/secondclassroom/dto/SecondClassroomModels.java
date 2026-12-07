package dev.austai.backend.secondclassroom.dto;

import jakarta.validation.constraints.*;

import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** Allowlisted public projections; WebSession is the explicit sensitive official-browser handoff exception. */
public final class SecondClassroomModels {
    public record LoginRequest(
            @NotBlank @Size(max = 64) String studentCode,
            @NotBlank @Size(max = 512) String password) {
        /**
         * @return credential-free diagnostic
         */
        @Override
        public String toString() {
            return "LoginRequest[REDACTED]";
        }
    }

    public record Profile(
            String studentCode,
            String name,
            String collegeName,
            String majorName,
            String className,
            Integer grade,
            String organizationName,
            BigDecimal conductCredit) {
        public Profile(String studentCode, String name, String collegeName, String majorName, String className,
                Integer grade) {
            this(studentCode, name, collegeName, majorName, className, grade, null, null);
        }
    }

    public record LoginResponse(Profile user, boolean authenticated) {}

    public record WebSessionRequest(@AssertTrue boolean confirmed) {}

    /** Explicit current-user handoff to the official in-app browser; never log this value. */
    public record WebSession(String url, Map<String, String> storage) {
        /** @return redacted diagnostic, excluding transient school credentials */
        @Override public String toString() { return "WebSession[REDACTED]"; }
    }


    public record Page<T>(long total, int pageNum, int pageSize, List<T> list) {}

    public record Activity(
            String id,
            String name,
            String introduce,
            BigDecimal hours,
            BigDecimal credit,
            JsonNode activityStatus,
            Map<String, JsonNode> fields,
            List<String> unmappedFields,
            List<Credit> credits,
            CreditStatus creditStatus) {}

    public record Credit(String categoryId, String category, BigDecimal hours) {}

    public enum CreditStatus { AVAILABLE, NOT_PUBLISHED, UNAVAILABLE }
    public enum Qualification { ELIGIBLE, INELIGIBLE, UNKNOWN }
    public enum EnrollmentWindow { OPEN, NOT_STARTED, CLOSED, UNKNOWN }
    public enum QueryStatus { SUCCESS, PARTIAL, FAILED }
    public enum ActivityMode { ELIGIBLE, ALL, EXCLUDED }

    public record Eligibility(Qualification qualification, EnrollmentWindow enrollmentWindow,
            boolean canEnroll, boolean excluded, List<String> reasons) {}

    public record EvaluatedActivity(Activity activity, Eligibility eligibility) {}

    public record ActivityQuery(long sourceTotal, int totalCount, int eligibleCount,
            List<EvaluatedActivity> eligibleActivities, int excludedCount, int unknownCount,
            Map<String, Integer> exclusionSummary, QueryStatus queryStatus, Instant evaluatedAt,
            ActivityMode mode, List<EvaluatedActivity> otherActivities, List<String> issues, int scannedCount, Integer nextPage) {}

    public record Organization(
            String id, String name, JsonNode nature, String natureName, JsonNode level) {}

    public record DecimalText(String raw, BigDecimal value, String status) {}

    public record TranscriptCategory(
            BigDecimal minHours,
            BigDecimal minScore,
            String name,
            DecimalText rtScore,
            Integer isQualified,
            JsonNode type,
            String classifyName,
            DecimalText rtHours) {}

    public record Rank(
            BigDecimal rownum,
            BigDecimal score,
            BigDecimal hours,
            String studentCode,
            String name,
            String className,
            String majorName) {}

    public record SchoolConfig(
            Map<String, JsonNode> settings, List<Map<String, JsonNode>> scoreUnits) {}
}
