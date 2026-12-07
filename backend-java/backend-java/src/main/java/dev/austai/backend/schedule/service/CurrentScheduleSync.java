package dev.austai.backend.schedule.service;

import dev.austai.backend.academic.client.AcademicScheduleClient;
import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.exception.AcademicImportException;
import dev.austai.backend.academic.adapter.AcademicScheduleAdapter;
import dev.austai.backend.academic.model.AcademicSession;
import dev.austai.backend.schedule.repository.ScheduleWriteLock;
import dev.austai.backend.security.model.AuthFailure;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.context.annotation.Bean;
import org.springframework.beans.factory.annotation.Qualifier;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import dev.austai.backend.schedule.model.CourseSession;
import java.util.UUID;
import java.util.concurrent.RejectedExecutionException;

/** Queues owner-scoped current-term synchronization; remote I/O never holds a write transaction. */
@Service
public class CurrentScheduleSync {
    public record Term(String id, String name, LocalDate startsOn, LocalDate endsOn, int currentWeek) {}
    public record Status(String status, String errorCode, Instant lastSyncedAt, Term term, boolean weeklySnapshotVerified) {}
    private record Job(String status, String error, String semester, LocalDate termStart, LocalDate successTermStart,
            String successSemester, Instant success, boolean weeklySnapshotVerified) {}

    private final JdbcTemplate jdbc;
    private final ScheduleWriteLock lock;
    private final TransactionTemplate transactions;
    private final AcademicScheduleClient school;
    private final AcademicScheduleAdapter adapter;
    private final AcademicTimetableService timetable;
    private final ThreadPoolTaskExecutor executor;
    private final Clock clock;
    private final String configuredId;
    private final String name;
    private final String start;
    private final String end;

    /** Wires the existing school client and an operator-verified calendar keyed by upstream semester ID. */
    public CurrentScheduleSync(JdbcTemplate jdbc, ScheduleWriteLock lock, PlatformTransactionManager manager,
            AcademicScheduleClient school, AcademicScheduleAdapter adapter, AcademicTimetableService timetable,
            @Qualifier("scheduleSyncExecutor") ThreadPoolTaskExecutor executor, Clock clock,
            @Value("${aust.academic.calendar.id:}") String id, @Value("${aust.academic.calendar.name:}") String name,
            @Value("${aust.academic.calendar.start:}") String start, @Value("${aust.academic.calendar.end:}") String end) {
        this.jdbc = jdbc;
        this.lock = lock;
        this.transactions = new TransactionTemplate(manager);
        this.school = school;
        this.adapter = adapter;
        this.timetable = timetable;
        this.executor = executor;
        this.clock = clock;
        this.configuredId = id;
        this.name = name;
        this.start = start;
        this.end = end;
    }

    /** Defines the bounded background executor without carrying request authentication context. */
    @org.springframework.context.annotation.Configuration(proxyBeanMethods = false)
    static class WorkerConfiguration {
        @Bean
        ThreadPoolTaskExecutor scheduleSyncExecutor() {
            var pool = new ThreadPoolTaskExecutor();
            pool.setCorePoolSize(2);
            pool.setMaxPoolSize(2);
            pool.setQueueCapacity(16);
            pool.setThreadNamePrefix("schedule-sync-");
            return pool;
        }
    }

    /** Claims at most one job for the session owner; repeated authorization skips an already successful semester. */
    public Status submit(AcademicSession session, String projectChoice, boolean manual) {
        String owner = session.owner();
        UUID job = UUID.randomUUID();
        var calendar = calendar(configuredId.isBlank() ? "unverified" : configuredId);
        boolean claimed = Boolean.TRUE.equals(transactions.execute(tx -> {
            lock.acquire(owner);
            return jdbc.update("""
                    INSERT INTO current_schedule_sync(user_id, job_id, status) VALUES (?, ?, 'WAITING')
                    ON CONFLICT (user_id) DO UPDATE SET job_id=excluded.job_id, status='WAITING',
                       changed_at=now(), error_code=NULL
                    WHERE current_schedule_sync.status NOT IN ('WAITING','RUNNING')
                      AND (? OR NOT current_schedule_sync.weekly_snapshot_verified
                        OR ?::date IS NULL OR current_schedule_sync.success_term_started_on IS DISTINCT FROM ?::date
                        OR (? <> '' AND current_schedule_sync.success_semester_id IS DISTINCT FROM ?))
                    """, owner, job, manual, calendar == null ? null : calendar.startsOn(),
                    calendar == null ? null : calendar.startsOn(), configuredId, configuredId) == 1;
        }));
        if (claimed) {
            try {
                executor.execute(() -> run(session, projectChoice, job));
            } catch (RejectedExecutionException error) {
                fail(owner, job, "SYNC_QUEUE_FULL");
            }
        }
        return status(owner);
    }

