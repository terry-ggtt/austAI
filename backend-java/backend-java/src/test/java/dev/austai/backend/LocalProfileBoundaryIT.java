package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.test.context.ActiveProfiles;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

@ActiveProfiles(value = "test", inheritProfiles = false)
class LocalProfileBoundaryIT extends PostgresIntegrationSupport {

    @Value("${local.server.port}")
    int port;

    /**
     * Ensures unauthenticated schedule routes do not exist outside local mode.
     *
     * @throws Exception for HTTP transport failures
     */
    @Test
    void disablesDemoRoutes() throws Exception {
        var request =
                HttpRequest.newBuilder(
                                URI.create("http://127.0.0.1:" + port + "/api/v1/schedule/today"))
                        .GET()
                        .build();
        assertEquals(
                401,
                HttpClient.newHttpClient()
                        .send(request, HttpResponse.BodyHandlers.ofString())
                        .statusCode());
        var academic =
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/schedule/import/academic"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{}"))
                        .build();
        assertEquals(
                401,
                HttpClient.newHttpClient()
                        .send(academic, HttpResponse.BodyHandlers.ofString())
                        .statusCode());
        var login =
                HttpRequest.newBuilder(
                                URI.create(
                                        "http://127.0.0.1:"
                                                + port
                                                + "/api/v1/academic/login-and-sync"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{}"))
                        .build();
        assertEquals(
                401,
                HttpClient.newHttpClient()
                        .send(login, HttpResponse.BodyHandlers.ofString())
                        .statusCode());
        var page =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/academic"))
                        .GET()
                        .build();
        assertEquals(
                401,
                HttpClient.newHttpClient()
                        .send(page, HttpResponse.BodyHandlers.ofString())
                        .statusCode());
    }
}
