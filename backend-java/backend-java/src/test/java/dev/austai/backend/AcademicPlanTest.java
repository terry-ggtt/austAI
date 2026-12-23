package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import dev.austai.backend.academic.adapter.*;
import dev.austai.backend.academic.client.*;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.academic.service.*;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

class AcademicPlanTest {
    /**
     * @param name synthetic resource name
     * @return decoded fixture
     * @throws Exception read failure
     */
    static JsonNode fixture(String name) throws Exception {
        try (var stream =
                AcademicPlanTest.class.getResourceAsStream(
                        "/academic/" + name + ".synthetic.json")) {
            return AcademicFixtures.JSON.readTree(stream);
        }
    }

    /**
     * Preserves nested courses and independent credits/compulsory/remark evidence.
     *
     * @throws Exception fixture failure
     */
    @Test
    void recursivePlan() throws Exception {
        var plan = new AcademicTrainingPlanAdapter().adapt(fixture("plan-tree"));
        assertEquals("Synthetic training plan", plan.name());
        assertEquals("major", plan.planType().asString());
        assertTrue(plan.courses().isEmpty());
        var root = plan.courseTree().getFirst();
        var course = root.groups().getFirst().courses().getFirst();
        assertEquals(new BigDecimal("20.00"), root.credits().value());
        assertEquals(new BigDecimal("2.125"), course.credits().value());
        assertEquals(133777, course.id().intValue());
        assertEquals("CODE-DIFFERENT", course.courseCode());
        assertEquals(false, course.compulsory().value());
        assertEquals("必选", course.remark().asString());
        assertTrue(plan.majorCourseSubstitutions().isEmpty());
        assertTrue(plan.studentCourseSubstitutions().isEmpty());
    }

    /**
     * Supports recursive list/text, missing textarea content, unknown types and bounds.
     *
     * @throws Exception fixture failure
     */
    @Test
    void recursiveDetail() throws Exception {
        var adapter = new AcademicTrainingPlanAdapter();
        var nodes = adapter.details(fixture("course-detail"));
        assertEquals(
                "合成文本",
                nodes.getFirst().children().getFirst().children().getFirst().content().asString());
        assertFalse(nodes.get(1).contentPresent());
        assertNull(nodes.get(1).content());
        assertEquals("future-kind", nodes.get(2).type());
        assertEquals("preserved", nodes.get(2).content().get("unverified").asString());
        assertTrue(adapter.details(AcademicFixtures.JSON.createArrayNode()).isEmpty());
        var deep = AcademicFixtures.JSON.createArrayNode();
        var cursor = deep;
        for (int i = 0; i < 35; i++) {
            cursor = cursor.addObject().put("type", "list").putArray("content");
        }
        assertEquals(
                "SCHOOL_READ_RESPONSE_INVALID",
                assertThrows(AcademicFailure.class, () -> adapter.details(deep)).code());
    }

    /**
     * Ownership is checked on each read before details; no code/type impersonation or stale cache.
     *
     * @throws Exception fixture failure
     */
    @Test
    void ownershipAndFailures() throws Exception {
        var sessions = mock(AcademicSessionService.class);
        var selection = mock(AcademicScheduleClient.class);
        var client = mock(AcademicReadClient.class);
        var school =
                new AcademicSession(
                        "s",
                        "name",
                        "owner",
                        "synthetic-token",
                        "synthetic-secret",
                        List.of("1"),
                        Instant.now().plusSeconds(60));
        when(sessions.require(null)).thenReturn(school);
        when(selection.project(school, null)).thenReturn("1");
        when(client.plan(school, "1")).thenReturn(fixture("plan-tree"));
        when(client.courseDetail(school, "133777", "major")).thenReturn(fixture("course-detail"));
        var service =
                new AcademicReadService(
                        sessions,
                        new AcademicAuthClient(mock(AcademicHttpClient.class)),
                        selection,
                        client,
                        new AcademicBuildingAdapter(),
                        new AcademicTrainingPlanAdapter(),
                        new AcademicCalendarAdapter(),
                        new AcademicGradeAdapter());
        assertEquals(3, service.courseDetail(null, null, "133777").size());
        assertEquals(
                "PLAN_COURSE_FORBIDDEN",
                assertThrows(
                                AcademicFailure.class,
                                () -> service.courseDetail(null, null, "CODE-DIFFERENT"))
                        .code());
        verify(client, times(1)).courseDetail(any(), anyString(), anyString());
        doThrow(new AcademicFailure("SCHOOL_TIMEOUT"))
                .when(client)
                .courseDetail(school, "133777", "major");
        assertEquals(
                "SCHOOL_TIMEOUT",
                assertThrows(
                                AcademicFailure.class,
                                () -> service.courseDetail(null, null, "133777"))
                        .code());
        doThrow(new AcademicFailure("SCHOOL_SESSION_REJECTED"))
                .when(client)
                .courseDetail(school, "133777", "major");
        assertEquals(
                "SCHOOL_REAUTHENTICATION_REQUIRED",
                assertThrows(
                                AcademicFailure.class,
                                () -> service.courseDetail(null, null, "133777"))
                        .code());
        verify(sessions).clear(school);
    }
}