    /** Reads locally persisted status without reaching the school. */
    public Status status(String owner) {
        Job row = jdbc.query("""
                SELECT status, error_code, semester_id, term_started_on, success_term_started_on, success_semester_id,
                       last_success_at, weekly_snapshot_verified
                FROM current_schedule_sync WHERE user_id=?
                """, (rs, index) -> new Job(rs.getString(1), rs.getString(2), rs.getString(3),
                rs.getObject(4, LocalDate.class), rs.getObject(5, LocalDate.class), rs.getString(6),
                rs.getTimestamp(7) == null ? null : rs.getTimestamp(7).toInstant(), rs.getBoolean(8)),
                owner).stream().findFirst().orElse(null);
        if (row == null) return new Status("NOT_SYNCED", null, null, null, false);
        var term = calendar(row.semester());
        if (term != null && !term.startsOn().equals(row.termStart())) term = null;
        boolean verified = row.weeklySnapshotVerified() && term != null && term.id().equals(row.successSemester())
                && term.startsOn().equals(row.successTermStart());
        boolean legacy = row.status().equals("SUCCESS") && !verified && term != null;
        return new Status(row.status().equals("SUCCESS") && !verified ? "NOT_SYNCED" : row.status(),
                legacy ? "WEEKLY_RESYNC_REQUIRED" : row.error(), verified ? row.success() : null, term, verified);
    }

    /** Requires a current semester verified by the school for this owner and a matching active calendar. */
    public Term requiredTerm(String owner) {
        var term = status(owner).term();
        if (term == null) throw new AuthFailure(409, "CURRENT_TERM_UNAVAILABLE");
        return term;
    }

    /** Expires abandoned queue entries after restart, allowing a new explicit or authorization-triggered attempt. */
    @Scheduled(fixedDelay = 60000)
    public void expireAbandonedJobs() {
        jdbc.update("""
                UPDATE current_schedule_sync SET status='FAILED', error_code='SYNC_INTERRUPTED', changed_at=now()
                WHERE status IN ('WAITING','RUNNING') AND changed_at < now() - interval '10 minutes'
                """);
    }

    /** Resolves current ID, validates the full batch, then atomically publishes the snapshot and success state. */
    private void run(AcademicSession session, String projectChoice, UUID job) {
        var owner = session.owner();
        try {
            if (jdbc.update("""
                    UPDATE current_schedule_sync SET status='RUNNING', changed_at=now()
                    WHERE user_id=? AND job_id=? AND status='WAITING'
                    """, owner, job) != 1) return;
            var project = school.project(session, projectChoice);
            var semester = school.semester(session, project, null);
            var term = calendar(semester);
            if (term == null) throw new AcademicFailure("ACADEMIC_CALENDAR_UNAVAILABLE");
            if (jdbc.update("""
                    UPDATE current_schedule_sync SET semester_id=?, term_started_on=? WHERE user_id=? AND job_id=? AND status='RUNNING'
                    """, semester, term.startsOn(), owner, job) != 1) return;
            var fetchedFrom = clock.instant();
            var batch = fetchTeachingWeeks(session, project, term);
            transactions.executeWithoutResult(tx -> {
                lock.acquire(owner);
                if (jdbc.update("""
                        UPDATE current_schedule_sync SET status='SUCCESS', weekly_snapshot_verified=true,
                            success_semester_id=?, success_term_started_on=?, last_success_at=now(),
                            error_code=NULL, changed_at=now() WHERE user_id=? AND job_id=? AND status='RUNNING'
                        """, semester, term.startsOn(), owner, job) != 1) return;
                timetable.synchronize(owner, semester, term.startsOn(), term.endsOn(), batch, fetchedFrom);
            });
        } catch (AcademicFailure error) {
            fail(owner, job, error.code());
        } catch (AcademicImportException error) {
            fail(owner, job, error.code());
        } catch (org.springframework.dao.DataAccessException | org.springframework.transaction.TransactionException error) {
            fail(owner, job, "DATABASE_WRITE_FAILED");
        } catch (RuntimeException error) {
            fail(owner, job, "SCHEDULE_SYNC_FAILED");
        }
    }

    /**
     * @param session paired school authorization
     * @param project verified teaching project
     * @param term current semester and calendar limits
     * @return complete dated batch, or throws on any failed or out-of-range week
     */
    private List<CourseSession> fetchTeachingWeeks(AcademicSession session, String project, Term term) {
        var courses = new ArrayList<CourseSession>();
        for (var start = term.startsOn(); !start.isAfter(term.endsOn()); start = start.plusWeeks(1)) {
            var end = start.plusDays(6);
            if (end.isAfter(term.endsOn())) end = term.endsOn();
            var week = adapter.parse(term.id(), school.fetch(session, project, term.id(), start, end));
            for (var course : week) {
                if (course.date().isBefore(start) || course.date().isAfter(end)) {
                    throw new AcademicFailure("SCHOOL_RANGE_MISMATCH");
                }
                courses.add(course);
            }
        }
        return List.copyOf(courses);
    }

    /** Records an error only if this worker still owns the active job. */
    private void fail(String owner, UUID job, String code) {
        jdbc.update("""
                UPDATE current_schedule_sync SET status='FAILED', error_code=?, changed_at=now()
                WHERE user_id=? AND job_id=? AND status IN ('WAITING','RUNNING')
                """, code, owner, job);
    }

    /** Builds the term only for the matching verified ID and approved date boundaries. */
    private Term calendar(String semester) {
        if (semester == null || (!configuredId.isBlank() && !semester.equals(configuredId)) || name.isBlank()) return null;
        try {
            var first = LocalDate.parse(start);
            var last = LocalDate.parse(end);
            var today = LocalDate.now(clock.withZone(ZoneId.of("Asia/Shanghai")));
            if (first.getDayOfWeek() != java.time.DayOfWeek.MONDAY || last.isAfter(first.plusWeeks(32))
                    || today.isBefore(first) || today.isAfter(last)) return null;
            return new Term(semester, name, first, last, (int) ChronoUnit.WEEKS.between(first, today) + 1);
        } catch (java.time.DateTimeException error) {
            return null;
        }
    }
}
