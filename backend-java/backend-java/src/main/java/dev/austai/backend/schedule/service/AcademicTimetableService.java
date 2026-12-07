package dev.austai.backend.schedule.service;

import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.repository.CourseSessionRepository;
import dev.austai.backend.schedule.repository.ScheduleWriteLock;
import dev.austai.backend.security.model.AuthFailure;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/** Owner-scoped school snapshots with separate per-day proof of coverage. */
@Service
public class AcademicTimetableService {
    public record Window(String status, String semesterId, Instant lastSyncedAt, List<Occurrence> courses) {}
    public record Occurrence(long id, CourseSession course, String source, UUID manualCourseId, boolean conflict) {}
    private record Coverage(long days, Instant oldest, Instant newest) {}

    private final JdbcTemplate jdbc;
    private final CourseSessionRepository courses;
    private final ScheduleSyncService importer;
    private final ScheduleWriteLock lock;
    private final Clock clock;

    /** Connects JDBC coverage to the existing transactional course importer. */
    public AcademicTimetableService(JdbcTemplate jdbc, CourseSessionRepository courses,
            ScheduleSyncService importer, ScheduleWriteLock lock, Clock clock) {
        this.jdbc = jdbc;
        this.courses = courses;
        this.importer = importer;
        this.lock = lock;
        this.clock = clock;
    }

    /** Commits a validated school batch and its inclusive date coverage atomically for owner. */
    @Transactional(timeout = 30)
    public ScheduleSyncService.SyncResult synchronize(String owner, String semester, LocalDate from,
            LocalDate to, List<CourseSession> batch, Instant fetchedFrom) {
        lock.acquire(owner);
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM academic_schedule_day WHERE owner_id=? AND semester_id=?
                    AND class_date BETWEEN ? AND ? AND synced_at>?)
                """, Boolean.class, owner, semester, from, to, Timestamp.from(fetchedFrom)))) {
            throw new dev.austai.backend.academic.exception.AcademicFailure("SCHOOL_SYNC_SUPERSEDED");
        }
        var result = importer.sync(owner, semester, batch);
        Timestamp timestamp = Timestamp.from(fetchedFrom);
        UUID generation = UUID.randomUUID();
        jdbc.batchUpdate("""
                UPDATE course_sessions SET academic_generation=?
                 WHERE owner_id=? AND semester_id=? AND lesson_id=? AND class_date=? AND start_time=? AND manual_course_id IS NULL
                """, batch.stream().map(it -> new Object[] {
                generation, owner, semester, it.lessonId(), it.date(), it.startTime()}).toList());
        jdbc.update("""
                INSERT INTO academic_schedule_day(owner_id, semester_id, class_date, synced_at, generation)
                SELECT ?, ?, day::date, ?, ? FROM generate_series(?::date, ?::date, interval '1 day') AS day
                ON CONFLICT (owner_id, semester_id, class_date)
                DO UPDATE SET synced_at=excluded.synced_at, generation=excluded.generation
                """, owner, semester, timestamp, generation, from, to);
        return result;
    }

    /** Returns owned rows and freshness for one calendar window, using the latest observed semester if unspecified. */
    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Window window(String owner, String semester, LocalDate from, LocalDate to) {
        if (to.isBefore(from) || to.isAfter(from.plusDays(30))) throw new IllegalArgumentException("Invalid date range");
        return readWindow(owner, semester, from, to);
    }

    /**
     * Reads the verified current term in a single consistent database snapshot.
     *
     * @param owner authenticated student
     * @param term school calendar bounds
     * @return school and custom occurrences with coverage status
     */
    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Window currentSemester(String owner, CurrentScheduleSync.Term term) {
        return readWindow(owner, term.id(), term.startsOn(), term.endsOn());
    }

    /**
     * @param owner authenticated student
     * @param semester selected semester or null for automatic selection
     * @param from inclusive start date
     * @param to inclusive end date
     * @return owned schedule and freshness evidence from the caller's transaction
     */
    private Window readWindow(String owner, String semester, LocalDate from, LocalDate to) {
        String selected = semester == null ? jdbc.query("""
                SELECT semester_id FROM academic_schedule_day WHERE owner_id=?
                ORDER BY (class_date BETWEEN ? AND ?) DESC, synced_at DESC, semester_id LIMIT 1
                """, (rs, i) -> rs.getString(1), owner, from, to).stream().findFirst().orElse(null) : semester;
        var coverage = jdbc.queryForObject("""
                SELECT count(*), min(synced_at), max(synced_at) FROM academic_schedule_day
                WHERE owner_id=? AND semester_id=? AND class_date BETWEEN ? AND ?
                """, (rs, i) -> new Coverage(rs.getLong(1), instant(rs.getTimestamp(2)), instant(rs.getTimestamp(3))),
                owner, selected, from, to);
        var entities = courses.findAcademicWindow(owner, selected, from, to);
        var rows = entities.stream().map(entity -> occurrence(entity, entities)).toList();
        boolean fresh = coverage != null && coverage.days() == ChronoUnit.DAYS.between(from, to) + 1L
                && coverage.oldest() != null && !coverage.oldest().isBefore(clock.instant().minus(Duration.ofHours(48)));
        return new Window(fresh ? (rows.isEmpty() ? "NO_DATA" : "READY") : "SYNC_STALE",
                selected, coverage == null ? null : coverage.newest(), rows);
    }

    /** Restricts a week/day request to the current school calendar, including partial boundary weeks. */
    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Window currentWindow(String owner, CurrentScheduleSync.Term term, LocalDate from, LocalDate to) {
        if (to.isBefore(from) || to.isAfter(from.plusDays(30))) throw new IllegalArgumentException("Invalid date range");
        var first = from.isBefore(term.startsOn()) ? term.startsOn() : from;
        var last = to.isAfter(term.endsOn()) ? term.endsOn() : to;
        if (last.isBefore(first)) throw new AuthFailure(404, "DATE_OUTSIDE_CURRENT_TERM");
        return window(owner, term.id(), first, last);
    }

    /** Returns an occurrence only when id belongs to owner and is still visible in the school snapshot. */
    public Occurrence detail(String owner, long id) {
        return courses.findAcademicDetail(owner, id).map(e -> occurrence(e,
                        courses.findAcademicWindow(owner, e.toModel().semesterId(), e.toModel().date(), e.toModel().date())))
                .orElseThrow(() -> new AuthFailure(404, "COURSE_NOT_FOUND"));
    }

    /** Adds durable origin and computes current collisions against visible official and manual occurrences. */
    private Occurrence occurrence(dev.austai.backend.schedule.entity.CourseSessionEntity entity,
            List<dev.austai.backend.schedule.entity.CourseSessionEntity> rows) {
        var course = entity.toModel();
        boolean conflict = rows.stream().anyMatch(other -> {
            var candidate = other.toModel();
            return !java.util.Objects.equals(entity.id(), other.id()) && course.date().equals(candidate.date())
                    && course.startTime().isBefore(candidate.endTime()) && candidate.startTime().isBefore(course.endTime());
        });
        return new Occurrence(entity.id(), course, entity.source(),
                entity.manualCourseId(), conflict);
    }

    /** Returns the newest successful school sync for owner, or null before any successful sync. */
    public Instant lastSync(String owner) {
        return instant(jdbc.queryForObject("SELECT max(synced_at) FROM academic_schedule_day WHERE owner_id=?",
                Timestamp.class, owner));
    }

    /** Converts a nullable SQL timestamp to an absolute instant. */
    private static Instant instant(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant();
    }
}
