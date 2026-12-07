package dev.austai.backend.academic.service;

import dev.austai.backend.academic.adapter.AcademicScheduleAdapter;
import dev.austai.backend.academic.client.AcademicScheduleClient;
import dev.austai.backend.academic.dto.AcademicStudent;
import dev.austai.backend.academic.dto.AcademicSyncResponse;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.exception.AcademicImportException;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.service.AcademicTimetableService;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.TransactionException;

import tools.jackson.databind.JsonNode;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.Comparator;
import java.util.List;

@Service
public class AcademicLoginSyncService {

    private final AcademicSessionService sessions;

    private final AcademicScheduleClient client;

    private final AcademicScheduleAdapter adapter;

    private final AcademicTimetableService sync;

    private final Clock clock;

    /**
     * @param sessions browser sessions
     * @param client school reads
     * @param adapter standardization
     * @param sync atomic writes
     * @param clock school week clock
     */
    public AcademicLoginSyncService(
            AcademicSessionService sessions,
            AcademicScheduleClient client,
            AcademicScheduleAdapter adapter,
            AcademicTimetableService sync,
            Clock clock) {
        this.sessions = sessions;
        this.client = client;
        this.adapter = adapter;
        this.sync = sync;
        this.clock = clock;
    }

    /**
     * @param request browser scope
     * @param session authenticated school session
     * @param explicit semester override
     * @param projectChoice optional project
     * @param start requested start
     * @param end requested end
     * @return staged synchronization result
     */
    public AcademicSyncResponse synchronize(
            HttpServletRequest request,
            AcademicSession session,
            String explicit,
            String projectChoice,
            LocalDate start,
            LocalDate end) {
        var dates = range(start, end);
        var fetchedFrom = clock.instant();
        String stage = "semester";
        String semester = explicit;
        var student = new AcademicStudent(session.studentId(), session.name());

        try {
            String project = client.project(session, projectChoice);
            semester = client.semester(session, project, explicit);

            stage = "fetch";
            var raw = client.fetch(session, project, semester, dates[0], dates[1]);

            stage = "parse";
            var courses = parseCoursesWithinRange(semester, raw, dates[0], dates[1]);

            stage = "database";
            var stats = sync.synchronize(session.owner(), semester, dates[0], dates[1], courses, fetchedFrom);
            return new AcademicSyncResponse(
                    true,
                    true,
                    "complete",
                    "OK",
                    student,
                    semester,
                    stats,
                    courses.stream()
                            .sorted(
                                    Comparator.comparing(CourseSession::date)
                                            .thenComparing(CourseSession::startTime))
                            .toList());
        } catch (AcademicFailure e) {
            if (e.code().equals("SCHOOL_SESSION_REJECTED")) {
                sessions.clear(request);
            }
            return new AcademicSyncResponse(
                    true, false, stage, e.code(), student, semester, null, List.of());
        } catch (AcademicImportException e) {
            return new AcademicSyncResponse(
                    true, false, stage, e.code(), student, semester, null, List.of());
        } catch (DataAccessException | TransactionException e) {
            return new AcademicSyncResponse(
                    true,
                    false,
                    "database",
                    "DATABASE_WRITE_FAILED",
                    student,
                    semester,
                    null,
                    List.of());
        } catch (IllegalArgumentException e) {
            return new AcademicSyncResponse(
                    true, false, stage, "INVALID_COURSE_BATCH", student, semester, null, List.of());
        }
    }

    /**
     * Parses the complete upstream batch and rejects occurrences outside the requested window.
     *
     * @param semester selected semester
     * @param response raw school envelope
     * @param start inclusive first date
     * @param end inclusive last date
     * @return validated occurrences in their original order
     * @throws AcademicImportException when the source envelope or a course is invalid
     * @throws AcademicFailure when any occurrence falls outside the requested window
     */
    private List<CourseSession> parseCoursesWithinRange(
            String semester, JsonNode response, LocalDate start, LocalDate end) {
        var courses = adapter.parse(semester, response);
        if (courses.stream()
                .anyMatch(course -> course.date().isBefore(start) || course.date().isAfter(end))) {
            throw new AcademicFailure("SCHOOL_RANGE_MISMATCH");
        }
        return courses;
    }

    /**
     * @param start optional start
     * @param end optional end
     * @return validated range, defaults to Shanghai Monday–Sunday
     */
    public LocalDate[] range(LocalDate start, LocalDate end) {
        if (start == null && end == null) {
            start =
                    LocalDate.now(clock.withZone(ZoneId.of("Asia/Shanghai")))
                            .with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
            end = start.plusDays(6);
        }
        if (start == null || end == null || start.isAfter(end) || end.isAfter(start.plusYears(1))) {
            throw new IllegalArgumentException("Invalid date range");
        }
        return new LocalDate[] {start, end};
    }
}
