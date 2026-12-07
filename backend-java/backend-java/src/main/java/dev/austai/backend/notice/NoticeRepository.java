package dev.austai.backend.notice;

import dev.austai.backend.notice.NoticeDtos.*;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

import java.util.*;

/** Parameterized PostgreSQL access; called inside the service transaction for writes. */
@Repository
public class NoticeRepository {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    /**
     * @return transactional JDBC operations for this repository
     */
    public JdbcTemplate database() {
        return jdbc;
    }

    /**
     * @param jdbc existing pooled database access
     * @param json parser for stored selectors
     */
    public NoticeRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /**
     * @param source source namespace @param key verified or URL identity; holds lock until
     *     transaction ends
     */
    public void lock(String source, String key) {
        jdbc.queryForList(
                "SELECT pg_advisory_xact_lock(hashtextextended(?,0))", source + ":" + key);
    }

    /**
     * @param source namespace @param key identity @return stored row or null
     */
    public Map<String, Object> find(String source, String key) {
        var rows =
                jdbc.queryForList(
                        "SELECT * FROM campus_notice WHERE source_code=? AND identity_key=?",
                        source,
                        key);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    /**
     * @param id notice owner @return attachment snapshot in deterministic URL order
     */
    public List<NoticeDtos.Attachment> attachments(long id) {
        return jdbc.query(
                "SELECT filename,file_url FROM campus_notice_attachment WHERE notice_id=? ORDER BY"
                    + " file_url",
                (r, n) -> new NoticeDtos.Attachment(r.getString(1), r.getString(2)),
                id);
    }

    /**
     * Registers a legacy import namespace without declaring live coverage.
     *
     * @param code stable source code
     * @param name optional source display name
     * @param baseUrl notice origin
     */
    public void registerSource(String code, String name, String baseUrl) {
        jdbc.update("""
                INSERT INTO notice_source(code,name,base_url) VALUES (?,COALESCE(?,?),?)
                ON CONFLICT (code) DO NOTHING
                """, code, name, code, baseUrl);
    }

    /**
     * Records a run result and advances eligible watermarks atomically. Stale or repeated
     * reports cannot replace the most recent attempt or its counts.
     *
     * @param result collector report
     * @return whether the source exists and is enabled
     */
    public boolean recordRun(RunResult result) {
        boolean success = result.status() == RunStatus.SUCCESS;
        OffsetDateTime observedAt = result.observedAt();
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                WITH target AS (
                    SELECT code FROM notice_source WHERE code=? AND enabled
                ), outcome AS (
                    SELECT ?::timestamptz AS attempted_at, ?::text AS status, ?::text AS error,
                           ?::int AS inserted, ?::int AS updated,
                           ?::timestamptz AS success_at, ?::timestamptz AS full_at
                ), changed AS (
                    UPDATE notice_source s SET
                        last_attempt_at=GREATEST(s.last_attempt_at,o.attempted_at),
                        last_run_status=CASE WHEN s.last_attempt_at IS NULL OR s.last_attempt_at < o.attempted_at
                                             THEN o.status ELSE s.last_run_status END,
                        last_error=CASE WHEN s.last_attempt_at IS NULL OR s.last_attempt_at < o.attempted_at
                                        THEN o.error ELSE s.last_error END,
                        recent_inserted_count=CASE WHEN s.last_attempt_at IS NULL OR s.last_attempt_at < o.attempted_at
                            THEN COALESCE(o.inserted,s.recent_inserted_count) ELSE s.recent_inserted_count END,
                        recent_updated_count=CASE WHEN s.last_attempt_at IS NULL OR s.last_attempt_at < o.attempted_at
                            THEN COALESCE(o.updated,s.recent_updated_count) ELSE s.recent_updated_count END,
                        last_success_at=GREATEST(s.last_success_at,o.success_at),
                        last_full_success_at=GREATEST(s.last_full_success_at,o.full_at),
                        updated_at=CURRENT_TIMESTAMP
                    FROM target t, outcome o WHERE s.code=t.code
                      AND (s.last_attempt_at IS NULL OR s.last_attempt_at < o.attempted_at
                        OR (o.success_at IS NOT NULL AND (s.last_success_at IS NULL OR s.last_success_at < o.success_at))
                        OR (o.full_at IS NOT NULL AND (s.last_full_success_at IS NULL OR s.last_full_success_at < o.full_at)))
                    RETURNING s.code
                )
                SELECT EXISTS(SELECT 1 FROM target)
                """, Boolean.class, result.sourceCode(), result.attemptedAt(), result.status().name(),
                result.error() == null ? null : result.error().name(), result.inserted(), result.updated(),
                success ? observedAt : null, success && result.full() ? observedAt : null));
    }

    /**
     * Reads enabled sources and their public health without internal parsing rules.
     *
     * @param collegeId optional college ID
     * @return sources in stable order
     */
    public List<SourceScan> sourceScans(Long collegeId) {
        return jdbc.query("""
                SELECT code,name,base_url,college_id,last_success_at,last_full_success_at,list_url,
                       last_attempt_at,last_run_status,last_error,recent_inserted_count,recent_updated_count
                FROM notice_source WHERE enabled AND (?::bigint IS NULL OR college_id=?) ORDER BY college_id NULLS FIRST, code
                """, (r, n) -> {
                    String status = r.getString(9);
                    String error = r.getString(10);
                    return new SourceScan(r.getString(1), r.getString(2), r.getString(3),
                            r.getObject(4, Long.class), r.getObject(5, OffsetDateTime.class),
                            r.getObject(6, OffsetDateTime.class), r.getString(7),
                            r.getObject(8, OffsetDateTime.class),
                            status == null ? null : RunStatus.valueOf(status),
                            error == null ? null : RunError.valueOf(error),
                            r.getObject(11, Integer.class), r.getObject(12, Integer.class));
                }, collegeId, collegeId);
    }

    /** @return protected collection configuration for enabled and disabled registered sources */
    public List<CollectorSource> collectorSources() {
        return jdbc.query("""
                SELECT code,name,college_id,base_url,list_url,selectors::text,enabled,
                       crawl_interval_seconds,full_interval_seconds,max_pages,full_max_pages,
                       request_interval_seconds,last_success_at,last_full_success_at
                FROM notice_source WHERE list_url IS NOT NULL ORDER BY code
                """, (r, n) -> new CollectorSource(r.getString(1), r.getString(2),
                r.getObject(3, Long.class), r.getString(4), r.getString(5), json.readTree(r.getString(6)),
                r.getBoolean(7), r.getInt(8), r.getInt(9), r.getInt(10), r.getInt(11), r.getInt(12),
                r.getObject(13, OffsetDateTime.class), r.getObject(14, OffsetDateTime.class)));
    }

    /**
     * Pages notices using bound filter values and deterministic publication order.
     *
     * @param page zero-based page
     * @param size page size
     * @param category optional exact category
     * @param keyword optional literal substring
     * @param sourceCode optional source key
     * @param includeBody whether to include the stored article body
     * @param collegeId optional college ID
     * @param startDate optional inclusive earliest publication date
     * @param endDate optional inclusive latest publication date
     * @return matched rows and total count
     */
    public Page list(int page, int size, String category, String keyword, Long collegeId,
                     LocalDate startDate, LocalDate endDate, String sourceCode, boolean includeBody) {
        String where = """
                 FROM campus_notice n JOIN notice_source s ON s.code=n.source_code
                 WHERE (?::text IS NULL OR n.category=?)
                   AND (?::text IS NULL OR strpos(lower(n.title),lower(?))>0
                        OR (?::boolean AND strpos(lower(n.content),lower(?))>0))
                   AND (?::text IS NULL OR n.source_code=?)
                   AND (?::bigint IS NULL OR s.college_id=?)
                   AND (?::date IS NULL OR n.publish_date>=?)
                   AND (?::date IS NULL OR n.publish_date<=?)
                """;
        var args = new ArrayList<Object>(Arrays.asList(category, category, keyword, keyword, includeBody, keyword, sourceCode, sourceCode,
                collegeId, collegeId, startDate, startDate, endDate, endDate));
        long total = jdbc.queryForObject("SELECT count(*)" + where, Long.class, args.toArray());
        args.add(size);
        args.add((long) page * size);
        var rows = jdbc.query("""
                SELECT n.id,n.title,n.category,n.source_name,n.publish_date,n.fetched_at,
                       n.source_code,n.detail_url,s.college_id
                """ + where + " ORDER BY n.publish_date DESC NULLS LAST,n.id DESC LIMIT ? OFFSET ?",
                (r, rowNumber) -> {
                    var date = r.getObject("publish_date", LocalDate.class);
                    return new Summary(r.getLong("id"), r.getString("title"), r.getString("category"),
                            r.getString("source_name"), date, r.getObject("college_id", Long.class),
                            date, r.getObject("fetched_at", OffsetDateTime.class),
                            r.getString("source_code"), r.getString("detail_url"));
                }, args.toArray());
        return new Page(rows, total, page, size);
    }

    /**
     * Reads a notice and its attachment links.
     *
     * @param id notice ID
     * @return optional public detail
     */
    public Optional<Detail> detail(long id) {
        return jdbc.query("""
                SELECT n.id,n.title,n.category,n.source_name,n.publish_date,n.fetched_at,n.source_code,
                       n.detail_url,n.content,s.college_id
                FROM campus_notice n JOIN notice_source s ON s.code=n.source_code WHERE n.id=?
                """, (r, rowNumber) -> {
                    var date = r.getObject("publish_date", LocalDate.class);
                    String url = r.getString("detail_url");
                    return new Detail(id, r.getString("title"), r.getString("category"),
                            r.getString("source_name"), date, url, r.getString("content"),
                            attachments(id), r.getObject("college_id", Long.class), date,
                            r.getObject("fetched_at", OffsetDateTime.class), r.getString("source_code"), url);
                }, id).stream().findFirst();
    }
}
