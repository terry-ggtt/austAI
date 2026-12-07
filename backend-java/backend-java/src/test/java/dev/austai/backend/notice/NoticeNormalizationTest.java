package dev.austai.backend.notice;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class NoticeNormalizationTest {
    /** Whitespace changes do not alter the business content representation. */
    @Test
    void whitespace() {
        assertEquals("中文 内容", NoticeService.norm(" 中文\n\t内容  "));
    }

    /** Query ordering and fragments normalize without assuming numeric path equivalence. */
    @Test
    void canonical() {
        assertEquals(
                "https://example.org/x?a=1&b=2",
                NoticeService.url("https://EXAMPLE.org/x?b=2&a=1#part"));
        assertNotEquals(
                NoticeService.url("https://example.org/info/1.htm"),
                NoticeService.url("https://example.org/content.jsp?wbnewsid=1"));
    }

    /** Stored URLs cannot carry credentials or executable/file schemes. */
    @Test
    void urls() {
        assertThrows(
                IllegalArgumentException.class, () -> NoticeService.url("javascript:alert(1)"));
        assertThrows(
                IllegalArgumentException.class,
                () -> NoticeService.url("https://user:password@example.org"));
    }

    /** CJK layout whitespace is equivalent; Latin words and table boundaries stay significant. */
    @Test
    void bodyStructure() {
        assertEquals(NoticeService.normalizeBody("中文  说明\r\n明天召开"),
                NoticeService.normalizeBody(" 中文说明 明天召开 "));
        assertEquals(NoticeService.normalizeBody("1. Check: 08: 30 （ 上午 ）"),
                NoticeService.normalizeBody("1.Check:08:30（上午）"));
        assertNotEquals(NoticeService.normalizeBody("3. 14"), NoticeService.normalizeBody("3.14"));
        assertNotEquals(NoticeService.normalizeBody("New York"),
                NoticeService.normalizeBody("NewYork"));
        assertEquals(NoticeService.normalizeBody("名称 | 值\r\n地点 | 东门"),
                NoticeService.normalizeBody("名称|值\n地点  |东门"));
        assertNotEquals(NoticeService.normalizeBody("名称 | 值\n地点 | 东门"),
                NoticeService.normalizeBody("名称 | 值 地点 | 东门"));
    }
}
