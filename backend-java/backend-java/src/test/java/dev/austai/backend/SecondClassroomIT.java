package dev.austai.backend;

import static dev.austai.backend.secondclassroom.client.SecondClassroomOperation.*;
import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import dev.austai.backend.secondclassroom.client.*;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.repository.SecondClassroomSessionRepository;
import dev.austai.backend.secondclassroom.service.SecondClassroomTokenCipher;

import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import tools.jackson.databind.JsonNode;

import java.util.*;

@TestPropertySource(
        properties = "aust.second-classroom.token-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
class SecondClassroomIT extends PostgresIntegrationSupport {
    @Autowired WebApplicationContext context;
    @Autowired SecondClassroomSessionRepository repository;
    @Autowired SecondClassroomTokenCipher cipher;
    @Autowired dev.austai.backend.secondclassroom.repository.SecondClassroomOperationRepository operations;
    @MockitoBean SecondClassroomHttpClient upstream;
    MockMvc mvc;
    String bearer;

    /** Sets up existing app identity with isolated synthetic school data. */
    @BeforeEach
    void setup() {
        fixtureJdbc.update("DELETE FROM second_classroom_operations");
        fixtureJdbc.update("DELETE FROM second_classroom_sessions");
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        bearer = "Bearer " + fixtureToken();
        when(upstream.request(eq(LOGIN), anyMap(), isNull()))
                .thenReturn(node("{\"access_token\":\"SYNTHETIC-JWT\"}"));
        when(upstream.request(eq(PROFILE), anyMap(), anyString()))
                .thenReturn(profile("10361", "local-demo"));
    }

    /** Cleans credentials so other suites can delete their fixture users. */
    @AfterEach
    void cleanup() {
        fixtureJdbc.update("DELETE FROM second_classroom_operations");
        fixtureJdbc.update("DELETE FROM second_classroom_sessions");
    }

    /** Prepare synthetic eligible data; all school operations remain mocked. */
    void enrollmentFixture() throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(eq(DETAIL), anyMap(), anyString())).thenReturn(node(
                "{\"id\":42,\"name\":\"Fixture activity\",\"enrollStartTime\":1,"
                + "\"enrollEndTime\":4102444800000,\"enrollMaterial\":0,\"activityStatus\":5}"));
        when(upstream.request(eq(ACTIVITIES), anyMap(), anyString())).thenReturn(node(
                "{\"total\":1,\"pageNum\":1,\"pageSize\":40,\"list\":[{\"id\":42,\"name\":\"Fixture activity\","
                + "\"activityStatus\":5,\"enrollStartTime\":1,\"enrollEndTime\":4102444800000,"
                + "\"isAbleEnroll\":1,\"isfull\":2,\"hours\":2.5,\"classifyName\":\"Fixture credits\"}]}"));
        when(upstream.request(eq(MY_ACTIVITIES), anyMap(), anyString()))
                .thenReturn(node("{\"total\":0,\"list\":[]}"));
        when(upstream.request(eq(ENROLL), anyMap(), anyString())).thenReturn(node("{\"applyStatus\":999}"));
        when(upstream.request(eq(PARTICIPANT), anyMap(), anyString())).thenReturn(node("{\"applyStatus\":999}"));
    }

    /** @param id idempotency key @return confirmed synthetic request, without school credentials */
    String enrollmentBody(UUID id) {
        return "{\"requestId\":\"" + id + "\",\"confirmed\":true,\"personMaterial\":[]}";
    }

    @Test
    void participantRequiresMembershipAndUsesMemberStatus() throws Exception {
        enrollmentFixture();
        when(upstream.request(eq(PARTICIPANT), anyMap(), anyString()))
                .thenReturn(node("{\"applyStatus\":3,\"signInCount\":1}"));
        String path = "/api/v1/second-classroom/activities/42/participant";
        mvc.perform(get(path).header("Authorization", bearer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.membership").value("ABSENT"))
                .andExpect(jsonPath("$.applyStatus").doesNotExist());
        verify(upstream, never()).request(eq(PARTICIPANT), anyMap(), anyString());
        when(upstream.request(eq(MY_ACTIVITIES), anyMap(), anyString()))
                .thenReturn(node("{\"total\":1,\"pageNum\":1,\"list\":[{\"id\":42,\"name\":\"Fixture\",\"applyStatus\":2,\"cancelStatus\":1}]}"));
        mvc.perform(get(path).header("Authorization", bearer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.membership").value("PRESENT"))
                .andExpect(jsonPath("$.applyLabel").value("报名已通过"))
                .andExpect(jsonPath("$.cancelLabel").value("取消报名待审核"))
                .andExpect(jsonPath("$.canRequestCancellation").value(false));
    }

    @Test
    void activitySectionsUseFixedReadOperations() throws Exception {
        enrollmentFixture();
        when(upstream.request(eq(ACTIVITY_CHOICES), eq(Map.of("moduleId", "1")), anyString()))
                .thenReturn(node("{\"sortArray\":[{\"id\":2,\"name\":\"最新\"}],\"filterArray\":[{\"id\":99,\"name\":\"Fixture\"}]}"));
        when(upstream.request(eq(ACTIVITY_MATERIALS), eq(Map.of("activityId", 42L, "collectStage", 1, "isTeam", 0)), anyString()))
                .thenReturn(node("[{\"filedName\":\"Fixture\",\"isRequired\":1,\"filedValue\":\"PRIVATE-FIXTURE\"}]"));
        when(upstream.request(eq(ACTIVITY_NOTICES), eq(Map.of("activityId", 42L, "pageNum", 1, "pageSize", 100)), anyString()))
                .thenReturn(node("{\"total\":1,\"pageNum\":1,\"pageSize\":100,\"list\":[{\"title\":\"Fixture notice\"}]}"));
        String path = "/api/v1/second-classroom/activities";
        mvc.perform(get(path).param("section", "choices").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.filterArray[0].id").value(99));
        mvc.perform(get(path + "/42").param("section", "materials").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].filedName").value("Fixture"))
                .andExpect(jsonPath("$.items[0].filedValue").doesNotExist());
        mvc.perform(get(path + "/42").param("section", "notices").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].title").value("Fixture notice"));
    }

    /** Accepted is not approved; both a replay and a new UUID must avoid a second school write. */
    @Test
    void enrollmentAcknowledgementAndDeduplication() throws Exception {
        enrollmentFixture();
        UUID request = UUID.randomUUID();
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                .contentType("application/json").content(enrollmentBody(request)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submission").value("ACKNOWLEDGED"))
                .andExpect(jsonPath("$.participant.applyStatus").value(999));
        for (UUID duplicate : List.of(request, UUID.randomUUID())) {
            mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                    .contentType("application/json").content(enrollmentBody(duplicate)))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("SECOND_CLASSROOM_DUPLICATE_OPERATION"));
        }
        verify(upstream, times(1)).request(eq(ENROLL), anyMap(), anyString());
    }

    /** Timeout is uncertain and must hold the durable activity lock against a new request. */
    @Test
    void uncertainEnrollmentCannotBeRetried() throws Exception {
        enrollmentFixture();
        when(upstream.request(eq(ENROLL), anyMap(), anyString())).thenThrow(new SecondClassroomFailure(TIMEOUT));
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                .contentType("application/json").content(enrollmentBody(UUID.randomUUID())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submission").value("UNKNOWN"));
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                .contentType("application/json").content(enrollmentBody(UUID.randomUUID())))
                .andExpect(status().isConflict());
        verify(upstream, times(1)).request(eq(ENROLL), anyMap(), anyString());
    }

    /** Reads live-equivalent list evidence again on submit, catching a quota change after confirmation UI. */
    @Test
    void enrollmentRechecksCurrentListAfterPreflight() throws Exception {
        enrollmentFixture();
        var preflight = mvc.perform(get("/api/v1/second-classroom/activities/42/preflight")
                .header("Authorization", bearer)).andExpect(status().isOk()).andReturn();
        var request = UUID.fromString(AcademicFixtures.JSON.readTree(preflight.getResponse().getContentAsString())
                .path("requestId").asText());
        when(upstream.request(eq(ACTIVITIES), anyMap(), anyString())).thenReturn(node(
                "{\"total\":1,\"pageNum\":1,\"pageSize\":40,\"list\":[{\"id\":42,\"name\":\"Fixture activity\","
                + "\"activityStatus\":5,\"isAbleEnroll\":0,\"isfull\":1}]}"));
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                .contentType("application/json").content(enrollmentBody(request)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("SECOND_CLASSROOM_ACTIVITY_FULL"));
        verify(upstream, never()).request(eq(ENROLL), anyMap(), anyString());
    }

    /** The authenticated query separates partial detail loss from upstream list failure. */
    @Test
    void recommendationsExposeOnlyConfirmedRowsAndReportFailures() throws Exception {
        enrollmentFixture();
        String path = "/api/v1/second-classroom/activities/recommendations";
        mvc.perform(get(path).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.eligibleCount").value(1))
                .andExpect(jsonPath("$.eligibleActivities[0].activity.credits[0].hours").value(2.5))
                .andExpect(jsonPath("$.queryStatus").value("SUCCESS"));
        when(upstream.request(eq(DETAIL), anyMap(), anyString())).thenThrow(new SecondClassroomFailure(TIMEOUT));
        mvc.perform(get(path).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.eligibleActivities").isEmpty())
                .andExpect(jsonPath("$.unknownCount").value(1)).andExpect(jsonPath("$.queryStatus").value("PARTIAL"));
        when(upstream.request(eq(ACTIVITIES), anyMap(), anyString())).thenThrow(new SecondClassroomFailure(NETWORK));
        mvc.perform(get(path).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.queryStatus").value("FAILED"));
    }

    /** A platform ignoring the keyword may return three unrelated pages before the only relevant row. */
    @Test
    void topicSearchChecksLaterPagesBeforeEligibility() throws Exception {
        enrollmentFixture();
        when(upstream.request(eq(ACTIVITIES), anyMap(), anyString())).thenAnswer(invocation -> {
            Map<String, Object> params = invocation.getArgument(1);
            int page = Integer.parseInt(params.get("pageNum").toString());
            int size = Integer.parseInt(params.get("pageSize").toString());
            var result = AcademicFixtures.JSON.createObjectNode();
            result.put("total", 3 * size + 1).put("pageNum", page).put("pageSize", size);
            var list = result.putArray("list");
            for (int i = 0; i < (page == 4 ? 1 : size); i++) {
                list.addObject().put("id", page == 4 ? 42 : 1000 + page * size + i)
                    .put("name", page == 4 ? "Fixture activity" : "Unrelated")
                    .put("activityStatus", 5).put("enrollStartTime", 1).put("enrollEndTime", 4102444800000L)
                    .put("isAbleEnroll", 1).put("isfull", 2).put("hours", 2.5).put("classifyName", "Fixture credits");
            }
            return result;
        });
        mvc.perform(get("/api/v1/second-classroom/activities/recommendations").header("Authorization", bearer)
                .param("search", "Fixture").param("mode", "ALL"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.eligibleActivities[0].activity.id").value("42"))
                .andExpect(jsonPath("$.otherActivities").isEmpty()).andExpect(jsonPath("$.queryStatus").value("SUCCESS"));
        verify(upstream, times(4)).request(eq(ACTIVITIES), argThat(map -> "Fixture".equals(map.get("search"))), anyString());
        verify(upstream, never()).request(eq(ENROLL), anyMap(), anyString());
    }

    /** Uses school labels, submits the known search and organization fields, and exposes pagination independently of matches. */
    @Test
    void browseFiltersKeepEvidenceAndUpstreamPage() throws Exception {
        enrollmentFixture();
        String path = "/api/v1/second-classroom/activities/browse";
        mvc.perform(get(path).header("Authorization", bearer).param("search", "Fixture")
                .param("organization", "Host").param("category", "Fixture credits"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].activity.id").value("42"))
                .andExpect(jsonPath("$.categories[0]").value("Fixture credits"));
        verify(upstream).request(eq(ACTIVITIES), argThat(map ->
                map.get("search").equals("Fixture") && map.get("organizationName").equals("Host")
                        && map.get("pageSize").equals(40)), anyString());
        mvc.perform(get(path).header("Authorization", bearer).param("start", "2027-03-01"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(get(path).header("Authorization", bearer).param("status", "CLOSED"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        verify(upstream, never()).request(eq(ENROLL), anyMap(), anyString());
    }

    /** @param page malformed, partial or already-participating data; no write may follow */
    @ParameterizedTest
    @ValueSource(strings = {"{\"total\":1,\"list\":[{\"id\":42}]}",
            "{\"total\":1,\"list\":[]}", "{\"total\":0,\"list\":[{\"id\":13}]}",
            "{\"total\":1,\"list\":[{\"id\":\"invalid\"}]}"})
    void enrollmentRequiresVerifiedAbsence(String page) throws Exception {
        enrollmentFixture();
        when(upstream.request(eq(MY_ACTIVITIES), anyMap(), anyString())).thenReturn(node(page));
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                .contentType("application/json").content(enrollmentBody(UUID.randomUUID())))
                .andExpect(status().isConflict());
        verify(upstream, never()).request(eq(ENROLL), anyMap(), anyString());
    }

    /** Explicit confirmation and authentication are required before any school request. */
    @Test
    void enrollmentRequiresConfirmation() throws Exception {
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll").header("Authorization", bearer)
                .contentType("application/json").content(enrollmentBody(UUID.randomUUID()).replace("true", "false")))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/second-classroom/activities/42/enroll")
                .contentType("application/json").content(enrollmentBody(UUID.randomUUID())))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(upstream);
    }

    /** Concurrent requests with different IDs can reserve only one school mutation across replicas. */
    @Test
    void concurrentEnrollmentReservations() throws Exception {
        var ready = new java.util.concurrent.CountDownLatch(2);
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Boolean> reserve = () -> {
                ready.countDown(); start.await();
                try { operations.reserve("local-demo", UUID.randomUUID(), 42, "ENROLL"); return true; }
                catch (SecondClassroomFailure error) {
                    assertEquals(DUPLICATE_OPERATION, error.kind()); return false;
                }
            };
            var first = pool.submit(reserve); var second = pool.submit(reserve);
            assertTrue(ready.await(3, java.util.concurrent.TimeUnit.SECONDS)); start.countDown();
            assertNotEquals(first.get(5, java.util.concurrent.TimeUnit.SECONDS), second.get(5, java.util.concurrent.TimeUnit.SECONDS));
        }
    }

    /**
     * @param json synthetic JSON
     * @return parsed fixture
     */
    JsonNode node(String json) {
        return AcademicFixtures.JSON.readTree(json);
    }

    /**
     * @param school synthetic school
     * @param code synthetic student
     * @return identity evidence
     */
    JsonNode profile(String school, String code) {
        return node(
                "{\"schoolId\":\""
                        + school
                        + "\",\"code\":\""
                        + code
                        + "\",\"id\":123,\"name\":\"Synthetic\",\"grade\":2024,\"phone\":\"DO-NOT-PERSIST\"}");
    }

    /**
     * @return login result
     * @throws Exception mock dispatch failure
     */
    ResultActions login() throws Exception {
        return mvc.perform(
                post("/api/v1/second-classroom/auth/login")
                        .header("Authorization", bearer)
                        .contentType("application/json")
                        .content(
                                "{\"studentCode\":\"local-demo\",\"password\":\"SYNTHETIC-PASSWORD&+%\"}"));
    }

    /**
     * Verifies successful login, encrypted storage, minimal response and live profile validation.
     *
     * @throws Exception dispatch error
     */
    @Test
    void loginAndMe() throws Exception {
        String response =
                login().andExpect(status().isOk())
                        .andExpect(jsonPath("$.authenticated").value(true))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertFalse(response.contains("JWT"));
        assertFalse(response.contains("PASSWORD"));
        assertFalse(response.contains("phone"));
        var row = repository.find("local-demo").orElseThrow();
        assertEquals("10361", row.schoolId());
        assertEquals("SYNTHETIC-JWT", cipher.decrypt("local-demo", row.encryptedToken()));
        String stored =
                fixtureJdbc.queryForObject(
                        "SELECT row_to_json(s)::text FROM second_classroom_sessions s WHERE"
                                + " user_id='local-demo'",
                        String.class);
        assertFalse(stored.contains("SYNTHETIC-JWT"));
        assertFalse(stored.contains("PASSWORD"));
        assertFalse(stored.contains("DO-NOT-PERSIST"));
        mvc.perform(get("/api/v1/second-classroom/me").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studentCode").value("local-demo"));
    }

    /**
     * @param school wrong school
     * @param code wrong account
     * @param expected safe code
     * @throws Exception dispatch error
     */
    @ParameterizedTest
    @CsvSource({"999,local-demo,SCHOOL_MISMATCH", "10361,another,ACCOUNT_MISMATCH"})
    void wrongIdentity(String school, String code, String expected) throws Exception {
        when(upstream.request(eq(PROFILE), anyMap(), anyString()))
                .thenReturn(profile(school, code));
        login().andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SECOND_CLASSROOM_" + expected));
        assertTrue(repository.find("local-demo").isEmpty());
    }

    /**
     * @param response token response
     * @throws Exception dispatch error
     */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "{}",
                "{\"access_token\":\"\"}",
                "{\"access_token\":null}",
                "{\"access_token\":123}"
            })
    void missingToken(String response) throws Exception {
        when(upstream.request(eq(LOGIN), anyMap(), isNull())).thenReturn(node(response));
        login().andExpect(status().isBadGateway());
        assertTrue(repository.find("local-demo").isEmpty());
        verify(upstream, never()).request(eq(PROFILE), anyMap(), anyString());
    }

    /**
     * Business rejection never retries or creates a binding.
     *
     * @throws Exception dispatch error
     */
    @Test
    void businessFailure() throws Exception {
        when(upstream.request(eq(LOGIN), anyMap(), isNull()))
                .thenThrow(new SecondClassroomFailure(BUSINESS));
        login().andExpect(status().isBadGateway());
        verify(upstream, times(1)).request(eq(LOGIN), anyMap(), isNull());
        assertTrue(repository.find("local-demo").isEmpty());
    }

    /**
     * HTTP 401 invalidates and erases encrypted token; app authentication remains active.
     *
     * @throws Exception dispatch error
     */
    @Test
    void expiredToken() throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(eq(PROFILE), anyMap(), anyString()))
                .thenThrow(new SecondClassroomFailure(UNAUTHORIZED));
        mvc.perform(get("/api/v1/second-classroom/me").header("Authorization", bearer))
                .andExpect(status().isConflict());
        var row = repository.find("local-demo").orElseThrow();
        assertEquals("INVALID", row.status());
        assertNull(row.encryptedToken());
        mvc.perform(get("/api/v1/second-classroom/config").header("Authorization", bearer))
                .andExpect(status().isConflict());
    }

    /**
     * A forbidden operation is not proof that a JWT expired.
     *
     * @throws Exception dispatch error
     */
    @Test
    void forbiddenPreservesSession() throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(eq(PROFILE), anyMap(), anyString()))
                .thenThrow(new SecondClassroomFailure(FORBIDDEN));
        mvc.perform(get("/api/v1/second-classroom/me").header("Authorization", bearer))
                .andExpect(status().isForbidden());
        assertEquals("ACTIVE", repository.find("local-demo").orElseThrow().status());
    }

    /**
     * Stale failure cannot invalidate a replacement generation.
     *
     * @throws Exception dispatch error
     */
    @Test
    void staleFailure() throws Exception {
        login().andExpect(status().isOk());
        var old = repository.find("local-demo").orElseThrow();
        login().andExpect(status().isOk());
        repository.invalidate(old);
        assertEquals("ACTIVE", repository.find("local-demo").orElseThrow().status());
    }

    /**
     * All module routes require application identity even for public upstream activities.
     *
     * @throws Exception dispatch error
     */
    @Test
    void anonymousRejected() throws Exception {
        for (String path :
                List.of(
                        "me",
                        "activities",
                        "activities/566950",
                        "organizations",
                        "transcript",
                        "rankings",
                        "rankings/self",
                        "config"))
            mvc.perform(get("/api/v1/second-classroom/" + path))
                    .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/api/v1/second-classroom/auth/login")
                                .contentType("application/json")
                                .content("{}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/second-classroom/auth/session"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(upstream);
    }

    /**
     * Unknown owner parameters cannot select another session; missing binding fails closed.
     *
     * @throws Exception dispatch error
     */
    @Test
    void isolation() throws Exception {
        login().andExpect(status().isOk());
        assertTrue(repository.find("bob").isEmpty());
        mvc.perform(get("/api/v1/second-classroom/me?userId=bob").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studentCode").value("local-demo"));
        mvc.perform(
                        delete("/api/v1/second-classroom/auth/session?userId=bob")
                                .header("Authorization", bearer))
                .andExpect(status().isNoContent());
        assertTrue(repository.find("local-demo").isEmpty());
        mvc.perform(get("/api/v1/second-classroom/me").header("Authorization", bearer))
                .andExpect(status().isConflict());
    }

    /**
     * Mismatched app student fails before school password request.
     *
     * @throws Exception dispatch error
     */
    @Test
    void cannotBindAnotherStudent() throws Exception {
        mvc.perform(
                        post("/api/v1/second-classroom/auth/login")
                                .header("Authorization", bearer)
                                .contentType("application/json")
                                .content("{\"studentCode\":\"bob\",\"password\":\"fake\"}"))
                .andExpect(status().isConflict());
        verifyNoInteractions(upstream);
    }

    /**
     * @param level verified class/major scope
     * @throws Exception dispatch error
     */
    @ParameterizedTest
    @ValueSource(ints = {9, 10})
    void achievements(int level) throws Exception {
        login().andExpect(status().isOk());
        var rank = node("{\"code\":\"local-demo\",\"rownum\":1.0,\"score\":15.25,\"hours\":600.0}");
        var page = AcademicFixtures.JSON.createObjectNode();
        page.put("total", 1);
        page.put("pageNum", 1);
        page.put("pageSize", 10);
        page.putArray("list").add(rank);
        when(upstream.request(eq(RANK), anyMap(), eq("SYNTHETIC-JWT"))).thenReturn(page);
        when(upstream.request(eq(SELF_RANK), anyMap(), eq("SYNTHETIC-JWT"))).thenReturn(rank);
        when(upstream.request(eq(TRANSCRIPT), anyMap(), eq("SYNTHETIC-JWT")))
                .thenReturn(node("{\"total\":0,\"pageNum\":1,\"pageSize\":10,\"list\":[]}"));
        mvc.perform(
                        get("/api/v1/second-classroom/rankings?level=" + level)
                                .header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.list[0].score").value(15.25));
        mvc.perform(
                        get("/api/v1/second-classroom/rankings/self?level=" + level)
                                .header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rownum").value(1.0));
        mvc.perform(get("/api/v1/second-classroom/transcript").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.list").isEmpty());
        verify(upstream).request(eq(SELF_RANK), eq(Map.of("level", level)), eq("SYNTHETIC-JWT"));
    }

    /**
     * Invalid filters and scope never reach the platform.
     *
     * @throws Exception dispatch error
     */
    @Test
    void validation() throws Exception {
        for (String path :
                List.of(
                        "rankings?level=8",
                        "rankings/self?level=11",
                        "transcript?scoreStatus=2",
                        "activities?pageSize=101",
                        "activities?userId=bob",
                        "activities?activityTime=-1",
                        "organizations?nature=99",
                        "activities/0"))
            mvc.perform(get("/api/v1/second-classroom/" + path).header("Authorization", bearer))
                    .andExpect(status().isBadRequest());
        verifyNoInteractions(upstream);
    }

    /**
     * Activity, detail, organizations and settings use DTO projections.
     *
     * @throws Exception dispatch error
     */
    @Test
    void readRoutes() throws Exception {
        login().andExpect(status().isOk());
        var activity = node("{\"id\":566950,\"name\":\"Synthetic\",\"activityStatus\":999}");
        var page = AcademicFixtures.JSON.createObjectNode();
        page.put("total", 1);
        page.put("pageNum", 1);
        page.put("pageSize", 10);
        page.putArray("list").add(activity);
        when(upstream.request(eq(ACTIVITIES), anyMap(), eq("SYNTHETIC-JWT"))).thenReturn(page);
        when(upstream.request(eq(DETAIL), anyMap(), eq("SYNTHETIC-JWT"))).thenReturn(activity);
        when(upstream.request(eq(ORGANIZATIONS), anyMap(), eq("SYNTHETIC-JWT")))
                .thenReturn(node("[]"));
        mvc.perform(
                        get("/api/v1/second-classroom/activities?activityTime=1794931200000")
                                .header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.list[0].activityStatus").value(999));
        mvc.perform(
                        get("/api/v1/second-classroom/activities/566950")
                                .header("Authorization", bearer))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/second-classroom/organizations").header("Authorization", bearer))
                .andExpect(status().isOk());
        verify(upstream)
                .request(
                        eq(ACTIVITIES),
                        eq(
                                Map.ofEntries(
                                        Map.entry("pageNum", 1),
                                        Map.entry("pageSize", 10),
                                        Map.entry("search", ""),
                                        Map.entry("sortType", 1),
                                        Map.entry("classifyId", 0),
                                        Map.entry("status", "4,5,6,7"),
                                        Map.entry("level", 0),
                                        Map.entry("organizationName", ""),
                                        Map.entry("fieldType", "activity_iseErollment"),
                                        Map.entry("keyWord", "switch"),
                                        Map.entry("activityTime", 1794931200000L))),
                        eq("SYNTHETIC-JWT"));
        login().andExpect(status().isOk());
        when(upstream.request(eq(CONFIG), anyMap(), anyString()))
                .thenReturn(node("{\"hourUnit\":\"学时\",\"waysConvert\":999}"));
        when(upstream.request(eq(UNIT), anyMap(), anyString()))
                .thenReturn(node("{\"id\":1,\"name\":\"学分\",\"des\":\"评分计量单位\"}"));
        mvc.perform(get("/api/v1/second-classroom/config").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scoreUnits[0].name").value("学分"));
    }

    /**
     * Two app users never share credentials or deletion targets.
     *
     * @throws Exception dispatch error
     */
    @Test
    void twoUserSessions() throws Exception {
        login().andExpect(status().isOk());
        var codec = new dev.austai.backend.security.service.TokenCodec();
        String bobToken = codec.generate();
        fixtureJdbc.update(
                "INSERT INTO"
                    + " auth_sessions(id,user_id,token_hash,device_label,created_at,expires_at)"
                    + " VALUES (?,'bob',?,'synthetic',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval"
                    + " '1 day')",
                UUID.randomUUID(),
                codec.hash(bobToken));
        String bob = "Bearer " + bobToken;
        mvc.perform(
                        get("/api/v1/second-classroom/me?userId=local-demo")
                                .header("Authorization", bob))
                .andExpect(status().isConflict());
        when(upstream.request(eq(LOGIN), anyMap(), isNull()))
                .thenReturn(node("{\"access_token\":\"BOB-SYNTHETIC-JWT\"}"));
        when(upstream.request(eq(PROFILE), anyMap(), eq("BOB-SYNTHETIC-JWT")))
                .thenReturn(
                        node(
                                "{\"schoolId\":10361,\"code\":\"bob\",\"id\":456,\"name\":\"Synthetic"
                                    + " Bob\"}"));
        mvc.perform(
                        post("/api/v1/second-classroom/auth/login")
                                .header("Authorization", bob)
                                .contentType("application/json")
                                .content("{\"studentCode\":\"bob\",\"password\":\"fake\"}"))
                .andExpect(status().isOk());
        mvc.perform(
                        get("/api/v1/second-classroom/me?userId=local-demo")
                                .header("Authorization", bob))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studentCode").value("bob"));
        mvc.perform(get("/api/v1/second-classroom/me?userId=bob").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studentCode").value("local-demo"));
        mvc.perform(
                        delete("/api/v1/second-classroom/auth/session?userId=local-demo")
                                .header("Authorization", bob))
                .andExpect(status().isNoContent());
        assertTrue(repository.find("local-demo").isPresent());
        assertTrue(repository.find("bob").isEmpty());
    }

    /**
     * Missing second-classroom binding fails locally for all three reads.
     *
     * @throws Exception mock dispatch error
     */
    @Test
    void activityReadsRequireBinding() throws Exception {
        for (String path : List.of("activities", "activities/566950", "organizations")) {
            mvc.perform(get("/api/v1/second-classroom/" + path).header("Authorization", bearer))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("SECOND_CLASSROOM_NOT_BOUND"));
        }
        verifyNoInteractions(upstream);
    }

    @Test
    void activitySnapshotRetainsSuccessThroughFailureAndRecovers() throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(eq(ACTIVITIES), anyMap(), eq("SYNTHETIC-JWT")))
                .thenReturn(node("{\"total\":0,\"pageNum\":1,\"pageSize\":10,\"list\":[]}"))
                .thenThrow(new SecondClassroomFailure(UPSTREAM))
                .thenReturn(node("{\"total\":0,\"pageNum\":1,\"pageSize\":10,\"list\":[]}"));
        var read = get("/api/v1/second-classroom/activities").header("Authorization", bearer);
        var sync = get("/api/v1/second-classroom/sync-status").header("Authorization", bearer);
        mvc.perform(read).andExpect(status().isOk());
        mvc.perform(read).andExpect(status().isBadGateway());
        mvc.perform(sync).andExpect(status().isOk()).andExpect(jsonPath("$[0].status").value("FAILED"))
                .andExpect(jsonPath("$[0].lastSuccessAt").isNotEmpty()).andExpect(jsonPath("$[0].errorCode").value("UPSTREAM"));
        mvc.perform(read).andExpect(status().isOk());
        mvc.perform(sync).andExpect(status().isOk()).andExpect(jsonPath("$[0].status").value("SUCCESS"))
                .andExpect(jsonPath("$[0].errorCode").isEmpty());
    }

    /**
     * Default list parameters are complete, date-free and overridable.
     *
     * @throws Exception mock dispatch error
     */
    @Test
    void activityDefaultsAndOverrides() throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(eq(ACTIVITIES), anyMap(), eq("SYNTHETIC-JWT")))
                .thenReturn(node("{\"total\":0,\"pageNum\":2,\"pageSize\":5,\"list\":[]}"));
        mvc.perform(
                        get("/api/v1/second-classroom/activities?pageNum=2&pageSize=5&search=synthetic&status=4&level=1")
                                .header("Authorization", bearer))
                .andExpect(status().isOk());
        verify(upstream)
                .request(
                        eq(ACTIVITIES),
                        eq(
                                Map.ofEntries(
                                        Map.entry("pageNum", 2),
                                        Map.entry("pageSize", 5),
                                        Map.entry("search", "synthetic"),
                                        Map.entry("sortType", 1),
                                        Map.entry("classifyId", 0),
                                        Map.entry("status", "4"),
                                        Map.entry("level", 1),
                                        Map.entry("organizationName", ""),
                                        Map.entry("fieldType", "activity_iseErollment"),
                                        Map.entry("keyWord", "switch"))),
                        eq("SYNTHETIC-JWT"));
    }

    /**
     * Activity and organization failures use the same generation-aware invalidation as personal
     * reads.
     *
     * @param path protected read route
     * @throws Exception mock dispatch error
     */
    @ParameterizedTest
    @ValueSource(strings = {"activities", "activities/566950", "organizations"})
    void activityReadExpiry(String path) throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(any(SecondClassroomOperation.class), anyMap(), eq("SYNTHETIC-JWT")))
                .thenThrow(new SecondClassroomFailure(UNAUTHORIZED));
        mvc.perform(get("/api/v1/second-classroom/" + path).header("Authorization", bearer))
                .andExpect(status().isConflict());
        assertEquals("INVALID", repository.find("local-demo").orElseThrow().status());
    }

    /**
     * Verified cancellation application requires active participation, non-blank applyInfo,
     * explicit confirmation, and durable deduplication; never implies audit approval.
     */
    @Test
    void cancellationApplicationRequiresParticipationReasonAndDeduplicates() throws Exception {
        login().andExpect(status().isOk());
        when(upstream.request(eq(MY_ACTIVITIES), anyMap(), anyString()))
                .thenReturn(node("{\"total\":0,\"list\":[]}"));
        when(upstream.request(eq(PARTICIPANT), anyMap(), anyString()))
                .thenReturn(node("{\"applyStatus\":5,\"cancelStatus\":1}"));
        when(upstream.request(eq(CANCEL), anyMap(), anyString()))
                .thenReturn(node("null"));

        String path = "/api/v1/second-classroom/activities/42/cancel";
        mvc.perform(post(path).contentType("application/json")
                .content("{\"requestId\":\"" + UUID.randomUUID() + "\",\"confirmed\":true,\"applyInfo\":\"时间冲突\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                .content("{\"requestId\":\"" + UUID.randomUUID() + "\",\"confirmed\":true,\"applyInfo\":\"  \"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                .content("{\"requestId\":\"" + UUID.randomUUID() + "\",\"confirmed\":true,\"applyInfo\":\"时间冲突\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SECOND_CLASSROOM_NOT_PARTICIPATING"));

        when(upstream.request(eq(MY_ACTIVITIES), anyMap(), anyString()))
                .thenReturn(node("{\"total\":1,\"list\":[{\"id\":42}]}"));
        UUID requestId = UUID.randomUUID();
        mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                .content("{\"requestId\":\"" + requestId + "\",\"confirmed\":true,\"applyInfo\":\"误报异地校区\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.submission").value("ACKNOWLEDGED"))
                .andExpect(jsonPath("$.participant.cancelStatus").value(1));
        verify(upstream, times(1)).request(eq(CANCEL), eq(Map.of("id", 42L, "applyInfo", "误报异地校区")), anyString());

        mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                .content("{\"requestId\":\"" + UUID.randomUUID() + "\",\"confirmed\":true,\"applyInfo\":\"误报异地校区\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SECOND_CLASSROOM_DUPLICATE_OPERATION"));
        verify(upstream, times(1)).request(eq(CANCEL), anyMap(), anyString());
    }

    /**
     * Captured pages can omit page metadata; cancellation query omits speculative filters. @throws
     * Exception dispatch failure
     */
    @Test
    void memberReadContracts() throws Exception {
        login();
        when(upstream.request(eq(MY_ACTIVITIES), anyMap(), anyString()))
                .thenReturn(node("{\"total\":0,\"list\":[]}"));
        when(upstream.request(eq(NOTICES), anyMap(), anyString()))
                .thenReturn(
                        node(
                                "{\"total\":1,\"list\":[{\"id\":1,\"content\":\"Synthetic\",\"extras\":{\"jumpInfo\":5019781}}]}"));
        when(upstream.request(eq(UNREAD), anyMap(), anyString()))
                .thenReturn(node("{\"unReadCount\":0}"));
        mvc.perform(
                        get("/api/v1/second-classroom/my-activities?category=cancelled")
                                .header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageNum").value(1));
        verify(upstream)
                .request(
                        eq(MY_ACTIVITIES),
                        eq(Map.of("pageNum", 1, "pageSize", 10, "applyStatus", "")),
                        anyString());
        mvc.perform(get("/api/v1/second-classroom/notices").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.list[0].extras.jumpInfo").value(5019781));
        mvc.perform(get("/api/v1/second-classroom/notices/unread").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unReadCount").value(0));
        mvc.perform(get("/api/v1/second-classroom/my-activities"))
                .andExpect(status().isUnauthorized());
    }

    /**
     * Dynamic integrity rules, empty appeal capture, module switches and config cache. @throws
     * Exception dispatch failure
     */
    @Test
    void integrityAndConfigContracts() throws Exception {
        login();
        when(upstream.request(eq(CREDIT_RULES), anyMap(), anyString()))
                .thenReturn(
                        node("[{\"id\":1,\"grade\":\"合成等级\",\"minScore\":80,\"maxScore\":89}]"));
        when(upstream.request(eq(UNIT), anyMap(), anyString()))
                .thenReturn(node("[{\"des\":\"黑名单\",\"name\":\"7\",\"id\":\"day\"}]"));
        when(upstream.request(eq(APPEALS), anyMap(), anyString()))
                .thenReturn(node("{\"total\":0,\"list\":[]}"));
        when(upstream.request(eq(MODULES), anyMap(), anyString()))
                .thenReturn(node("{\"sport\":999}"));
        when(upstream.request(eq(CONFIG), anyMap(), anyString()))
                .thenReturn(node("{\"name\":\"Synthetic\",\"decimalPlaces\":2}"));
        mvc.perform(get("/api/v1/second-classroom/integrity").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blacklistStatus").value("UNVERIFIED"))
                .andExpect(jsonPath("$.rules[0].minScore").value(80));
        mvc.perform(get("/api/v1/second-classroom/appeals").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.list").isEmpty());
        mvc.perform(get("/api/v1/second-classroom/modules").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sport").value(999));
        for (int i = 0; i < 2; i++)
            mvc.perform(get("/api/v1/second-classroom/config").header("Authorization", bearer))
                    .andExpect(status().isOk());
        verify(upstream, times(1)).request(eq(CONFIG), anyMap(), anyString());
    }

    /** Verify explicit current-owner handoff, no-cache headers, identity checks and minimal profile. */
    @Test
    void officialBrowserSessionIsExplicitVerifiedAndNotCached() throws Exception {
        mvc.perform(post("/api/v1/second-classroom/auth/web-session").contentType("application/json")
                .content("{\"confirmed\":true}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/second-classroom/auth/web-session").header("Authorization", bearer)
                .contentType("application/json").content("{\"confirmed\":true}"))
                .andExpect(status().isConflict());
        login().andExpect(status().isOk());
        mvc.perform(post("/api/v1/second-classroom/auth/web-session").header("Authorization", bearer)
                .contentType("application/json").content("{\"confirmed\":false}"))
                .andExpect(status().isBadRequest());
        var result = mvc.perform(post("/api/v1/second-classroom/auth/web-session?userId=bob")
                .header("Authorization", bearer).contentType("application/json").content("{\"confirmed\":true}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.url").value("https://win.9xueqi.com/#/home"))
                .andExpect(jsonPath("$.storage.Token").value("SYNTHETIC-JWT"))
                .andExpect(jsonPath("$.storage.schoolId").value("10361"))
                .andExpect(jsonPath("$.storage.stuCode").value("local-demo"))
                .andExpect(jsonPath("$.storage.phone").doesNotExist()).andReturn();
        assertFalse(result.getResponse().getContentAsString().contains("DO-NOT-PERSIST"));
        when(upstream.request(eq(PROFILE), anyMap(), anyString())).thenReturn(profile("10361", "bob"));
        mvc.perform(post("/api/v1/second-classroom/auth/web-session").header("Authorization", bearer)
                .contentType("application/json").content("{\"confirmed\":true}"))
                .andExpect(status().isConflict());
        when(upstream.request(eq(PROFILE), anyMap(), anyString())).thenThrow(new SecondClassroomFailure(UNAUTHORIZED));
        mvc.perform(post("/api/v1/second-classroom/auth/web-session").header("Authorization", bearer)
                .contentType("application/json").content("{\"confirmed\":true}"))
                .andExpect(status().isConflict());
        assertEquals("INVALID", repository.find("local-demo").orElseThrow().status());
        assertEquals("WebSession[REDACTED]", new dev.austai.backend.secondclassroom.dto.SecondClassroomModels.WebSession(
                "https://win.9xueqi.com/#/home", Map.of("Token", "SYNTHETIC-JWT")).toString());
    }

}
