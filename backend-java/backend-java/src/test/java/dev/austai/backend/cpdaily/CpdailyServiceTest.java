package dev.austai.backend.cpdaily;

import dev.austai.backend.cpdaily.CpdailyService.*;
import dev.austai.backend.security.model.AuthFailure;
import dev.austai.backend.security.model.AuthenticatedUser;
import dev.austai.backend.user.dto.UserResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CpdailyServiceTest {
    private final Clock clock = Clock.fixed(Instant.parse("2030-03-03T02:00:00Z"), ZoneOffset.UTC);
    private final CpdailyClient api = mock(CpdailyClient.class);
    private final CpdailySessionStore store = mock(CpdailySessionStore.class);
    private final ObjectMapper json = new ObjectMapper();
    private final CpdailyService service = new CpdailyService(api, clock, store);
    private final AuthenticatedUser user = user("synthetic-user", "synthetic-student");
    private final CpdailyClient.Session session = mock(CpdailyClient.Session.class);

    @BeforeEach
    void setup() {
        when(api.login(eq(user.user().studentId()), anyString(), any())).thenReturn(session);
    }

    @Test
    void authorizationReusesTheCurrentDeviceSessionAndFailsClosedForOtherDevices() {
        var anotherDevice = new AuthenticatedUser(user.user(), UUID.randomUUID());
        assertEquals("NOT_BOUND", service.status(user).status());
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () -> service.leaves(anotherDevice, 1)).getMessage());
        var legacy = json.readValue("{\"password\":\"synthetic-password\"}", Login.class);
        assertEquals(Map.of("connected", true, "passwordVerified", true), service.login(user, legacy));
        assertEquals("CONNECTED", service.status(user).status());
        assertEquals(Map.of("connected", true), service.login(user, new Login("different-value")));
        verify(api, times(1)).login(eq(user.user().studentId()), anyString(), any());
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () -> service.leaves(anotherDevice, 1)).getMessage());
        service.disconnect(user);
        assertEquals("NOT_BOUND", service.status(user).status());
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () -> service.leaves(user, 1)).getMessage());
    }

    @Test
    void explicitPasswordVerificationRequiresFreshSchoolLoginEvenWhenConnected() {
        var movable = mock(Clock.class);
        when(movable.instant()).thenReturn(clock.instant());
        var local = new CpdailyService(api, movable, store);
        local.login(user, new Login("synthetic-password"));
        var input = json.readValue("{\"password\":\"new-value\",\"verifyPassword\":true}", Login.class);
        assertEquals("CPDAILY_LOGIN_RATE", assertThrows(AuthFailure.class, () -> local.login(user, input)).getMessage());
        when(movable.instant()).thenReturn(clock.instant().plusSeconds(61));
        assertEquals(Map.of("connected", true, "passwordVerified", true), local.login(user, input));
        verify(api).login(eq(user.user().studentId()), eq("new-value"), any());
    }

    @Test
    void rejectedPasswordVerificationPreservesExistingAuthorization() {
        var saved = new CpdailySessionStore.Saved(UUID.randomUUID(), clock.instant(), "synthetic");
        when(store.enabled()).thenReturn(true);
        when(store.find(user.id())).thenReturn(saved);
        when(store.restore(user.id(), saved, clock.instant())).thenReturn(session);
        assertTrue(service.sessionStatus(user).connected());
        when(api.login(anyString(), anyString(), any())).thenThrow(new AuthFailure(409, "CPDAILY_LOGIN_REJECTED"));
        assertEquals("CPDAILY_LOGIN_REJECTED", assertThrows(AuthFailure.class, () ->
                service.login(user, new Login("wrong-value", true))).getMessage());
        assertTrue(service.sessionStatus(user).connected());
        verify(store, never()).save(any(), any(), any());
        verify(store, never()).invalidate(any(), any());
        verify(store, never()).delete(any());
    }

    @Test
    void disconnectOnAnotherDeviceWinsOverLatePasswordLogin() throws Exception {
        when(store.enabled()).thenReturn(true);
        var other = new AuthenticatedUser(user.user(), UUID.randomUUID());
        var started = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        when(api.login(anyString(), anyString(), any())).thenAnswer(call -> {
            started.countDown();
            assertTrue(release.await(3, java.util.concurrent.TimeUnit.SECONDS));
            return session;
        });
        try (var executor = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var late = executor.submit(() -> assertThrows(AuthFailure.class, () ->
                    service.login(user, new Login("synthetic-password"))));
            try {
                assertTrue(started.await(3, java.util.concurrent.TimeUnit.SECONDS));
                assertEquals("CPDAILY_LOGIN_RATE", assertThrows(AuthFailure.class, () ->
                        service.login(other, new Login("duplicate", true))).getMessage());
                service.disconnect(other);
            } finally {
                release.countDown();
            }
            assertEquals("CPDAILY_SESSION_REQUIRED", late.get(3, java.util.concurrent.TimeUnit.SECONDS).getMessage());
        }
        verify(api, times(1)).login(anyString(), anyString(), any());
        verify(store).delete(user.id());
        verify(store, never()).save(any(), any(), any());
        assertFalse(service.sessionStatus(user).connected());
    }

    @Test
    void successfulQrHandoffSupersedesAnOutstandingPasswordLogin() {
        var other = new AuthenticatedUser(user.user(), UUID.randomUUID());
        var challenge = challenge("qr_during_password");
        when(api.startQrLogin()).thenReturn(challenge);
        when(api.pollQrLogin(challenge)).thenReturn(new CpdailyClient.QrPollResult(4, "https://aust.campusphere.net/"));
        when(api.completeQrLogin(eq(challenge), anyString(), eq(user.user().studentId()))).thenReturn(session);
        when(api.login(anyString(), anyString(), any())).thenAnswer(call -> {
            var qr = service.startQrLogin(other);
            awaitQr(() -> assertTrue(service.pollQrLogin(other, qr.qrId()).connected()));
            return session;
        });
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () ->
                service.login(user, new Login("synthetic-password"))).getMessage());
        assertFalse(service.sessionStatus(user).connected());
        assertTrue(service.sessionStatus(other).connected());
    }

    @Test
    void persistedAuthorizationSurvivesRestartAndIsInvalidatedWhenSchoolRejectsIt() {
        var generation = UUID.randomUUID();
        var saved = new CpdailySessionStore.Saved(generation, clock.instant(), "synthetic-ciphertext");
        when(store.enabled()).thenReturn(true);
        when(store.save(user.id(), session, clock.instant())).thenReturn(generation);
        service.login(user, new Login("synthetic-password"));
        when(store.find(user.id())).thenReturn(saved);
        when(store.restore(user.id(), saved, clock.instant())).thenReturn(session);
        var restarted = new CpdailyService(api, clock, store);
        var newLogin = new AuthenticatedUser(user.user(), UUID.randomUUID());
        assertEquals("UNKNOWN", restarted.status(newLogin).status());
        assertTrue(restarted.sessionStatus(newLogin).connected());
        verify(api).verifyIdentity(session, user.user().studentId());
        assertNull(restarted.sessionStatus(newLogin).expiresAt());
        assertFalse(restarted.sessionStatus(user("other-user", "other-student")).connected());
        when(api.leave(eq(session), eq("leave/stu/listOther"), any()))
                .thenThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED"));
        doThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED")).when(api).resume(session, user.user().studentId());
        assertThrows(AuthFailure.class, () -> restarted.leaves(newLogin, 1));
        verify(store).invalidate(user.id(), generation);
        verify(api, times(1)).login(anyString(), anyString(), any());
    }

    @Test
    void offlineVerificationRetainsCookiesAndResumesOnlyThroughVerifiedSso() {
        var saved = new CpdailySessionStore.Saved(UUID.randomUUID(), clock.instant(), "synthetic");
        when(store.enabled()).thenReturn(true);
        when(store.find(user.id())).thenReturn(saved);
        when(store.restore(user.id(), saved, clock.instant())).thenReturn(session);
        when(api.exportCookies(session, clock.instant())).thenReturn("before", "after");
        var replacement = UUID.randomUUID();
        when(store.refresh(user.id(), saved.generation(), "after", clock.instant())).thenReturn(replacement);
        when(api.verifyIdentity(session, user.user().studentId()))
                .thenThrow(new AuthFailure(502, "CPDAILY_UPSTREAM"))
                .thenThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED"));
        assertEquals("CPDAILY_UPSTREAM", assertThrows(AuthFailure.class, () -> service.sessionStatus(user)).getMessage());
        assertEquals("UNKNOWN", service.status(user).status());
        assertTrue(service.sessionStatus(user).connected());
        verify(api).resume(session, user.user().studentId());
        verify(store).refresh(user.id(), saved.generation(), "after", clock.instant());
        verify(store, never()).invalidate(any(), any());
        verify(api, never()).login(any(), any(), any());
    }

    @Test
    void onlyRetriesTheReadOnceAfterSchoolRecoversSession() {
        service.login(user, new Login("synthetic-password"));
        when(api.leave(eq(session), eq("leave/stu/listOther"), any()))
                .thenThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED"))
                .thenReturn(json.readTree("{\"rows\":[],\"totalSize\":0}"));
        assertTrue(service.leaves(user, 1).rows().isEmpty());
        verify(api).resume(session, user.user().studentId());
        verify(api, times(2)).leave(eq(session), eq("leave/stu/listOther"), any());
    }

    @Test
    void cookieSnapshotPreservesSecureScopeAndExpiryAcrossRestore() {
        var client = new CpdailyClient(json);
        var cookies = new java.net.CookieManager();
        var origin = java.net.URI.create(CpdailyClient.ORIGIN);
        var cookie = new java.net.HttpCookie("MOD_AUTH_CAS", "synthetic-cookie");
        cookie.setSecure(true);
        cookie.setHttpOnly(true);
        cookie.setPath("/");
        cookie.setMaxAge(3_600);
        cookies.getCookieStore().add(origin, cookie);
        var encoded = client.exportCookies(new CpdailyClient.Session(null, cookies), clock.instant());
        var restored = client.restoreCookies(encoded, clock.instant().plusSeconds(1_800));
        assertEquals(1_800, restored.cookies().getCookieStore().get(origin).getFirst().getMaxAge());
        assertTrue(restored.cookies().getCookieStore().get(origin).getFirst().getSecure());
        assertEquals(encoded, client.exportCookies(restored, clock.instant().plusSeconds(2_400)));
        assertNull(client.restoreCookies(encoded, clock.instant().plusSeconds(3_600)));
    }

    private CpdailyClient.QrChallenge challenge(String id) {
        return new CpdailyClient.QrChallenge(session, id, "https://api.campushoy.com/connect", "aW1n");
    }

    private void awaitQr(Runnable check) throws InterruptedException {
        long deadline = System.nanoTime() + 3_000_000_000L;
        while (true) {
            try { check.run(); return; }
            catch (AssertionError error) {
                if (System.nanoTime() > deadline) throw error;
                Thread.sleep(10);
            }
        }
    }

    @Test
    void qrLoginBindsOnlyToTheCurrentDeviceSessionAndVerifiesStudentIdentity() throws Exception {
        var challenge = challenge("qr_test_123");
        var confirm = new java.util.concurrent.CountDownLatch(1);
        when(api.startQrLogin()).thenReturn(challenge);
        when(api.pollQrLogin(challenge)).thenReturn(new CpdailyClient.QrPollResult(2, "")).thenAnswer(call -> {
            confirm.await(3, java.util.concurrent.TimeUnit.SECONDS);
            return new CpdailyClient.QrPollResult(4, "https://aust.campusphere.net/portal/login?code=ok");
        });
        when(api.completeQrLogin(eq(challenge), anyString(), eq("synthetic-student"))).thenReturn(session);
        var started = service.startQrLogin(user);
        assertEquals("qr_test_123", started.qrId());
        awaitQr(() -> assertEquals("SCANNED", service.pollQrLogin(user, started.qrId()).status()));
        confirm.countDown();
        // No further mobile polls while the user confirms in the official app.
        verify(api, timeout(3000)).completeQrLogin(eq(challenge), anyString(), eq("synthetic-student"));
        assertEquals("NOT_BOUND", service.status(user).status());
        var other = new AuthenticatedUser(user.user(), UUID.randomUUID());
        assertEquals("EXPIRED", service.pollQrLogin(other, started.qrId()).status());
        awaitQr(() -> assertTrue(service.pollQrLogin(user, started.qrId()).connected()));
        assertTrue(service.pollQrLogin(user, started.qrId()).connected());
        assertEquals("CONNECTED", service.status(user).status());
        verify(api, times(1)).completeQrLogin(eq(challenge), anyString(), anyString());
    }

    @Test
    void stalePollDoesNotInvalidateReplacementAndDisconnectStopsIt() throws Exception {
        var old = challenge("qr_old_1");
        var fresh = challenge("qr_new_2");
        when(api.startQrLogin()).thenReturn(old, fresh);
        when(api.pollQrLogin(old)).thenReturn(new CpdailyClient.QrPollResult(1, ""));
        when(api.pollQrLogin(fresh)).thenReturn(new CpdailyClient.QrPollResult(3, ""));
        service.startQrLogin(user);
        service.startQrLogin(user);
        assertEquals("EXPIRED", service.pollQrLogin(user, old.qrId()).status());
        awaitQr(() -> assertEquals("SCANNED", service.pollQrLogin(user, fresh.qrId()).status()));
        service.disconnect(user);
        assertEquals("EXPIRED", service.pollQrLogin(user, fresh.qrId()).status());
        verify(api, never()).completeQrLogin(any(), anyString(), anyString());
    }

    @Test
    void unknownQrStatusIsNotExpiryAndIdentityMismatchNeverBinds() throws Exception {
        var unknown = challenge("qr_unknown");
        var mismatch = challenge("qr_mismatch");
        var expired = challenge("qr_expired");
        when(api.startQrLogin()).thenReturn(unknown, mismatch, expired);
        when(api.pollQrLogin(unknown)).thenReturn(new CpdailyClient.QrPollResult(99, ""));
        when(api.pollQrLogin(mismatch)).thenReturn(new CpdailyClient.QrPollResult(4, "https://aust.campusphere.net/"));
        when(api.completeQrLogin(eq(mismatch), anyString(), anyString())).thenThrow(new AuthFailure(403, "CPDAILY_ACCOUNT_MISMATCH"));
        when(api.pollQrLogin(expired)).thenReturn(new CpdailyClient.QrPollResult(5, ""));
        service.startQrLogin(user);
        awaitQr(() -> assertEquals("CPDAILY_LOGIN_UNAVAILABLE", assertThrows(AuthFailure.class,
                () -> service.pollQrLogin(user, unknown.qrId())).getMessage()));
        service.startQrLogin(user);
        awaitQr(() -> assertEquals("CPDAILY_ACCOUNT_MISMATCH", assertThrows(AuthFailure.class,
                () -> service.pollQrLogin(user, mismatch.qrId())).getMessage()));
        service.startQrLogin(user);
        awaitQr(() -> assertEquals("EXPIRED", service.pollQrLogin(user, expired.qrId()).status()));
        assertEquals("NOT_BOUND", service.status(user).status());
    }

    @Test
    void captchaDoesNotRetry() {
        when(api.login(anyString(), anyString(), any())).thenThrow(new AuthFailure(409, "CPDAILY_CAPTCHA"));
        assertEquals("CPDAILY_CAPTCHA", assertThrows(AuthFailure.class, () ->
                service.login(user, new Login("synthetic-password"))).getMessage());
        assertEquals("CPDAILY_LOGIN_RATE", assertThrows(AuthFailure.class, () ->
                service.login(user, new Login("synthetic-password"))).getMessage());
        verify(api, times(1)).login(anyString(), anyString(), any());
    }

    @Test
    void previewIncludesCounselorAndCcPeopleAndConfirmConsumesOnce() {
        loginAndStubRules();
        response("leave/stu/obtainApproveFlow", """
                {
                  "approvers":[
                    {"userWid":"admin-1","userId":"t1","userName":"院级老师"},
                    {"userWid":"counselor-1","userId":"t2","userName":"张导员"}
                  ],
                  "approveNodes":[{"approveNode":[
                    {"nodeWid":"1002","nodeName":"院级管理员","approvers":[{"userWid":"admin-1","userId":"t1","userName":"院级老师"}]},
                    {"nodeWid":"1003","nodeName":"辅导员","approvers":[{"userWid":"counselor-1","userId":"t2","userName":"张导员"}]}
                  ]}]
                }
                """);
        var input = new LeaveInput(14, LocalDateTime.parse("2030-03-04T08:00"), LocalDateTime.parse("2030-03-04T09:00"),
                "这是用于测试请假申请的合成事由", false, "", "",
                List.of(
                        new CcPersonInput("cc_t1", "9001", "李老师", "李老师(9001)", 0),
                        new CcPersonInput("cc_s1", "2024001", "王班长", "王班长(2024001)", 1)
                ),
                List.of());
        var preview = service.preview(user, input);
        assertEquals("", preview.defaultApproverId());
        assertEquals(List.of("院级管理员", "辅导员"), preview.steps());
        assertTrue(preview.approvers().stream().anyMatch(a -> a.id().equals("counselor-1") && a.counselor()));

        assertThrows(AuthFailure.class, () -> service.confirm(user, new Confirm(preview.id(), "counselor-1", false)));
        verify(api, never()).apply(any(), any());
        assertEquals("CPDAILY_LEAVE_FIELDS", assertThrows(AuthFailure.class, () ->
                service.confirm(user, new Confirm(preview.id(), "foreign", true))).getMessage());
        when(api.apply(eq(session), any())).thenReturn(json.readTree("\"leave-fixture\""));
        response("leave/stu/detailOther", """
                {"detail":{"id":"leave-fixture","userId":"synthetic-student","status":"1",
                           "leaveName":"校内请假","leaveCreateTime":"2030-03-03 10:30","leaveReason":"合成事由"}}
                """);
        var receipt = service.confirm(user, new Confirm(preview.id(), "counselor-1", true));
        assertEquals("VERIFIED", receipt.verification());
        assertEquals("leave-fixture", receipt.id());
        assertEquals("1", receipt.detail().leave().status());
        assertEquals("2030-03-03 10:30", receipt.detail().leave().submittedAt());
        assertEquals("CPDAILY_PREVIEW_EXPIRED", assertThrows(AuthFailure.class, () ->
                service.confirm(user, new Confirm(preview.id(), "counselor-1", true))).getMessage());
        verify(api).apply(eq(session), argThat(payload -> {
            if (!(payload instanceof Map<?, ?> fields)) return false;
            var ccInfo = (Map<?, ?>) fields.get("ccInfo");
            return "t2".equals(fields.get("approverId"))
                    && Boolean.FALSE.equals(fields.get("uaIsCpadaily"))
                    && fields.get("location").equals(Map.of("address", "", "longitude", "", "latitude", ""))
                    && ((List<?>) ccInfo.get("teachers")).size() == 1
                    && ((List<?>) ccInfo.get("students")).size() == 1;
        }));
    }

    @Test
    void ccCandidatesMergeRecentAndSearchResults() {
        service.login(user, new Login("synthetic-password"));
        response("leave/stu/queryLeaveLastCcList", """
                {"teachers":[{"userWid":"tw1","userId":"101","userName":"陈老师","personType":0}],"students":[]}
                """);
        response("leave/stu/querySearchHistory4cc", """
                {"rows":[{"userWid":"tw2","userId":"102","userName":"周老师","personType":0}]}
                """);
        var recent = service.ccCandidates(user, "teacher", "");
        assertEquals(2, recent.size());
        assertEquals("上次抄送", recent.getFirst().source());

        response("leave/stu/searchTeacherOrStudent4cc", """
                {"rows":[{"userWid":"sw1","userId":"202401","userName":"林同学","name2Id":"林同学(202401)","personType":1}]}
                """);
        var searched = service.ccCandidates(user, "student", "林");
        assertEquals(1, searched.size());
        assertEquals("sw1", searched.getFirst().id());
        assertEquals(1, searched.getFirst().personType());
    }

    @Test
    void onlyVerifiedApprovedOrCompletedLeavesExposeTheOfficialShareUrl() {
        service.login(user, new Login("synthetic-password"));
        var data = """
                {"detail":{"id":"sample-1","userId":"synthetic-student","status":"%s"},
                 "leaveType": %s}
                """;
        var prefix = "https://aust.campusphere.net/wec-counselor-leave-apps/leave/share/index.html?id=sample-1&needApproval=";

        response("leave/stu/detailOther", data.formatted("1", "{\"needApproval\":1}"));
        assertNull(service.detail(user, "sample-1").shareUrl());
        response("leave/stu/detailOther", data.formatted("3", "{\"needApproval\":1}"));
        assertNull(service.detail(user, "sample-1").shareUrl());
        response("leave/stu/detailOther", data.formatted("2", "{\"needApproval\":1}"));
        assertEquals(prefix + "1", service.detail(user, "sample-1").shareUrl());
        response("leave/stu/detailOther", data.formatted("4", "{\"needApproval\":\"0\"}"));
        assertEquals(prefix + "0", service.detail(user, "sample-1").shareUrl());
        response("leave/stu/detailOther", data.formatted("2", "{}"));
        assertNull(service.detail(user, "sample-1").shareUrl());
        response("leave/stu/detailOther", data.formatted("2", "{\"needApproval\":1}")
                .replace("synthetic-student", "another-student"));
        assertEquals("CPDAILY_RECORD_MISSING", assertThrows(AuthFailure.class,
                () -> service.detail(user, "sample-1")).getMessage());
    }

    @Test
    void withdrawRespectsSchoolProhibition() {
        service.login(user, new Login("synthetic-password"));
        response("leave/stu/detailOther", """
                {"detail":{"id":"pending-1","userId":"synthetic-student","status":"1"},"condition":{"allowWithdraw":1}}
                """);
        assertFalse(service.detail(user, "pending-1").canWithdraw());
        assertEquals("CPDAILY_NOT_WITHDRAWABLE", assertThrows(AuthFailure.class, () ->
                service.withdraw(user, "pending-1", new WithdrawInput(true))).getMessage());
        verify(api, never()).withdraw(any(), any());
    }

    @Test
    void withdrawAndReportEnforceOwnershipStatusAndGeofence() {
        service.login(user, new Login("synthetic-password"));
        response("leave/stu/detailOther", """
                {"detail":{"id":"pending-1","userId":"synthetic-student","status":"1"},"condition":{"allowWithdraw":0}}
                """);
        when(api.withdraw(eq(session), any())).thenReturn(json.readTree("{\"id\":\"pending-1\"}"));
        assertEquals("WITHDRAWN", service.withdraw(user, "pending-1", new WithdrawInput(true)).get("status"));
        verify(api).withdraw(session, Map.of("id", "pending-1", "type", 1, "operType", 1));

        response("leave/stu/listOther", """
                {"totalSize":1,"rows":[{"id":"active-1","leaveType":"校内请假","status":"2","startTime":"12-07 14:00","endTime":"12-07 16:00","leaveReason":"合成原因至少十个字以上"}]}
                """);
        response("leave/stu/detailOther", """
                {
                  "detail":{"id":"active-1","userId":"synthetic-student","status":"2","outStatus":true,"leaveType":"校内请假","startDate":"12-07 14:00","endDate":"12-07 16:00","leaveReason":"合成原因至少十个字以上"},
                  "isReport":"1","recordStatus":"6",
                  "leaveType":{"code":14,"needApproval":1,"reportApply":0},
                  "reportPlaces":[{"address":"合成校方围栏","longitude":"0.0065","latitude":"0.006","radius":800}]
                }
                """);
        var unreported = service.unreported(user);
        assertEquals(1, unreported.items().size());
        assertTrue(unreported.ipHint().isEmpty());
        assertTrue(unreported.presetPlaces().isEmpty());
        assertTrue(unreported.items().getFirst().suggestedLongitude().isEmpty());

        assertEquals("CPDAILY_LOCATION_INVALID", assertThrows(AuthFailure.class, () ->
                service.report(user, "active-1", new ReportInput("位置", "0", "0", "BD09", 10.0, clock.instant(), "", true))).getMessage());
        assertEquals("CPDAILY_LOCATION_INVALID", assertThrows(AuthFailure.class, () ->
                service.report(user, "active-1", new ReportInput("位置", "0", "0", "WGS84", 10.0,
                        clock.instant().minusSeconds(61), "", true))).getMessage());

        assertEquals("CPDAILY_OUT_OF_RANGE", assertThrows(AuthFailure.class, () ->
                service.report(user, "active-1", new ReportInput("位置", "1", "1", "WGS84", 10.0, clock.instant(), "", true))).getMessage());
        verify(api, never()).report(any(), any());

        when(api.report(eq(session), any())).thenReturn(json.readTree("{}"));
        assertEquals("REPORTED", service.report(user, "active-1",
                new ReportInput("位置", "0", "0", "WGS84", 10.0, clock.instant(), "", true)).get("status"));
        verify(api).report(eq(session), argThat(value -> value instanceof Map<?, ?> fields
                && "0.006500".equals(fields.get("longitude")) && "0.006000".equals(fields.get("latitude"))
                && "合成校方围栏".equals(fields.get("reportLocation"))));
    }

    @Test
    void overdueCampusLeaveSurvivesPaginationAndUsesTheSameEligibilityForDetailAndReport() {
        service.login(user, new Login("synthetic-password"));
        when(api.leave(eq(session), eq("leave/stu/listOther"), any())).thenReturn(
                json.readTree("""
                        {"totalSize":21,"rows":[{"id":"denied","status":"3"},{"id":"done","status":"4"}]}
                        """), json.readTree("""
                        {"totalSize":21,"rows":[{"id":"overdue","status":"2","actStatus":"7"}]}
                        """));
        var overdue = """
                {"detail":{"id":"overdue","userId":"synthetic-student","status":"2","outStatus":false,
                   "startDate":"03-03 10:30","actEndTime":"03-03 11:30","actStatus":"6"},
                 "recordStatus":"7","isReport":"1","notOutReport":{"setedNotOutReport":1,"rule":1},
                 "leaveType":{"reportApply":0,"code":14}}
                """;
        response("leave/stu/detailOther", overdue);
        var page = service.unreported(user);
        assertFalse(page.partial());
        assertEquals(1, page.items().size());
        var detail = service.detail(user, "overdue");
        assertEquals(detail.leave(), page.items().getFirst().leave());
        assertTrue(detail.canReport());
        assertFalse(detail.canWithdraw());
        assertEquals("7", detail.leave().actStatus());
        assertEquals("", detail.leave().actualPeriod());
        assertFalse(detail.autoReport());
        assertEquals("REQUIRED", detail.reportScope());
        assertEquals("SELF", detail.reportRule());

        var position = new ReportInput("位置", "0", "0", "WGS84", 10.0, clock.instant(), "", true);
        for (var blocked : List.of(overdue.replace("\"isReport\":\"1\"", "\"isReport\":\"0\""),
                overdue.replace("\"status\":\"2\"", "\"status\":\"3\""),
                overdue.replace("\"status\":\"2\"", "\"status\":\"4\""),
                overdue.replace("\"outStatus\":false", "\"reportStatus\":\"1\""),
                overdue.replace("\"outStatus\":false", "\"reportStatus\":\"3\""),
                overdue.replace("\"recordStatus\":\"7\"", "\"recordStatus\":\"8\""),
                overdue.replace("\"isReport\":\"1\",", ""))) {
            response("leave/stu/detailOther", blocked);
            assertFalse(service.detail(user, "overdue").canReport());
            assertEquals("CPDAILY_NOT_REPORTABLE", assertThrows(AuthFailure.class,
                    () -> service.report(user, "overdue", position)).getMessage());
        }
        verify(api, never()).report(any(), any());
        assertTrue(service.unreported(user).partial());

        response("leave/stu/detailOther", overdue);
        when(api.report(eq(session), any())).thenReturn(json.readTree("{}"));
        assertEquals("REPORTED", service.report(user, "overdue", position).get("status"));
        verify(api, times(1)).report(eq(session), any());
    }

    @Test
    void reportScanSkipsClosedPhasesAndDistinguishesMissingRowsFromLostAuthorization() {
        service.login(user, new Login("synthetic-password"));
        response("leave/stu/listOther", """
                {"totalSize":3,"rows":[{"id":"closed","status":"2","actStatus":"8"},
                  {"id":"gone","status":"2"},{"id":"current","status":"7"}]}
                """);
        when(api.leave(session, "leave/stu/detailOther", Map.of("id", "gone")))
                .thenThrow(new AuthFailure(404, "CPDAILY_RECORD_MISSING"))
                .thenThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED"));
        when(api.leave(session, "leave/stu/detailOther", Map.of("id", "current"))).thenReturn(json.readTree("""
                {"detail":{"id":"current","userId":"synthetic-student","status":"2"},"isReport":1,"recordStatus":7}
                """));
        var result = service.unreported(user);
        assertTrue(result.partial());
        assertEquals(1, result.items().size());
        assertEquals("current", result.items().getFirst().leave().id());
        verify(api, never()).leave(session, "leave/stu/detailOther", Map.of("id", "closed"));
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () -> service.unreported(user)).getMessage());
    }

    @Test
    void expiredWriteIsNotReplayedEvenWhenNextReadCanRestoreTheSession() {
        loginAndStubRules();
        var preview = service.preview(user, sample());
        when(api.apply(eq(session), any())).thenThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED"));
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () ->
                service.confirm(user, new Confirm(preview.id(), "approver", true))).getMessage());
        verify(api, never()).resume(any(), anyString());
        when(api.verifyIdentity(eq(session), anyString())).thenThrow(new AuthFailure(409, "CPDAILY_SESSION_REQUIRED"));
        assertTrue(service.sessionStatus(user).connected());
        verify(api).resume(session, user.user().studentId());
        verify(api, times(1)).apply(eq(session), any());
    }

    @Test
    void renewalCannotOverwriteANewerAuthorizationOrUndoDisconnect() {
        var saved = new CpdailySessionStore.Saved(UUID.randomUUID(), clock.instant(), "old");
        when(store.enabled()).thenReturn(true);
        when(store.find(user.id())).thenReturn(saved);
        when(store.restore(user.id(), saved, clock.instant())).thenReturn(session);
        when(api.exportCookies(session, clock.instant())).thenReturn("old", "rotated");
        when(store.refresh(user.id(), saved.generation(), "rotated", clock.instant())).thenReturn(null);
        assertEquals("CPDAILY_SESSION_REQUIRED", assertThrows(AuthFailure.class, () -> service.leaves(user, 1)).getMessage());
        verify(store, never()).save(any(), any(), any());
        verify(store, never()).invalidate(any(), any());
        verify(api, never()).leave(any(), any(), any());
    }

    @Test
    void unknownWriteBlocksAnotherPreview() {
        loginAndStubRules();
        var preview = service.preview(user, sample());
        when(api.apply(eq(session), any())).thenThrow(new AuthFailure(502, "CPDAILY_WRITE_UNKNOWN"));
        assertEquals("CPDAILY_WRITE_UNKNOWN", assertThrows(AuthFailure.class, () ->
                service.confirm(user, new Confirm(preview.id(), "approver", true))).getMessage());
        assertEquals("CPDAILY_WRITE_UNKNOWN", assertThrows(AuthFailure.class, () -> service.preview(user, sample())).getMessage());
        verify(api, times(1)).apply(eq(session), any());
    }

    @Test
    void checkinUsesThePhoneCoordinatesAndPreservesTheOutsideFenceFlag() {
        service.login(user, new Login("synthetic-password"));
        when(api.api(eq(session), contains("/detailSignInstance"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("""
                        {"signWid":"t01","signInstanceWid":"r01","signStatus":"2","signPlaceSelected":[
                         {"address":"合成签到范围","longitude":"0.0065","latitude":"0.006","radius":500}]}
                        """));
        var inaccurate = new CheckinSubmitInput("位置", "1", "1", "WGS84", 70.0, clock.instant(), "", "", true);
        assertEquals("CPDAILY_LOCATION_INVALID", assertThrows(AuthFailure.class,
                () -> service.submitCheckin(user, "sign", "t01", "r01", inaccurate)).getMessage());
        verify(api, never()).api(any(), contains("/submitSign"), anyString(), any(), eq(true));

        var missingReason = new CheckinSubmitInput("位置", "1", "1", "WGS84", 15.0, clock.instant(), "", "  ", true);
        assertEquals("CPDAILY_CHECKIN_REASON_REQUIRED", assertThrows(AuthFailure.class,
                () -> service.submitCheckin(user, "sign", "t01", "r01", missingReason)).getMessage());
        verify(api, never()).api(any(), contains("/submitSign"), anyString(), any(), eq(true));

        var inside = new CheckinSubmitInput("位置", "0", "0", "WGS84", 15.0, clock.instant(), "", "旧说明", true);
        assertEquals("SIGNED", service.submitCheckin(user, "sign", "t01", "r01", inside).get("status"));
        verify(api).api(eq(session), contains("/submitSign"), anyString(), argThat(value ->
                value instanceof Map<?, ?> fields && "0.006500".equals(fields.get("longitude"))
                        && "0.006000".equals(fields.get("latitude")) && "合成签到范围".equals(fields.get("position"))
                        && "".equals(fields.get("abnormalReason")) && Integer.valueOf(0).equals(fields.get("isMalposition"))), eq(true));
        var outside = new CheckinSubmitInput("位置", "1", "1", "WGS84", 15.0, clock.instant(), "", " 实习 ", true);
        assertEquals("SIGNED", service.submitCheckin(user, "sign", "t01", "r01", outside).get("status"));
        verify(api).api(eq(session), contains("/submitSign"), anyString(), argThat(value ->
                value instanceof Map<?, ?> fields && Integer.valueOf(1).equals(fields.get("isMalposition"))
                        && "实习".equals(fields.get("abnormalReason")) && !"0.006500".equals(fields.get("longitude"))), eq(true));
    }

    @Test
    void checkinRechecksTheSameTaskAndDoesNotResubmitAfterAnOfficialSignIn() {
        service.login(user, new Login("synthetic-password"));
        var input = new CheckinSubmitInput("位置", "0", "0", "WGS84", 15.0, clock.instant(), "", "", true);
        when(api.api(eq(session), contains("/detailSignInstance"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("{\"signInstanceWid\":\"r01\",\"signWid\":\"other\",\"signStatus\":2}"))
                .thenReturn(json.readTree("{\"signInstanceWid\":\"r01\",\"signStatus\":1}"))
                .thenReturn(json.readTree("{\"signInstanceWid\":\"r01\",\"signStatus\":3}"))
                .thenReturn(json.readTree("{\"signInstanceWid\":\"r01\",\"signStatus\":4}"))
                .thenReturn(json.readTree("{\"signInstanceWid\":\"r01\"}"));
        when(api.api(eq(session), contains("/getStuSignInfosInOneDay"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("{\"unSignedTasks\":[]}"))
                .thenReturn(json.readTree("{\"unSignedTasks\":[{\"signWid\":\"t01\",\"signInstanceWid\":\"r01\"}]}"));
        assertEquals("CPDAILY_UPSTREAM", assertThrows(AuthFailure.class,
                () -> service.submitCheckin(user, "sign", "t01", "r01", input)).getMessage());
        assertEquals("SIGNED", service.submitCheckin(user, "sign", "t01", "r01", input).get("status"));
        for (int i = 0; i < 3; i++) {
            assertEquals("CPDAILY_CHECKIN_UNAVAILABLE", assertThrows(AuthFailure.class,
                    () -> service.submitCheckin(user, "sign", "t01", "r01", input)).getMessage());
        }
        verify(api, never()).api(any(), contains("/submitSign"), anyString(), any(), eq(true));
        assertEquals("SIGNED", service.submitCheckin(user, "sign", "t01", "r01", input).get("status"));
        verify(api).api(eq(session), endsWith("/stu/sign/submitSign"), anyString(), any(), eq(true));
    }

    @Test
    void queryDistinguishesAnEmptyChannelFromAChannelFailureAndSummarizesMonth() {
        service.login(user, new Login("synthetic-password"));
        when(api.api(eq(session), contains("/stu/sign/getStuSignInfosInOneDay"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("""
                        {"unSignedTasks":[{"signWid":"t01","signInstanceWid":"r01","taskName":"测试查寝"}]}
                        """));
        when(api.api(eq(session), contains("counselor-attendance-apps"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("{\"unSignedTasks\":[]}"));
        when(api.api(eq(session), contains("counselor-dorm-apps"), anyString(), any(), eq(false)))
                .thenThrow(new AuthFailure(502, "CPDAILY_UPSTREAM"));
        var result = service.today(user);
        assertEquals("r01", result.get(0).tasks().getFirst().instanceId());
        assertTrue(result.get(1).available());
        assertTrue(result.get(1).tasks().isEmpty());
        assertFalse(result.get(2).available());

        when(api.api(eq(session), contains("getStuIntervalMonths"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("{\"rows\":[{\"yearMonth\":\"2030-03\"},{\"yearMonth\":\"2030-02\"}]}"));
        when(api.api(eq(session), contains("getSignStatisticsInfoByMonth"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("{\"totalSignNum\":5,\"signNum\":4,\"unSignNum\":0,\"leaveNum\":1}"));
        when(api.api(eq(session), contains("getStuSignInfosByWeekMonth"), anyString(), any(), eq(false)))
                .thenReturn(json.readTree("{\"rows\":[{\"signedTasks\":[{\"signWid\":\"s1\",\"signInstanceWid\":\"i1\",\"taskName\":\"晚查寝\",\"signStatus\":\"1\"}]}]}"));
        var summary = service.checkinSummary(user, "sign", YearMonth.of(2030, 3));
        assertEquals(List.of("2030-03", "2030-02"), summary.availableMonths());
        assertEquals(4, summary.stats().signedCount());
        assertEquals(1, summary.tasks().size());
    }

    @Test
    void detailRequiresTheCurrentStudentAndReturnsDisplayFields() {
        service.login(user, new Login("synthetic-password"));
        response("leave/stu/detailOther", """
                {"detail":{"id":"record","userId":"another-student","status":"4"}}
                """);
        assertEquals("CPDAILY_RECORD_MISSING", assertThrows(AuthFailure.class, () ->
                service.detail(user, "record")).getMessage());
        response("leave/stu/detailOther", """
                {"detail":{"id":"record","userId":"synthetic-student","status":"4","outStatus":false,
                 "actStatus":"8","startDate":"03-03 10:30","actEndTime":"03-03 11:05",
                 "ccInfo":{"teachers":[{"userName":"刘老师"}],"students":[]}},
                 "notOutReport":{"setedNotOutReport":1,"rule":0},
                 "reportPlaces":[{"address":"测试围栏","longitude":"117.0","latitude":"32.0"}]}
                """);
        var detail = service.detail(user, "record");
        assertEquals("4", detail.leave().status());
        assertFalse(detail.autoReport());
        assertEquals("OUT_ONLY", detail.reportScope());
        assertFalse(detail.canReport());
        assertEquals("03-03 10:30 至 03-03 11:05", detail.leave().actualPeriod());
        assertEquals(List.of("测试围栏"), detail.reportPlaces());
        assertEquals(List.of("刘老师（老师）"), detail.ccNames());
    }

    @Test
    void approvesOnlyAfterTheReturnedDisclaimerIsExplicitlyAccepted() {
        loginAndStubRules();
        response("leave/checkApplyCondition", """
                {"allowLeave":0,"uploadlocation":0,"openDisclaimers":1,"disclaimers":"合成免责声明"}
                """);
        var preview = service.preview(user, sample());
        assertEquals("合成免责声明", preview.disclaimer());
        assertEquals("approver", preview.defaultApproverId());
        assertEquals("CPDAILY_DISCLAIMER_REQUIRED", assertThrows(AuthFailure.class,
                () -> service.confirm(user, new Confirm(preview.id(), "approver", true))).getMessage());
        verify(api, never()).apply(any(), any());
        when(api.apply(eq(session), any())).thenReturn(json.readTree("\"pending-fixture\""));
        response("leave/stu/detailOther", "null");
        var receipt = service.confirm(user, new Confirm(preview.id(), "approver", true, true));
        assertEquals("PENDING", receipt.verification());
        assertNull(receipt.detail());
        assertEquals("CPDAILY_WRITE_UNKNOWN", assertThrows(AuthFailure.class, () -> service.preview(user, sample())).getMessage());
        response("leave/stu/detailOther", """
                {"detail":{"id":"pending-fixture","userId":"another-student","status":"1"}}
                """);
        assertThrows(AuthFailure.class, () -> service.detail(user, "pending-fixture"));
        assertEquals("CPDAILY_WRITE_UNKNOWN", assertThrows(AuthFailure.class, () -> service.preview(user, sample())).getMessage());
        response("leave/stu/detailOther", """
                {"detail":{"id":"pending-fixture","userId":"synthetic-student","status":"1",
                 "approvers":[{"status":"1","approver":{"userName":"合成学生"},"createTime":"2030-03-03 10:30"}],
                 "applyLocation":{"address":"合成地点"},"dormitoryInfo":"合成宿舍"}}
                """);
        var detail = service.detail(user, "pending-fixture");
        assertEquals("合成地点", detail.applyLocation());
        assertEquals("合成宿舍", detail.dormitory());
        assertEquals("2030-03-03 10:30", detail.approvalTimeline().getFirst().time());
        assertNotNull(service.preview(user, sample()));
        verify(api, times(1)).apply(any(), any());
    }

    @Test
    void schoolAttendanceIsRequiredOnlyForOffCampusLeave() {
        loginAndStubRules();
        response("leave/stu/queryLeaveTypeCfg", """
                {"code":"14","wid":"fixture","enableAttach":0,"isOpenReason":0,"chooseAttendance":1}
                """);
        var basic = sample();
        assertNotNull(service.preview(user, basic));
        assertTrue(service.formRules(user, 14).chooseAttendance());
        var where = "合成省/合成市/合成区/合成地址";
        var missing = new LeaveInput(14, basic.start(), basic.end(), basic.reason(), true, where, "");
        assertEquals("CPDAILY_LEAVE_FIELDS", assertThrows(AuthFailure.class, () -> service.preview(user, missing)).getMessage());
        var input = new LeaveInput(14, basic.start(), basic.end(), basic.reason(), true, where, "", List.of(), List.of(), "0");
        var preview = service.preview(user, input);
        when(api.apply(eq(session), any())).thenReturn(json.readTree("\"attendance-fixture\""));
        response("leave/stu/detailOther", """
                {"detail":{"id":"attendance-fixture","userId":"synthetic-student","status":"1"}}
                """);
        assertEquals("VERIFIED", service.confirm(user, new Confirm(preview.id(), "approver", true)).verification());
        verify(api).apply(eq(session), argThat(payload -> payload instanceof Map<?, ?> fields
                && "0".equals(fields.get("isAttendance")) && where.equals(fields.get("destination"))));
    }

    @Test
    void leavesUnsupportedSchoolRulesBlockedBeforeWriting() {
        loginAndStubRules();
        response("leave/stu/queryHolidayAutoDefine", "[{}]");
        assertEquals("CPDAILY_LEAVE_QUESTIONS_REQUIRED",
                assertThrows(AuthFailure.class, () -> service.preview(user, sample())).getMessage());
        response("leave/stu/queryHolidayAutoDefine", "[]");
        response("leave/checkApplyCondition", "{\"allowLeave\":0,\"uploadlocation\":1}");
        assertTrue(service.formRules(user, 14).locationRequired());
        assertEquals("CPDAILY_LEAVE_LOCATION_REQUIRED",
                assertThrows(AuthFailure.class, () -> service.preview(user, sample())).getMessage());
        verify(api, never()).apply(any(), any());
    }

    @Test
    void usesFreshPhonePositionInAConfirmedLeave() {
        loginAndStubRules();
        response("leave/checkApplyCondition", "{\"allowLeave\":0,\"uploadlocation\":1}");
        var base = sample();
        var stale = new LeavePosition("115.4", "31.3", "WGS84", 18d, clock.instant().minusSeconds(61));
        var staleInput = new LeaveInput(14, base.start(), base.end(), base.reason(), false, "", "",
                List.of(), List.of(), null, stale);
        assertEquals("CPDAILY_LOCATION_INVALID", assertThrows(AuthFailure.class,
                () -> service.preview(user, staleInput)).getMessage());
        var fresh = new LeavePosition("115.4", "31.3", "WGS84", 18d, clock.instant());
        var preview = service.preview(user, new LeaveInput(14, base.start(), base.end(), base.reason(), false, "", "",
                List.of(), List.of(), null, fresh));
        verify(api, never()).apply(any(), any());

        when(api.apply(eq(session), any())).thenReturn(json.readTree("\"leave-fixture\""));
        response("leave/stu/detailOther", """
                {"detail":{"id":"leave-fixture","userId":"synthetic-student","status":"1","leaveName":"校内请假"}}
                """);
        assertEquals("VERIFIED", service.confirm(user, new Confirm(preview.id(), preview.defaultApproverId(), true)).verification());
        verify(api).apply(eq(session), argThat(payload -> {
            if (!(payload instanceof Map<?, ?> fields) || !(fields.get("location") instanceof Map<?, ?> location))
                return false;
            return Integer.valueOf(0).equals(fields.get("locationType"))
                    && Boolean.FALSE.equals(fields.get("uaIsCpadaily"))
                    && "手机实时定位".equals(location.get("address"))
                    && Math.abs(Double.parseDouble((String) location.get("longitude")) - 115.4) < 0.03
                    && Math.abs(Double.parseDouble((String) location.get("latitude")) - 31.3) < 0.03
                    && Double.parseDouble((String) location.get("longitude")) != 115.4;
        }));
    }

    @Test
    void acceptsOptionalAttachmentsAndRejectsForgedOrMislabeledImages() throws Exception {
        loginAndStubRules();
        var url = "https://wecres.campusphere.net/synthetic.jpg";
        var original = sample();
        var input = new LeaveInput(14, original.start(), original.end(), original.reason(), false, "", "",
                List.of(), List.of(url));
        assertEquals("CPDAILY_LEAVE_ATTACHMENT_REQUIRED",
                assertThrows(AuthFailure.class, () -> service.preview(user, input)).getMessage());
        var image = new java.awt.image.BufferedImage(2, 2, java.awt.image.BufferedImage.TYPE_INT_RGB);
        var output = new java.io.ByteArrayOutputStream();
        assertTrue(javax.imageio.ImageIO.write(image, "jpeg", output));
        var encoded = java.util.Base64.getEncoder().encodeToString(output.toByteArray());
        assertEquals("CPDAILY_ATTACHMENT_FORMAT", assertThrows(AuthFailure.class,
                () -> service.uploadAttachment(user, new UploadInput(encoded, "image/png", "leave"))).getMessage());
        when(api.uploadObs(eq(session), anyString(), anyString(), anyString(), any(byte[].class), eq("jpg"))).thenReturn(url);
        assertEquals(url, service.uploadAttachment(user, new UploadInput(encoded, "image/jpeg", "leave")).get("url"));
        assertNotNull(service.preview(user, input));
        response("leave/stu/queryLeaveTypeCfg", """
                {"code":"14","wid":"fixture","enableAttach":1,"isOpenReason":0,"chooseAttendance":0,"attachmentNumberLimit":2}
                """);
        assertTrue(service.formRules(user, 14).attachmentRequired());
        assertEquals(2, service.formRules(user, 14).maxAttachments());
        assertEquals("CPDAILY_LEAVE_ATTACHMENT_REQUIRED",
                assertThrows(AuthFailure.class, () -> service.preview(user, original)).getMessage());
        assertNotNull(service.preview(user, input));
        assertFalse(CpdailyClient.attachmentUrl("https://elsewhere.test/?url=https://wecres.campusphere.net/img"));
    }

    @Test
    void anotherAccountCannotConsumeThePreview() {
        loginAndStubRules();
        var preview = service.preview(user, sample());
        var other = user("separate-user", "separate-student");
        var otherSession = mock(CpdailyClient.Session.class);
        when(api.login(eq("separate-student"), anyString(), any())).thenReturn(otherSession);
        service.login(other, new Login("synthetic-password"));
        assertEquals("CPDAILY_PREVIEW_EXPIRED", assertThrows(AuthFailure.class,
                () -> service.confirm(other, new Confirm(preview.id(), "approver", true))).getMessage());
        verify(api, never()).apply(any(), any());
    }

    @Test
    void previewExpiresBeforeAnyUpstreamWrite() {
        loginAndStubRules();
        var instant = new java.util.concurrent.atomic.AtomicReference<>(clock.instant());
        var movable = new Clock() {
            @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(java.time.ZoneId zone) { return Clock.fixed(instant(), zone); }
            @Override public Instant instant() { return instant.get(); }
        };
        var local = new CpdailyService(api, movable, store);
        local.login(user, new Login("synthetic-password"));
        var preview = local.preview(user, sample());
        instant.set(clock.instant().plusSeconds(301));
        assertEquals("CPDAILY_PREVIEW_EXPIRED", assertThrows(AuthFailure.class,
                () -> local.confirm(user, new Confirm(preview.id(), "approver", true))).getMessage());
        verify(api, never()).apply(any(), any());
    }

    @Test
    void genericSchoolRejectionDoesNotProveNativeSignatureForLeaveApply() throws Exception {
        var http = mock(java.net.http.HttpClient.class);
        @SuppressWarnings("unchecked")
        var response = (java.net.http.HttpResponse<String>) mock(java.net.http.HttpResponse.class);
        when(http.send(any(java.net.http.HttpRequest.class),
                any(java.net.http.HttpResponse.BodyHandler.class))).thenReturn(response);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"code\":\"2210010000\",\"message\":\"synthetic rejection\"}");
        var client = new CpdailyClient(json);
        var upstream = new CpdailyClient.Session(http, new java.net.CookieManager());
        assertEquals("CPDAILY_APPLY_REJECTED", assertThrows(AuthFailure.class,
                () -> client.apply(upstream, Map.of())).getMessage());
        assertEquals("CPDAILY_NATIVE_SIGN_REQUIRED", assertThrows(AuthFailure.class,
                () -> client.report(upstream, Map.of())).getMessage());
        assertEquals("CPDAILY_SCHOOL_REJECTED", assertThrows(AuthFailure.class,
                () -> client.api(upstream, "/stu/sign/detailSignInstance", "/page", Map.of(), false)).getMessage());
        assertEquals("CPDAILY_CHECKIN_REJECTED", assertThrows(AuthFailure.class,
                () -> client.api(upstream, "/stu/sign/submitSign", "/page", Map.of(), true)).getMessage());
    }

    private void loginAndStubRules() {
        service.login(user, new Login("synthetic-password"));
        response("leave/queryLeaveTypes", "{\"leaveType\":[{\"code\":14,\"name\":\"校内请假\",\"reasonWordLimit\":10}]}");
        response("leave/checkApplyCondition", "{\"allowLeave\":0,\"uploadlocation\":0}");
        response("leave/stu/queryLeaveTypeCfg", """
                {"code":14,"wid":"fixture","enableAttach":0,"isOpenReason":0,"chooseAttendance":0}
                """);
        response("leave/stu/queryHolidayAutoDefine", "[]");
        response("leave/stu/checkOnceLeave", "null");
        response("leave/stu/obtainApproveFlow", """
                {"approvers":[{"userWid":"approver","userId":"approver-id","userName":"测试审批人"}]}
                """);
    }

    private void response(String path, String body) {
        when(api.leave(eq(session), eq(path), any())).thenReturn(json.readTree(body));
    }

    private static LeaveInput sample() {
        return new LeaveInput(14, LocalDateTime.parse("2030-03-04T08:00"), LocalDateTime.parse("2030-03-04T09:00"),
                "这是用于测试请假申请的合成事由", false, "", "");
    }

    private static AuthenticatedUser user(String id, String studentId) {
        return new AuthenticatedUser(new UserResponse(id, studentId, "测试账号"), UUID.randomUUID());
    }
}
