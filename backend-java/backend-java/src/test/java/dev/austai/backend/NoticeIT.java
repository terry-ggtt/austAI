package dev.austai.backend;

import static dev.austai.backend.notice.NoticeDtos.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import dev.austai.backend.notice.*;

import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import tools.jackson.databind.ObjectMapper;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;

@TestPropertySource(properties = "aust.notices.import-token=synthetic-test-import-token-1234567890")
class NoticeIT extends PostgresIntegrationSupport {
    @Autowired NoticeService service;
    @Autowired ObjectMapper json;
    @Autowired WebApplicationContext context;
    MockMvc mvc;
    static final String TOKEN = "Bearer synthetic-test-import-token-1234567890";

    /** Remove only isolated Testcontainers notice data before each scenario. */
    @BeforeEach
    void setup() {
        fixtureJdbc.update("DELETE FROM campus_notice_version");
        fixtureJdbc.update("DELETE FROM campus_notice_attachment");
        fixtureJdbc.update("DELETE FROM campus_notice");
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    /**
     * @param title business title @param content body @param links attachment snapshot @param
     *     complete full or partial @return synthetic record
     */
    Item item(String title, String content, List<Attachment> links, boolean complete) {
        return new Item(
                "test_source",
                "cxcy.aust.edu.cn:1916748607:999",
                title,
                "竞赛通知",
                "测试来源",
                LocalDate.of(2026, 1, 1),
                "https://cxcy.aust.edu.cn/info/1/999.htm",
                "https://cxcy.aust.edu.cn/info/1/999.htm",
                content,
                complete ? "complete" : "detail_failed",
                OffsetDateTime.now().minusSeconds(1),
                complete,
                links);
    }

    /**
     * @param items records @return batch
     */
    Batch batch(Item... items) {
        return new Batch(List.of(items));
    }

    /**
     * @param table trusted test table @return count
     */
    long count(String table) {
        return fixtureJdbc.queryForObject("SELECT count(*) FROM " + table, Long.class);
    }

    /**
     * Cross one batch boundary, then repeat with no extra versions or attachments.
     */
    @Test
    void historyAndIdempotence() {
        var data = java.util.stream.IntStream.rangeClosed(1, 51).mapToObj(index -> {
            var url = "https://cxcy.aust.edu.cn/info/1/" + index + ".htm";
            return new Item("test_source", null, "关于合成测试活动 " + index, "竞赛通知", "测试来源",
                    LocalDate.of(2026, 1, 1), url, url, "合成公告正文", "complete",
                    OffsetDateTime.parse("2026-01-02T00:00:00Z"), true,
                    List.of(new Attachment("报名表", "https://example.org/forms/" + index + ".pdf")));
        }).toList();
        for (int pass = 0; pass < 2; pass++) {
            int added = 0, unchanged = 0;
            for (int i = 0; i < data.size(); i += 50) {
                var r = service.ingest(new Batch(data.subList(i, Math.min(i + 50, data.size()))));
                added += r.inserted();
                unchanged += r.unchanged();
            }
            assertEquals(pass == 0 ? data.size() : 0, added);
            assertEquals(pass == 0 ? 0 : data.size(), unchanged);
        }
        assertEquals(data.size(), count("campus_notice"));
        assertEquals(0, count("campus_notice_version"));
        assertEquals(data.size(), count("campus_notice_attachment"));
        assertTrue(service.list(0, 20, null, null).items().getFirst().title().contains("关于"));
    }

    /** Title, body and full attachment changes create old snapshots only for business changes. */
    @Test
    void changesAndFailurePreservation() {
        var a = new Attachment("附件", "https://example.org/a.pdf");
        var b = new Attachment("新增", "https://example.org/b.pdf");
        assertEquals(1, service.ingest(batch(item("标题", "正文", List.of(a), true))).inserted());
        Object changedAt =
                fixtureJdbc.queryForObject(
                        "SELECT content_updated_at FROM campus_notice", Object.class);
        assertEquals(1, service.ingest(batch(item(" 标题 ", "正文  ", List.of(a), true))).unchanged());
        assertEquals(
                changedAt,
                fixtureJdbc.queryForObject(
                        "SELECT content_updated_at FROM campus_notice", Object.class));
        assertEquals(1, service.ingest(batch(item("新标题", "正文", List.of(a), true))).updated());
        assertEquals(1, service.ingest(batch(item("新标题", "新正文", List.of(a, b), true))).updated());
        assertEquals(2, count("campus_notice_attachment"));
        service.ingest(batch(item("新标题", null, List.of(), false)));
        assertEquals(2, count("campus_notice_attachment"));
        long id = service.list(0, 20, null, null).items().getFirst().id();
        assertEquals("新正文", service.detail(id).content());
        service.ingest(batch(item("新标题", "新正文", List.of(b), true)));
        assertEquals(1, count("campus_notice_attachment"));
        assertEquals(3, count("campus_notice_version"));
    }

    /** Verified identity merges URL aliases; source namespace and unverified URLs stay separate. */
    @Test
    void aliasesAndSources() {
        var a = item("标题", "正文", List.of(), true);
        service.ingest(batch(a));
        var alias =
                new Item(
                        a.sourceCode(),
                        a.verifiedIdentity(),
                        a.title(),
                        a.category(),
                        a.sourceName(),
                        a.publishDate(),
                        "https://cxcy.aust.edu.cn/content.jsp?wbnewsid=999",
                        "https://cxcy.aust.edu.cn/content.jsp?wbnewsid=999",
                        a.content(),
                        a.crawlStatus(),
                        OffsetDateTime.now(),
                        true,
                        a.attachments());
        assertEquals(1, service.ingest(batch(alias)).unchanged());
        var other =
                new Item(
                        "other",
                        a.verifiedIdentity(),
                        a.title(),
                        a.category(),
                        a.sourceName(),
                        a.publishDate(),
                        a.detailUrl(),
                        a.canonicalUrl(),
                        a.content(),
                        a.crawlStatus(),
                        a.fetchedAt(),
                        true,
                        a.attachments());
        service.ingest(batch(other));
        assertEquals(2, count("campus_notice"));
    }

    /** Concurrent duplicate batches serialize at PostgreSQL identity lock and unique constraint. */
    @Test
    void concurrent() throws Exception {
        var a = item("并发", "正文", List.of(), true);
        try (var pool = Executors.newFixedThreadPool(4)) {
            var jobs = new ArrayList<Future<Result>>();
            for (int i = 0; i < 4; i++) jobs.add(pool.submit(() -> service.ingest(batch(a))));
            int inserted = 0;
            for (var job : jobs) inserted += job.get().inserted();
            assertEquals(1, inserted);
        }
        assertEquals(1, count("campus_notice"));
    }

    /** Failure after one insert rolls back both notice and attachments in this entire batch. */
    @Test
    void rollback() {
        var valid = item("事务", "正文", List.of(new Attachment("a", "https://example.org/a")), true);
        var invalid =
                new Item(
                        "zz",
                        null,
                        "bad",
                        null,
                        null,
                        null,
                        "https://example.org/b",
                        "https://example.org/b",
                        "text",
                        "complete",
                        OffsetDateTime.now(),
                        true,
                        List.of(new Attachment("bad", "file:///secret")));
        assertThrows(IllegalArgumentException.class, () -> service.ingest(batch(valid, invalid)));
        assertEquals(0, count("campus_notice"));
        assertEquals(0, count("campus_notice_attachment"));
    }

    /** Older observations must not revert a newer saved business state. */
    @Test
    void stale() {
        var a = item("新", "新正文", List.of(), true);
        service.ingest(batch(a));
        var old =
                new Item(
                        a.sourceCode(),
                        a.verifiedIdentity(),
                        "旧",
                        null,
                        null,
                        null,
                        a.detailUrl(),
                        a.canonicalUrl(),
                        "旧正文",
                        "complete",
                        a.fetchedAt().minusDays(1),
                        true,
                        List.of());
        assertEquals(1, service.ingest(batch(old)).unchanged());
        assertEquals("新", service.list(0, 20, null, null).items().getFirst().title());
    }

    /** Real MVC authentication, validation, sorting, literal query, detail and 404 boundaries. */
    @Test
    void api() throws Exception {
        String body =
                json.writeValueAsString(
                        batch(
                                item(
                                        "中文标题",
                                        "正文",
                                        List.of(new Attachment("文件", "https://example.org/file")),
                                        true)));
        mvc.perform(
                        post("/internal/v1/notices/import")
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/internal/v1/notices/import")
                                .header("Authorization", TOKEN)
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.inserted").value(1));
        mvc.perform(
                        post("/internal/v1/notices/import")
                                .header("Authorization", TOKEN)
                                .contentType("application/json")
                                .content("{\"notices\":[]}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/notices").param("size", "101")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/notices").param("q", "中文"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1));
        mvc.perform(get("/api/notices").param("q", "%'"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
        long id = service.list(0, 1, null, null).items().getFirst().id();
        mvc.perform(get("/api/notices/" + id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").value("正文"))
                .andExpect(jsonPath("$.attachments[0].name").value("文件"));
        mvc.perform(get("/api/notices/99999999")).andExpect(status().isNotFound());
        mvc.perform(
                        post("/internal/v1/notices/import")
                                .header("Authorization", TOKEN)
                                .contentType("application/json")
                                .content("x".repeat(8 * 1024 * 1024 + 1)))
                .andExpect(status().isPayloadTooLarge());
    }

    /** A failed first observation later acquires a verified ID without creating another notice. */
    @Test
    void identityPromotion() {
        var complete = item("标题", "正文", List.of(), true);
        var failed =
                new Item(
                        complete.sourceCode(),
                        null,
                        complete.title(),
                        complete.category(),
                        complete.sourceName(),
                        complete.publishDate(),
                        complete.detailUrl(),
                        complete.canonicalUrl(),
                        null,
                        "detail_failed",
                        complete.fetchedAt().minusSeconds(1),
                        false,
                        List.of());
        service.ingest(batch(failed));
        assertEquals(1, service.ingest(batch(complete)).updated());
        assertEquals(1, count("campus_notice"));
    }

    /** New identity inserts and multiple dated records paginate in descending date order. */
    @Test
    void newNoticeAndPagination() {
        var a = item("原公告", "正文", List.of(), true);
        service.ingest(batch(a));
        var b =
                new Item(
                        a.sourceCode(),
                        "cxcy.aust.edu.cn:1916748607:1000",
                        "新增公告",
                        a.category(),
                        a.sourceName(),
                        a.publishDate().plusDays(1),
                        "https://cxcy.aust.edu.cn/1000",
                        "https://cxcy.aust.edu.cn/1000",
                        a.content(),
                        a.crawlStatus(),
                        a.fetchedAt(),
                        true,
                        List.of());
        assertEquals(1, service.ingest(batch(b)).inserted());
        assertEquals("新增公告", service.list(0, 1, "竞赛通知", null).items().getFirst().title());
        assertEquals("原公告", service.list(1, 1, null, null).items().getFirst().title());
        assertEquals(2, service.list(0, 1, null, null).total());
    }

    /** Duplicated attachment URLs and reordering do not create versions or duplicate rows. */
    @Test
    void attachmentNormalization() {
        var a = new Attachment("a", "https://example.org/a");
        var b = new Attachment("b", "https://example.org/b");
        service.ingest(batch(item("标题", "正文", List.of(a, b, a), true)));
        assertEquals(1, service.ingest(batch(item("标题", "正文", List.of(b, a), true))).unchanged());
        assertEquals(2, count("campus_notice_attachment"));
        assertEquals(0, count("campus_notice_version"));
    }

    /** The versioned search applies college, keyword, dates, paging and null ordering. */
    @Test
    @org.springframework.transaction.annotation.Transactional
    void versionedSearch() throws Exception {
        long collegeId = fixtureJdbc.queryForObject(
                "SELECT id FROM college WHERE name=?", Long.class, "人工智能学院");
        var dated = item("同关键词", "详情正文", List.of(), true);
        var undated = new Item(dated.sourceCode(), null, "同关键词缺日期", dated.category(),
                dated.sourceName(), null, "https://cxcy.aust.edu.cn/info/old.htm",
                "https://cxcy.aust.edu.cn/info/old.htm", "旧正文", "complete",
                dated.fetchedAt(), true, List.of());
        service.ingest(batch(dated, undated));
        fixtureJdbc.update("UPDATE notice_source SET college_id=? WHERE code=?",
                collegeId, dated.sourceCode());

        mvc.perform(get("/api/v1/notices").param("collegeId", Long.toString(collegeId))
                        .param("keyword", "关键词").param("startDate", "2026-01-01")
                        .param("endDate", "2026-01-01").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].title").value("同关键词"))
                .andExpect(jsonPath("$.items[0].publishedAt").value("2026-01-01"))
                .andExpect(jsonPath("$.items[0].fetchedAt").isNotEmpty());

        mvc.perform(get("/api/v1/notices").param("page", "1").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.items[0].title").value("同关键词缺日期"))
                .andExpect(jsonPath("$.items[0].publishedAt").isEmpty());

        mvc.perform(get("/api/v1/notices").param("collegeId", "99999999"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        for (var entry : Map.of("page", "-1", "size", "101", "collegeId", "0",
                "startDate", "2026-02-30").entrySet()) {
            mvc.perform(get("/api/v1/notices").param(entry.getKey(), entry.getValue()))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        }
        mvc.perform(get("/api/v1/notices").param("startDate", "2026-01-02")
                        .param("endDate", "2026-01-01"))
                .andExpect(status().isBadRequest());
    }

    /** Reapplying the directory seed preserves administrator edits and stable IDs. */
    @Test
    @org.springframework.transaction.annotation.Transactional
    void collegesAndReimport() throws Exception {
        var seed = new org.springframework.core.io.ClassPathResource("db/migration/V8__seed_teaching_units.sql");
        long id = fixtureJdbc.queryForObject(
                "SELECT id FROM college WHERE name=?", Long.class, "人工智能学院");
        fixtureJdbc.update("UPDATE college SET enabled=FALSE, short_name=?, name=? WHERE id=?", "智院", "人工智能学院（改名测试）", id);
        org.springframework.jdbc.datasource.init.ScriptUtils.executeSqlScript(
                org.springframework.jdbc.datasource.DataSourceUtils.getConnection(
                        Objects.requireNonNull(fixtureJdbc.getDataSource())),
                new org.springframework.core.io.support.EncodedResource(seed, java.nio.charset.StandardCharsets.UTF_8));
        assertEquals(23, count("college"));
        assertEquals("智院", fixtureJdbc.queryForObject(
                "SELECT short_name FROM college WHERE id=?", String.class, id));
        mvc.perform(get("/api/v1/colleges"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(22))
                .andExpect(jsonPath("$[0].officialUrl").value("https://dhxy.aust.edu.cn/"))
                .andExpect(jsonPath("$[0].sourceVerifiedAt").isNotEmpty());
        long first = fixtureJdbc.queryForObject("SELECT min(id) FROM college", Long.class);
        mvc.perform(get("/api/v1/colleges/" + first))
                .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("地球与环境学院"));
        mvc.perform(get("/api/v1/colleges/" + id))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("COLLEGE_NOT_FOUND"));
    }

    /** Coverage is independent of matches and never regresses when an old run arrives later. */
    @Test
    @org.springframework.transaction.annotation.Transactional
    void sourceCoverage() throws Exception {
        fixtureJdbc.update("""
                UPDATE notice_source SET last_success_at=NULL,last_full_success_at=NULL
                WHERE code='aust_cxcy'
                """);
        mvc.perform(get("/api/v1/notices/sources"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].recentScan").value("NEVER_SYNCED"));
        var now = OffsetDateTime.now().minusMinutes(1);
        String path = "/internal/v1/notices/scan-completion";
        String payload = json.writeValueAsString(new ScanCompletion("aust_cxcy", now, false));
        mvc.perform(post(path).contentType("application/json").content(payload))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(path).header("Authorization", TOKEN).contentType("application/json").content(payload))
                .andExpect(status().isNoContent());
        service.recordScan(new ScanCompletion("aust_cxcy", now.minusDays(10), true));
        mvc.perform(get("/api/v1/notices/sources"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].recentScan").value("FRESH"))
                .andExpect(jsonPath("$[0].fullScan").value("STALE"));
        mvc.perform(get("/api/v1/notices/sources").param("collegeId", "99999999"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }

    /** A failed fetch does not erase a known publication date or advance successful detail time. */
    @Test
    void successfulDetailTime() {
        var first = item("主题", "正文", List.of(), true);
        service.ingest(batch(first));
        var saved = service.list(0, 1, null, null).items().getFirst();
        var failure = new Item(first.sourceCode(), null, first.title(), first.category(),
                first.sourceName(), null, first.detailUrl(), first.canonicalUrl(), null,
                "detail_failed", first.fetchedAt().plusSeconds(1), false, List.of());
        assertEquals(1, service.ingest(batch(failure)).unchanged());
        var detail = service.detail(saved.id());
        assertEquals(saved.fetchedAt(), detail.fetchedAt());
        assertEquals(first.publishDate(), detail.publishedAt());
        assertEquals(first.detailUrl(), detail.sourceUrl());
    }

    /** Conflicting verified IDs cannot create duplicate notices for the same canonical URL. */
    @Test
    void canonicalUrlConstraint() {
        var first = item("主题", "正文", List.of(), true);
        service.ingest(batch(first));
        var conflict = new Item(first.sourceCode(), "cxcy.aust.edu.cn:1916748607:1000", first.title(),
                first.category(), first.sourceName(), first.publishDate(), first.detailUrl(),
                first.canonicalUrl(), first.content(), first.crawlStatus(), first.fetchedAt(),
                true, List.of());
        assertThrows(IllegalArgumentException.class, () -> service.ingest(batch(conflict)));
        assertEquals(1, count("campus_notice"));
    }

    /** Public coverage reports absent sources, freshness and the latest safe failure independently. */
    @Test
    @org.springframework.transaction.annotation.Transactional
    void configuredCoverageAndRunState() throws Exception {
        long missing = fixtureJdbc.queryForObject(
                "SELECT id FROM college WHERE code='tyb'", Long.class);
        long configured = fixtureJdbc.queryForObject(
                "SELECT id FROM college WHERE code='jsj'", Long.class);
        String coverage = "/api/v1/notices/coverage";
        var forCollege = get(coverage).param("collegeId", Long.toString(configured));
        mvc.perform(get(coverage).param("collegeId", Long.toString(missing)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configurationStatus").value("NO_SOURCE"))
                .andExpect(jsonPath("$.sources").isEmpty());
        mvc.perform(get(coverage).param("collegeId", "99999999"))
                .andExpect(status().isNotFound());
        mvc.perform(forCollege)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.college.name").value("计算机科学与工程学院"))
                .andExpect(jsonPath("$.configurationStatus").value("CONFIGURED"))
                .andExpect(jsonPath("$.sources[0].source.code").value("aust_jsj"))
                .andExpect(jsonPath("$.sources[0].recentScan").value("NEVER_SYNCED"))
                .andExpect(jsonPath("$.sources[0].source.selectors").doesNotExist());

        String path = "/internal/v1/notices/run-result";
        mvc.perform(get("/internal/v1/notices/sources"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/internal/v1/notices/sources").header("Authorization", TOKEN))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.sourceId=='aust_jsj')].selectors.row").isNotEmpty());
        var now = OffsetDateTime.now().minusSeconds(30);
        var success = new RunResult("aust_jsj", now.minusSeconds(5), now,
                RunStatus.SUCCESS, false, null, 2, 1);
        var failure = new RunResult("aust_jsj", now.plusSeconds(1), now.plusSeconds(2),
                RunStatus.FAILED, false, RunError.NETWORK, 0, 0);
        String body = json.writeValueAsString(success);
        mvc.perform(post(path).contentType("application/json").content(body))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(path).header("Authorization", TOKEN).contentType("application/json").content(body))
                .andExpect(status().isNoContent());
        String bad = json.writeValueAsString(failure).replace("NETWORK", "password=unsafe");
        mvc.perform(post(path).header("Authorization", TOKEN).contentType("application/json").content(bad))
                .andExpect(status().isBadRequest());
        service.recordRun(failure);
        service.recordRun(success);

        mvc.perform(forCollege).andExpect(status().isOk())
                .andExpect(jsonPath("$.sources[0].recentScan").value("FRESH"))
                .andExpect(jsonPath("$.sources[0].fullScan").value("NEVER_SYNCED"))
                .andExpect(jsonPath("$.sources[0].source.lastRunStatus").value("FAILED"))
                .andExpect(jsonPath("$.sources[0].source.lastError").value("NETWORK"))
                .andExpect(jsonPath("$.sources[0].source.recentUpdatedCount").value(0));
        var recovered = new RunResult("aust_jsj", now.plusSeconds(2), now.plusSeconds(3),
                RunStatus.SUCCESS, true, null, 1, 4);
        service.recordRun(recovered);
        mvc.perform(forCollege).andExpect(status().isOk())
                .andExpect(jsonPath("$.sources[0].fullScan").value("FRESH"))
                .andExpect(jsonPath("$.sources[0].source.lastRunStatus").value("SUCCESS"))
                .andExpect(jsonPath("$.sources[0].source.lastError").isEmpty())
                .andExpect(jsonPath("$.sources[0].source.recentUpdatedCount").value(4));
    }

    /** A legacy hash can be refreshed without replacing the raw body or producing a version. */
    @Test
    void normalizedVersioningPreservesTheOriginalBody() {
        String original = "活动  内容\r\n明天召开\r\nNew York";
        service.ingest(batch(item("通知", original, List.of(), true)));
        fixtureJdbc.update("UPDATE campus_notice SET content_hash=?", "f".repeat(64));
        assertEquals(1, service.ingest(batch(
                item("通知", "活动内容 明天召开\nNew York", List.of(), true))).unchanged());
        long id = service.list(0, 1, null, null).items().getFirst().id();
        assertEquals(original, service.detail(id).content());
        assertEquals(0, count("campus_notice_version"));
        assertEquals(1, service.ingest(batch(
                item("通知", "活动内容 周末召开\nNew York", List.of(), true))).updated());
        assertEquals(1, count("campus_notice_version"));
        assertEquals(original, fixtureJdbc.queryForObject(
                "SELECT snapshot->>'content' FROM campus_notice_version WHERE notice_id=?",
                String.class, id));
    }

    /** An official file-only detail has a fresh observation and persists its attachment. */
    @Test
    void attachmentOnlyNotice() {
        var attachment = new Attachment("公告 PDF", "https://cxcy.aust.edu.cn/official.pdf");
        assertEquals(1, service.ingest(batch(item("公告", "", List.of(attachment), true))).inserted());
        var entry = service.list(0, 1, null, null).items().getFirst();
        assertNotNull(entry.fetchedAt());
        assertEquals(List.of(attachment), service.detail(entry.id()).attachments());
        assertEquals("", service.detail(entry.id()).content());
    }
}
