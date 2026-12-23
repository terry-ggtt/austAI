package dev.austai.backend.academic.service;

import dev.austai.backend.academic.client.AcademicAuthClient;
import dev.austai.backend.academic.client.AcademicReadClient;
import dev.austai.backend.academic.client.AcademicScheduleClient;
import dev.austai.backend.academic.dto.AcademicSemesterResponse;
import dev.austai.backend.academic.exception.AcademicFailure;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class AcademicContextService {
    private final AcademicSessionService sessions;
    private final AcademicAuthClient auth;
    private final AcademicScheduleClient client;
    private final AcademicReadClient reads;

    /**
     * @param sessions identity-bound school sessions
     * @param auth school session verifier
     * @param client reviewed read operations
     * @param reads project directory
     */
    public AcademicContextService(AcademicSessionService sessions, AcademicAuthClient auth,
            AcademicScheduleClient client, AcademicReadClient reads) {
        this.sessions = sessions;
        this.auth = auth;
        this.client = client;
        this.reads = reads;
    }

    /** Do not issue another token check if check-token itself fails. */
    public void verifySession(HttpServletRequest request) {
        var school = sessions.require(request);
        try {
            if (auth.tokenValid(school)) return;
        } catch (AcademicFailure failure) {
            if (!"SCHOOL_SESSION_REJECTED".equals(failure.code())) throw failure;
        }
        sessions.clear(school);
        throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
    }

    /**
     * @param request authenticated request
     * @return official project IDs also authorized by the current login
     */
    public List<String> projects(HttpServletRequest request) {
        return read(request, reads::projects);
    }

    /**
     * @param request authenticated request
     * @param project optional authorized project
     * @return minimal semester data; invalid school credentials are released
     */
    public AcademicSemesterResponse semesters(HttpServletRequest request, String project) {
        return read(request, school -> client.semesters(school, client.project(school, project)));
    }

    private <T> T read(HttpServletRequest request,
            java.util.function.Function<dev.austai.backend.academic.model.AcademicSession, T> call) {
        var school = sessions.require(request);
        try {
            return call.apply(school);
        } catch (AcademicFailure e) {
            if (auth.authorizationRejected(school, e)) {
                sessions.clear(school);
                throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
            }
            throw e;
        }
    }
}
