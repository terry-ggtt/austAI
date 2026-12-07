package dev.austai.backend.notice;

import jakarta.validation.Valid;
import dev.austai.backend.college.CollegeResponse;
import tools.jackson.databind.JsonNode;
import jakarta.validation.constraints.*;

import java.time.*;
import java.util.List;

/** Wire DTOs; text content is displayed as text, never trusted HTML. */
public final class NoticeDtos {
    public record Attachment(
            @Size(max = 1000) String name, @NotBlank @Size(max = 2000) String url) {}

    public record Item(
            @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{1,80}") String sourceCode,
            @Size(max = 250) String verifiedIdentity,
            @NotBlank @Size(max = 1000) String title,
            @Size(max = 100) String category,
            @Size(max = 250) String sourceName,
            LocalDate publishDate,
            @NotBlank @Size(max = 2000) String detailUrl,
            @NotBlank @Size(max = 2000) String canonicalUrl,
            @Size(max = 1000000) String content,
            @NotBlank @Pattern(regexp = "complete|listed|detail_failed") String crawlStatus,
            @NotNull OffsetDateTime fetchedAt,
            boolean completeSnapshot,
            @NotNull @Size(max = 200) List<@NotNull @Valid Attachment> attachments) {}

    public record Batch(@NotEmpty @Size(max = 100) List<@NotNull @Valid Item> notices) {}

    public record Result(
            int received, int inserted, int updated, int unchanged, int failed, int attachments) {}

    public record Summary(
            long id, String title, String category, String sourceName, LocalDate publishDate,
            Long collegeId, LocalDate publishedAt, OffsetDateTime fetchedAt,
            String sourceCode, String sourceUrl) {}

    public record Detail(
            long id,
            String title,
            String category,
            String sourceName,
            LocalDate publishDate,
            String detailUrl,
            String content,
            List<Attachment> attachments,
            Long collegeId, LocalDate publishedAt, OffsetDateTime fetchedAt,
            String sourceCode, String sourceUrl) {}

    public record Page(List<Summary> items, long total, int page, int size) {}

    public record ScanCompletion(
            @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{1,80}") String sourceCode,
            @NotNull OffsetDateTime observedAt,
            boolean full) {}

    public record SourceScan(
            String code, String name, String baseUrl, Long collegeId,
            OffsetDateTime lastSuccessAt, OffsetDateTime lastFullSuccessAt,
            String listUrl, OffsetDateTime lastAttemptAt, RunStatus lastRunStatus, RunError lastError,
            Integer recentInsertedCount, Integer recentUpdatedCount) {}

    public enum Freshness { NEVER_SYNCED, STALE, FRESH }

    public record SourceFreshness(
            SourceScan source, Freshness recentScan, Freshness fullScan) {}

    public enum RunStatus { SUCCESS, PARTIAL, FAILED }

    public enum RunError {
        ROBOTS_DENIED, NETWORK, LIST_UNAVAILABLE, DETAIL_UNAVAILABLE,
        PAGINATION_INCOMPLETE, IMPORT_FAILED, WORKER_ERROR
    }

    public record RunResult(
            @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{1,80}") String sourceCode,
            @NotNull OffsetDateTime observedAt,
            @NotNull OffsetDateTime attemptedAt,
            @NotNull RunStatus status,
            boolean full,
            RunError error,
            @PositiveOrZero Integer inserted,
            @PositiveOrZero Integer updated) {}

    public record CollectorSource(
            String sourceId, String sourceName, Long collegeId, String baseUrl, String listUrl,
            JsonNode selectors, boolean enabled, int crawlInterval, int fullInterval, int maxPages,
            int fullMaxPages, int requestInterval, OffsetDateTime lastSuccessAt,
            OffsetDateTime lastFullSuccessAt) {}

    public enum ConfigurationStatus { NO_SOURCE, CONFIGURED }

    public record Coverage(CollegeResponse college, ConfigurationStatus configurationStatus,
                           List<SourceFreshness> sources) {}
}
