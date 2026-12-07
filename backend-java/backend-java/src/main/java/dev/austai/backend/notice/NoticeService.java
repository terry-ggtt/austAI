package dev.austai.backend.notice;

import static dev.austai.backend.notice.NoticeDtos.*;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;

/** Atomic batch upsert with database identity locks and business-only versioning. */
@Service
public class NoticeService {
    private static final Pattern TABLE_ROW = Pattern.compile("(?m)^([^\r\n]*\\|[^\r\n]*)$");
    // Protect Latin words, decimal points and identifiers whose separators can change meaning.
    private static final String TYPOGRAPHY = "[\\p{IsHan}：；，。、《》“”‘’（）【】:;(),!?]";
    private static final Pattern LAYOUT_SPACING = Pattern.compile(
            "(?<=" + TYPOGRAPHY + ") +| +(?=" + TYPOGRAPHY + ")");
    private static final Pattern NUMBERED_LABEL = Pattern.compile(
            "(?<!\\S)(\\d{1,3}\\.)[ \t]+(?=[^\\d.\\s])");
    private final NoticeRepository repo;
    private final ObjectMapper json;
    private final Duration recentMaxAge;
    private final Duration fullMaxAge;

    /**
     * @param repo JDBC repository
     * @param json application JSON mapper
     * @param recentMaxAge freshness threshold for a recent-page scan
     * @param fullMaxAge freshness threshold for a full reconciliation
     */
    public NoticeService(NoticeRepository repo, ObjectMapper json,
            @Value("${aust.notices.freshness.recent-max-age:PT3H}") Duration recentMaxAge,
            @Value("${aust.notices.freshness.full-max-age:P8D}") Duration fullMaxAge) {
        if (recentMaxAge.isNegative() || recentMaxAge.isZero()
                || fullMaxAge.isNegative() || fullMaxAge.isZero()) {
            throw new IllegalArgumentException("Freshness durations must be positive");
        }
        this.repo = repo;
        this.json = json;
        this.recentMaxAge = recentMaxAge;
        this.fullMaxAge = fullMaxAge;
    }

    /**
     * @param value text @return normalized Unicode whitespace without content timestamps
     */
    static String norm(String value) {
        return value == null ? null : value.replaceAll("(?U)\\s+", " ").strip();
    }

    /**
     * Computes the comparison text while the original extracted body remains stored verbatim.
     *
     * @param value extracted body with optional pipe-delimited table rows
     * @return normalized text, preserving significant Latin word and table boundaries
     */
    static String normalizeBody(String value) {
        if (value == null) return null;
        String newline = value.replace("\r\n", "\n").replace('\r', '\n');
        String labels = NUMBERED_LABEL.matcher(newline).replaceAll("$1");
        String rows = TABLE_ROW.matcher(labels).replaceAll("\u001e$1\u001e");
        return LAYOUT_SPACING.matcher(norm(rows)).replaceAll("")
                .replaceAll(" *\\| *", "|")
                .replaceAll(" *\u001e *", "\u001e");
    }

    /**
     * @param title public title
     * @param category public category
     * @param source public source name
     * @param date publication date
     * @param content original body
     * @param links attachment names keyed by normalized URL
     * @return digest of the canonical business snapshot
     */
    String businessHash(String title, String category, String source, LocalDate date,
                        String content, Map<String, String> links) {
        var business = new TreeMap<String, Object>();
        business.put("title", norm(title));
        business.put("category", norm(category));
        business.put("sourceName", norm(source));
        business.put("date", date == null ? null : date.toString());
        business.put("content", normalizeBody(content));
        business.put("attachments", links);
        return hash(json.writeValueAsString(business));
    }

    /**
     * @param value HTTP URL @return deterministic fragment-free URL; rejects credentials and
     *     invalid schemes
     */
    public static String url(String value) {
        try {
            var u = URI.create(value);
            if (!Set.of("http", "https").contains(u.getScheme())
                    || u.getHost() == null
                    || u.getUserInfo() != null) throw new IllegalArgumentException();
            String q = u.getRawQuery();
            if (q != null) {
                var parts = q.split("&");
                Arrays.sort(parts);
                q = String.join("&", parts);
            }
            return u.getScheme()
                    + "://"
                    + u.getRawAuthority().toLowerCase()
                    + u.getRawPath()
                    + (q == null ? "" : "?" + q);
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid notice URL");
        }
    }

