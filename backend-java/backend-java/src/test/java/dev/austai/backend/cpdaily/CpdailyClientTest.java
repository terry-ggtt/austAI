package dev.austai.backend.cpdaily;

import dev.austai.backend.security.model.AuthFailure;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.net.CookieManager;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.when;

class CpdailyClientTest {
    private final CpdailyClient client = new CpdailyClient(new ObjectMapper());

    @Test
    void leaveListTreatsSuccessfulHttpResponseWithLoggedOutMarkerAsExpiredSession() throws Exception {
        var session = sessionReturning("""
                {"code":0,"message":"successs","datas":{"WEC-HASLOGIN":false,"WEC-REDIRECTURL":"/portal/login"}}
                """);

        var failure = assertThrows(AuthFailure.class, () -> client.leave(session, "leave/stu/listOther", Map.of()));

        assertEquals(409, failure.status());
        assertEquals("CPDAILY_SESSION_REQUIRED", failure.getMessage());
    }

    @Test
    void ssoUsesOnlyTheKnownLoginEntryAndChecksTheCampusIdentity() throws Exception {
        var session = sessionReturning("""
                {"code":"0","datas":{"userId":"fixture","schoolName":"安徽理工大学"}}
                """);
        session.cookies().getCookieStore().add(URI.create(CpdailyClient.ORIGIN), new HttpCookie("MOD_AUTH_CAS", "fixture"));
        client.resume(session, "fixture");
        var requests = org.mockito.ArgumentCaptor.forClass(HttpRequest.class);
        verify(session.http(), times(2)).send(requests.capture(), any(HttpResponse.BodyHandler.class));
        var entry = requests.getAllValues().getFirst();
        assertEquals("GET", entry.method());
        assertEquals("aust.campusphere.net", entry.uri().getHost());
        assertEquals("/iap/login", entry.uri().getPath());
        assertEquals(CpdailyClient.LEAVE + "leave/stu/getStuBasicInfo", requests.getValue().uri().getPath());
        assertEquals("CPDAILY_ACCOUNT_MISMATCH",
                assertThrows(AuthFailure.class, () -> client.resume(session, "another")).getMessage());
    }

    @Test
    void leaveListReturnsNormalDataWithoutLoginMarker() throws Exception {
        var session = sessionReturning("""
                {"code":0,"datas":{"rows":[],"totalSize":0}}
                """);

        var result = client.leave(session, "leave/stu/listOther", Map.of());

        assertEquals(0, result.path("totalSize").intValue());
        assertEquals(0, result.path("rows").size());
    }

    private CpdailyClient.Session sessionReturning(String body) throws Exception {
        var http = mock(HttpClient.class);
        @SuppressWarnings("unchecked")
        var response = (HttpResponse<String>) mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.uri()).thenReturn(URI.create(CpdailyClient.ORIGIN + "/portal/login"));
        when(response.body()).thenReturn(body);
        when(http.send(any(), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        return new CpdailyClient.Session(http, new CookieManager());
    }
}
