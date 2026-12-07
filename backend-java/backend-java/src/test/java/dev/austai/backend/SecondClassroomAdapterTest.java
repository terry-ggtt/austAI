package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.LoginRequest;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.model.RankingScope;
import dev.austai.backend.secondclassroom.service.SecondClassroomTokenCipher;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;

import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;

class SecondClassroomAdapterTest {
    final SecondClassroomAdapter adapter = new SecondClassroomAdapter();

    /**
     * @param json synthetic fixture
     * @return exact decimal tree
     */
    JsonNode node(String json) {
        return AcademicFixtures.JSON.readTree(json);
    }

    /**
     * @param raw decimal text
     * @param expected parse status
     */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {"90|PARSED", "2.200000000000000001|PARSED", "not-number|INVALID"})
    void decimals(String raw, String expected) {
        var result = adapter.decimalText(node("{\"x\":\"" + raw + "\"}"), "x");
        assertEquals(raw, result.raw());
        assertEquals(expected, result.status());
        if (result.value() != null) assertEquals(new BigDecimal(raw), result.value());
    }

    /** Blank values must not silently become zero. */
    @Test
    void blankAndNull() {
        assertEquals("EMPTY", adapter.decimalText(node("{\"x\":\"\"}"), "x").status());
        assertEquals("MISSING", adapter.decimalText(node("{\"x\":null}"), "x").status());
    }

    /**
     * @param qualified observed raw qualification flag
     */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 7})
    void qualification(int qualified) {
        var row =
                adapter.transcript(
                        node(
                                "{\"minHours\":40.125,\"minScore\":0,\"isQualified\":"
                                        + qualified
                                        + ",\"type\":999,\"rtHours\":\"90\",\"rtScore\":\"2.2\"}"));
        assertEquals(qualified, row.isQualified());
        assertEquals(new BigDecimal("40.125"), row.minHours());
        assertEquals(999, row.type().asInt());
    }

    /** Validates empty pages and six independent categories, retaining unknown types. */
    @Test
    void sixCategoriesAndEmpty() {
        var n = AcademicFixtures.JSON.createObjectNode();
        n.put("total", 6);
        n.put("pageNum", 1);
        n.put("pageSize", 6);
        var list = n.putArray("list");
        for (int i = 0; i < 6; i++)
            list.addObject().put("classifyName", "synthetic-" + i).put("rtHours", "90");
        assertEquals(6, adapter.page(n, adapter::transcript).list().size());
        n.putArray("list");
        n.put("total", 0);
        assertTrue(adapter.page(n, adapter::transcript).list().isEmpty());
    }

    /** Preserves untruncated rich description, milliseconds, nulls and unknown status. */
    @Test
    void activity() {
        var n = AcademicFixtures.JSON.createObjectNode();
        n.put("id", 566950);
        n.put("name", "Synthetic");
        n.put("introduce", "<p>" + "x".repeat(5000) + "</p>");
        n.put("activityStatus", 999);
        n.put("startTime", 1794931200000L);
        n.putNull("address");
        n.put("unexpectedPrivateField", "secret");
        var dto = adapter.activity(n);
        assertEquals(5007, dto.introduce().length());
        assertEquals(999, dto.activityStatus().asInt());
        assertEquals(1794931200000L, dto.fields().get("startTime").asLong());
        assertTrue(dto.unmappedFields().contains("unexpectedPrivateField"));
        assertFalse(AcademicFixtures.JSON.writeValueAsString(dto).contains("secret"));
    }

    /** Same-name organizations remain distinct by ID. */
    @Test
    void organizations() {
        var list =
                adapter.array(
                        node(
                                "[{\"id\":1,\"name\":\"同名\",\"nature\":4},{\"id\":2,\"name\":\"同名\",\"nature\":7}]"),
                        adapter::organization);
        assertEquals(2, list.size());
        assertNotEquals(list.get(0).id(), list.get(1).id());
    }

    /** Rank precision and peer masking do not alter self identity. */
    @Test
    void ranks() {
        var n =
                node(
                        "{\"code\":\"2024000001\",\"rownum\":1.0,\"score\":15.0000000000001,\"hours\":600.0}");
        assertEquals("20****01", adapter.rank(n, "other").studentCode());
        assertEquals("2024000001", adapter.rank(n, "2024000001").studentCode());
        assertEquals(new BigDecimal("15.0000000000001"), adapter.rank(n, "other").score());
        assertEquals(0, BigDecimal.ONE.compareTo(adapter.rank(n, "other").rownum()));
    }

    /**
     * @param level unsupported scope
     */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 8, 11, 100})
    void unknownScope(int level) {
        assertThrows(SecondClassroomFailure.class, () -> RankingScope.from(level));
    }

    /**
     * @param level evidenced scope
     */
    @ParameterizedTest
    @ValueSource(ints = {9, 10})
    void scopes(int level) {
        assertEquals(level, RankingScope.from(level).level);
    }

    /**
     * @param payload malformed structure remains rejected
     */
    @ParameterizedTest
    @ValueSource(strings = {"{\"minHours\":\"40\"}", "{\"isQualified\":1.5}", "[]"})
    void typeMismatch(String payload) {
        assertThrows(SecondClassroomFailure.class, () -> adapter.transcript(node(payload)));
    }

    /** Encryption uses randomized nonces, authenticated owner binding and no key fallback. */
    @Test
    void encryption() {
        var c = new SecondClassroomTokenCipher("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        String first = c.encrypt("alice", "synthetic-token");
        assertFalse(first.contains("synthetic-token"));
        assertNotEquals(first, c.encrypt("alice", "synthetic-token"));
        assertEquals("synthetic-token", c.decrypt("alice", first));
        assertThrows(SecondClassroomFailure.class, () -> c.decrypt("bob", first));
        assertThrows(
                SecondClassroomFailure.class,
                () -> c.decrypt("alice", first.substring(0, first.length() - 2) + "xx"));
        assertThrows(
                SecondClassroomFailure.class,
                () -> new SecondClassroomTokenCipher("").requireKey());
        assertFalse(new LoginRequest("fake", "secret").toString().contains("secret"));
    }

    /**
     * Numeric hours remain exact; malformed scalar values are retained with an explicit conversion
     * status.
     */
    @Test
    void numericHoursCompatibility() {
        var result = adapter.transcript(node("{\"rtHours\":90,\"rtScore\":\"unavailable\"}"));
        assertEquals("90", result.rtHours().raw());
        assertEquals("PARSED", result.rtHours().status());
        assertEquals("INVALID", result.rtScore().status());
    }
}