    /**
     * @param item trusted service record @return source-scoped verified identity or hashed
     *     canonical URL
     */
    static String identity(Item item) {
        String canonical = url(item.canonicalUrl());
        if (item.verifiedIdentity() != null && !item.verifiedIdentity().isBlank()) {
            String v = item.verifiedIdentity();
            if (!v.matches("[a-zA-Z0-9.-]+:[0-9]+:[0-9]+")
                    || !v.startsWith(URI.create(canonical).getHost() + ":"))
                throw new IllegalArgumentException("Invalid verified identity");
            return "verified:" + v;
        }
        return "url:" + hash(canonical);
    }

    /**
     * @param value canonical serialized business data @return SHA256 hex
     */
    static String hash(String value) {
        try {
            return HexFormat.of()
                    .formatHex(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * @param input validated batch; all rows and attachments commit together @return exact
     *     committed counts
     */
    @Transactional
    public Result ingest(Batch input) {
        var items = new ArrayList<>(input.notices());
        items.sort(Comparator.comparing(i -> i.sourceCode() + ":" + identity(i)));
        int inserted = 0, updated = 0, unchanged = 0, attachments = 0;
        for (var i : items) {
            String key = identity(i),
                    canonical = url(i.canonicalUrl()),
                    detail = url(i.detailUrl());
            if (i.fetchedAt().isAfter(OffsetDateTime.now().plusMinutes(5)))
                throw new IllegalArgumentException("Future observation");
            repo.lock(i.sourceCode(), "source-identity-resolution");
            for (var attachment : i.attachments()) url(attachment.url());
            var old = repo.find(i.sourceCode(), key);
            if (old == null) {
                var candidates =
                        repo.database()
                                .queryForList(
                                        "SELECT * FROM campus_notice WHERE source_code=? AND"
                                            + " canonical_url=?",
                                        i.sourceCode(),
                                        canonical);
                if (candidates.size() == 1) {
                    var candidate = candidates.getFirst();
                    String previous = (String) candidate.get("identity_key");
                    if (!key.startsWith("url:") && !previous.startsWith("url:")) {
                        throw new IllegalArgumentException("Conflicting verified notice identity");
                    }
                    old = candidate;
                    if (key.startsWith("url:")) key = previous;
                }
            }
            Long id = old == null ? null : ((Number) old.get("id")).longValue();
            boolean full =
                    i.completeSnapshot()
                            && i.crawlStatus().equals("complete")
                            && i.content() != null
                            && (!i.content().isBlank() || !i.attachments().isEmpty());
            if (old != null
                    && i.fetchedAt()
                            .toInstant()
                            .isBefore(((java.sql.Timestamp) old.get("last_seen_at")).toInstant())) {
                unchanged++;
                continue;
            }
            if (old != null && !key.equals(old.get("identity_key"))) {
                repo.database().update(
                        "UPDATE campus_notice SET identity_key=?, external_notice_id=? WHERE id=?",
                        key, i.verifiedIdentity(), id);
            }
            LocalDate publishDate = i.publishDate();
            if (publishDate == null && old != null && old.get("publish_date") != null) {
                publishDate = ((java.sql.Date) old.get("publish_date")).toLocalDate();
            }
            OffsetDateTime fetchedAt = full ? i.fetchedAt() : null;
            String content =
                    full ? i.content() : (old == null ? null : (String) old.get("content"));
            var links = new TreeMap<String, String>();
            var incoming =
                    full
                            ? i.attachments()
                            : (id == null ? List.<Attachment>of() : repo.attachments(id));
            for (var a : incoming) {
                String link = url(a.url());
                String name = Objects.requireNonNullElse(norm(a.name()), "");
                links.merge(link, name, (a1, a2) -> a1.compareTo(a2) <= 0 ? a1 : a2);
            }
            String hash = businessHash(i.title(), i.category(), i.sourceName(), publishDate, content, links);
            boolean changed = old == null || !hash.equals(old.get("content_hash"));
            List<Attachment> previousLinks = List.of();
            if (old != null && changed) {
                previousLinks = full ? repo.attachments(id) : incoming;
                var previousByUrl = new TreeMap<String, String>();
                for (var attachment : previousLinks) {
                    previousByUrl.put(attachment.url(), attachment.name());
                }
                var previousDate = (java.sql.Date) old.get("publish_date");
                // Compare V1 rows with the current normalizer before adding a business version.
                String previousHash = businessHash((String) old.get("title"), (String) old.get("category"),
                        (String) old.get("source_name"), previousDate == null ? null : previousDate.toLocalDate(),
                        (String) old.get("content"), previousByUrl);
                changed = !hash.equals(previousHash);
            }
            if (old == null) {
                var origin = URI.create(canonical);
                repo.registerSource(i.sourceCode(), norm(i.sourceName()),
                        origin.getScheme() + "://" + origin.getRawAuthority() + "/");
                id =
                        repo.database()
                                .queryForObject(
                                        "INSERT INTO"
                                            + " campus_notice(source_code,identity_key,external_notice_id,title,category,source_name,publish_date,detail_url,canonical_url,content,content_hash,crawl_status,first_seen_at,last_seen_at,fetched_at)"
                                            + " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
                                        Long.class,
                                        i.sourceCode(),
                                        key,
                                        i.verifiedIdentity(),
                                        norm(i.title()),
                                        norm(i.category()),
                                        norm(i.sourceName()),
                                        publishDate,
                                        detail,
                                        canonical,
                                        content,
                                        hash,
                                        i.crawlStatus(),
                                        i.fetchedAt(),
                                        i.fetchedAt(),
                                        fetchedAt);
                inserted++;
            } else if (changed) {
                var snapshot = new LinkedHashMap<String, Object>(old);
                snapshot.put("attachments", previousLinks);
                repo.database()
                        .update(
                                "INSERT INTO campus_notice_version(notice_id,snapshot,content_hash)"
                                    + " VALUES (?,?::jsonb,?)",
                                id,
                                json.writeValueAsString(snapshot),
                                old.get("content_hash"));
                repo.database()
                        .update(
                                "UPDATE campus_notice SET"
                                    + " title=?,category=?,source_name=?,publish_date=?,detail_url=?,canonical_url=?,content=?,content_hash=?,crawl_status=?,last_seen_at=?,fetched_at=COALESCE(?,fetched_at),content_updated_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"
                                    + " WHERE id=?",
                                norm(i.title()),
                                norm(i.category()),
                                norm(i.sourceName()),
                                publishDate,
                                detail,
                                canonical,
                                content,
                                hash,
                                i.crawlStatus(),
                                i.fetchedAt(),
                                fetchedAt,
                                id);
                updated++;
            } else {
                repo.database()
                        .update(
                                "UPDATE campus_notice SET"
                                    + " last_seen_at=?,crawl_status=?,fetched_at=COALESCE(?,fetched_at),content_hash=?"
                                    + " WHERE id=? AND (last_seen_at < ? OR crawl_status <> ? OR content_hash <> ?"
                                    + " OR (?::timestamptz IS NOT NULL AND fetched_at IS DISTINCT FROM ?))",
                                i.fetchedAt(), i.crawlStatus(), fetchedAt, hash, id,
                                i.fetchedAt(), i.crawlStatus(), hash, fetchedAt, fetchedAt);
                unchanged++;
            }
            if (changed && full) {
                repo.database()
                        .update("DELETE FROM campus_notice_attachment WHERE notice_id=?", id);
                int pos = 0;
                for (var a : links.entrySet())
                    repo.database()
                            .update(
                                    "INSERT INTO"
                                        + " campus_notice_attachment(notice_id,filename,file_url,position)"
                                        + " VALUES (?,?,?,?)",
                                    id,
                                    a.getValue(),
                                    a.getKey(),
                                    pos++);
            }
            attachments += links.size();
        }
        return new Result(items.size(), inserted, updated, unchanged, 0, attachments);
    }

    /**
     * Lists notices for legacy callers.
     *
     * @param page zero-based page
     * @param size page size
     * @param category optional exact category
     * @param q optional title substring
     * @return stable page of public summaries
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(int page, int size, String category, String q) {
        return list(page, size, category, q, null, null, null);
    }

    /**
     * Validates filters and reads counts and rows from one database snapshot.
     *
     * @param page zero-based page
     * @param size page size
     * @param category optional exact category
     * @param keyword optional literal title substring
     * @param collegeId optional college ID
     * @param startDate inclusive earliest publication date
     * @param endDate inclusive latest publication date
     * @return public page, including an empty page on no match
     * @throws IllegalArgumentException when filter bounds are invalid
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(int page, int size, String category, String keyword, Long collegeId,
                     LocalDate startDate, LocalDate endDate) {
        return search(page, size, category, keyword, collegeId, startDate, endDate, null, false);
    }

    /**
     * Reads a consistent page of official records matching the requested filters.
     *
     * @param page zero-based page
     * @param size page size
     * @param category optional exact category
     * @param keyword optional literal substring
     * @param collegeId optional college ID
     * @param startDate inclusive start date
     * @param endDate inclusive end date
     * @param sourceCode optional official source code
     * @param includeBody whether to include stored body in keyword matching
     * @return matched records and pagination metadata
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page search(int page, int size, String category, String keyword, Long collegeId,
                       LocalDate startDate, LocalDate endDate, String sourceCode, boolean includeBody) {
        keyword = norm(keyword);
        sourceCode = norm(sourceCode);
        if (page < 0 || page > 100000 || size < 1 || size > 100
                || keyword != null && keyword.length() > 200
                || category != null && category.length() > 100
                || sourceCode != null && !sourceCode.matches("[a-zA-Z0-9_-]{1,80}")
                || collegeId != null && collegeId < 1
                || startDate != null && endDate != null && startDate.isAfter(endDate)) {
            throw new IllegalArgumentException("Invalid pagination/filter");
        }
        return repo.list(page, size, category, keyword, collegeId, startDate, endDate, sourceCode, includeBody);
    }

    /**
     * Reads the public notice and its attachments from one database snapshot.
     *
     * @param id database notice ID
     * @return public notice detail
     * @throws ResponseStatusException when the notice does not exist
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Detail detail(long id) {
        if (id < 1) throw new IllegalArgumentException("Invalid notice ID");
        return repo.detail(id).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Notice not found"));
    }

    /**
     * Accepts a worker's completion report after all its writes commit.
     *
     * @param scan successful scan metadata
     * @throws IllegalArgumentException for future observations or inactive sources
     */
    public void recordScan(ScanCompletion scan) {
        recordRun(new RunResult(scan.sourceCode(), scan.observedAt(), scan.observedAt(),
                RunStatus.SUCCESS, scan.full(), null, null, null));
    }

    /**
     * @param report validated collector result
     * @throws IllegalArgumentException for inconsistent outcomes, invalid timing or inactive sources
     */
    public void recordRun(RunResult report) {
        boolean success = report.status() == RunStatus.SUCCESS;
        if (report.attemptedAt().isAfter(OffsetDateTime.now())
                || report.observedAt().isAfter(report.attemptedAt())
                || success != (report.error() == null)
                || report.full() && !success
                || !repo.recordRun(report)) {
            throw new IllegalArgumentException("Invalid scan result");
        }
    }

    /** @return private registry used by collector workers */
    public List<CollectorSource> collectorSources() {
        return repo.collectorSources();
    }

    /**
     * Reports data coverage separately from query result counts.
     *
     * @param collegeId optional college ID
     * @return coverage of enabled sources, empty if none are configured in scope
     */
    public List<SourceFreshness> sources(Long collegeId) {
        if (collegeId != null && collegeId < 1) throw new IllegalArgumentException("Invalid college ID");
        var now = OffsetDateTime.now();
        return repo.sourceScans(collegeId).stream()
                .map(scan -> new SourceFreshness(scan,
                        freshness(scan.lastSuccessAt(), now.minus(recentMaxAge)),
                        freshness(scan.lastFullSuccessAt(), now.minus(fullMaxAge))))
                .toList();
    }

    /**
     * @param observedAt last successful observation, if any
     * @param cutoff oldest acceptable observation time
     * @return freshness for the given coverage level
     */
    private Freshness freshness(OffsetDateTime observedAt, OffsetDateTime cutoff) {
        if (observedAt == null) return Freshness.NEVER_SYNCED;
        return observedAt.isBefore(cutoff) ? Freshness.STALE : Freshness.FRESH;
    }
}
