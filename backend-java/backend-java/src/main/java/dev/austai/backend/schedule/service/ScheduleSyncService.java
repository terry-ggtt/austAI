package dev.austai.backend.schedule.service;

import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.repository.CourseSessionRepository;
import dev.austai.backend.schedule.repository.ScheduleWriteLock;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.ObjectMapper;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
public class ScheduleSyncService {

    private static final Logger LOG = LoggerFactory.getLogger(ScheduleSyncService.class);

    private final ScheduleService schedules;

    private final CourseSessionRepository repository;

    private final ScheduleWriteLock lock;

    private final ObjectMapper json;

    public record SyncResult(int total, int inserted, int updated, int unchanged, int duplicates) {}

    private record Key(String lesson, LocalDate date, LocalTime start) {}

    /**
     * Wires standard-model synchronization, independent of the external format.
     *
     * @param schedules shared validation and upsert rules
     * @param repository scoped reads
     * @param lock cross-process owner serialization
     * @param json canonical JSON comparison for JSONB numeric values
     */
    public ScheduleSyncService(
            ScheduleService schedules,
            CourseSessionRepository repository,
            ScheduleWriteLock lock,
            ObjectMapper json) {
        this.schedules = schedules;
        this.repository = repository;
        this.lock = lock;
        this.json = json;
    }

    /**
     * Classifies and applies a whole batch atomically; absent courses are never deleted.
     *
     * @param owner trusted server-selected user
     * @param semester target semester
     * @param incoming already adapted standard courses
     * @return committed transaction statistics; total excludes exact duplicate input occurrences
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, timeout = 30)
    public SyncResult sync(String owner, String semester, List<CourseSession> incoming) {
        var courses = schedules.prepareImport(owner, semester, incoming);
        if (courses.isEmpty()) {
            return new SyncResult(0, 0, 0, 0, 0);
        }
        lock.acquire(owner);
        LocalDate start =
                courses.stream().map(CourseSession::date).min(LocalDate::compareTo).orElseThrow();
        LocalDate end =
                courses.stream().map(CourseSession::date).max(LocalDate::compareTo).orElseThrow();
        Map<Key, CourseSession> existing = new HashMap<>();
        for (var entity :
                repository.findByOwnerIdAndSemesterIdAndDateBetween(owner, semester, start, end)) {
            var course = entity.toModel();
            existing.put(key(course), course);
        }
        int inserted = 0;
        int updated = 0;
        int unchanged = 0;
        List<CourseSession> changes = new ArrayList<>();
        for (CourseSession course : courses) {
            CourseSession old = existing.get(key(course));
            if (old == null) {
                inserted++;
                changes.add(course);
            } else if (json.valueToTree(old).equals(json.valueToTree(course))) {
                unchanged++;
            } else {
                updated++;
                changes.add(course);
            }
        }
        schedules.importCourses(owner, semester, changes);
        // Counts only: no identity, course content or source response in logs.
        LOG.debug(
                "Schedule batch processed: inserted={}, updated={}, unchanged={}",
                inserted,
                updated,
                unchanged);
        return new SyncResult(
                courses.size(), inserted, updated, unchanged, incoming.size() - courses.size());
    }

    /**
     * @param course standard course
     * @return key within the already-scoped owner/semester
     */
    private Key key(CourseSession course) {
        return new Key(course.lessonId(), course.date(), course.startTime());
    }
}
