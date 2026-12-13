package dev.austai.backend.cpdaily;

import dev.austai.backend.security.model.AuthFailure;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.net.CookieManager;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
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
        when(response.body()).thenReturn(body);
        when(http.send(any(), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        return new CpdailyClient.Session(http, new CookieManager());
    }
}
