package dev.austai.backend.academic.service;

import dev.austai.backend.academic.adapter.AcademicExamAdapter;
import dev.austai.backend.academic.client.AcademicAuthClient;
import dev.austai.backend.academic.client.AcademicReadClient;
import dev.austai.backend.academic.client.AcademicScheduleClient;
import dev.austai.backend.academic.dto.ExamSchedule;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.AcademicSession;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.UUID;

@Service
public class AcademicExamService {
    private record Key(String userId, String semesterId, String bizTypeId, UUID authorization) {}
    private record Entry(ExamSchedule result, Instant requestedAt, Instant expiresAt) {}

    private final LinkedHashMap<Key, Entry> cache = new LinkedHashMap<>(16, .75f, true);
    private final AcademicSessionService sessions;
    private final AcademicAuthClient auth;
    private final AcademicScheduleClient selection;
    private final AcademicReadClient client;
    private final AcademicExamAdapter adapter;
    private final Clock clock;

    public AcademicExamService(AcademicSessionService sessions, AcademicAuthClient auth, AcademicScheduleClient selection,
            AcademicReadClient client, AcademicExamAdapter adapter, Clock clock) {
        this.sessions = sessions;
        this.auth = auth;
        this.selection = selection;
        this.client = client;
        this.adapter = adapter;
        this.clock = clock;
    }

    public ExamSchedule exams(HttpServletRequest request, String project, String semester, boolean refresh) {
        var school = sessions.require(request);
        try {
            String bizType = selection.project(school, project);
            Instant started = clock.instant();
            String selectedSemester = selection.semesters(school, bizType).currentSemesterId();
            if (semester != null && !semester.equals(selectedSemester)) {
                throw new AcademicFailure("EXAMS_CURRENT_TERM_ONLY");
            }
            var key = new Key(school.owner(), selectedSemester, bizType, school.generation());
            if (!refresh) {
                var hit = cached(key, started);
                if (hit != null) return hit.result();
            }

            var result = new ExamSchedule(selectedSemester, adapter.adapt(client.exams(school, bizType, selectedSemester)));
            if (!sessions.require(request).generation().equals(school.generation())) {
                throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
            }
            Instant expires = clock.instant().plusSeconds(120);
            remember(key, new Entry(result, started, expires.isBefore(school.expires()) ? expires : school.expires()));
            return result;
        } catch (AcademicFailure e) {
            if (authorizationRejected(school, e)) {
                sessions.clear(school);
                synchronized (cache) {
                    cache.keySet().removeIf(key -> key.authorization().equals(school.generation()));
                }
                throw new AcademicFailure("SCHOOL_REAUTHENTICATION_REQUIRED");
            }
            throw e;
        }
    }

    private boolean authorizationRejected(AcademicSession school, AcademicFailure failure) {
        if ("SCHOOL_SESSION_REJECTED".equals(failure.code())) return true;
        if (!"SCHOOL_BUSINESS_REJECTED".equals(failure.code())) return false;
        try {
            return !auth.tokenValid(school);
        } catch (AcademicFailure validationFailure) {
            // A failed check does not establish expiry, unless the transport reports rejection.
            return "SCHOOL_SESSION_REJECTED".equals(validationFailure.code());
        }
    }

    private Entry cached(Key key, Instant now) {
        synchronized (cache) {
            var found = cache.get(key);
            return found != null && now.isBefore(found.expiresAt()) ? found : null;
        }
    }

    private void remember(Key key, Entry value) {
        synchronized (cache) {
            var previous = cache.get(key);
            if (previous != null && previous.requestedAt().isAfter(value.requestedAt())) return;
            cache.put(key, value);
            while (cache.size() > 512) cache.pollFirstEntry();
        }
    }

    @Scheduled(fixedDelay = 60000)
    void purge() {
        var now = clock.instant();
        synchronized (cache) {
            cache.values().removeIf(entry -> !now.isBefore(entry.expiresAt()));
        }
    }
}
