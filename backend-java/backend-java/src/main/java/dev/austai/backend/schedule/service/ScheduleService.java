package dev.austai.backend.schedule.service;

import dev.austai.backend.schedule.entity.CourseSessionEntity;
import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.repository.CourseSessionRepository;
import dev.austai.backend.schedule.repository.ScheduleWriteLock;

import jakarta.validation.Validator;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.ObjectMapper;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

@Service
public class ScheduleService {

    private final CourseSessionRepository repository;

    private final Validator validator;

    private final ObjectMapper json;

    private final ScheduleWriteLock writeLock;

    /**
     * Wires persistence, validation and JSON serialization.
     *
     * @param repository course persistence
     * @param validator Jakarta constraints
     * @param writeLock shared transaction-scoped owner lock
     * @param json configured JSON mapper
     */
    public ScheduleService(
            CourseSessionRepository repository,
            Validator validator,
            ObjectMapper json,
            ScheduleWriteLock writeLock) {
        this.repository = repository;
        this.validator = validator;
        this.json = json;
        this.writeLock = writeLock;
    }

    /**
     * Updates mutable fields only after a scoped lookup and owner lock.
     *
     * @param owner trusted principal ID
     * @param id occurrence ID
     * @param course replacement values
     * @return updated DTO
     * @throws dev.austai.backend.security.model.AuthFailure if not owned
     */
    @Transactional
    public CourseSession updateOwned(String owner, Long id, CourseSession course) {
        validateOwner(owner);
        writeLock.acquire(owner);
        var old =
                repository
                        .findByIdAndOwnerId(id, owner)
                        .orElseThrow(
                                () ->
                                        new dev.austai.backend.security.model.AuthFailure(
                                                404, "COURSE_NOT_FOUND"))
                        .toModel();
        if (!old.semesterId().equals(course.semesterId())
                || !old.lessonId().equals(course.lessonId())
                || !old.date().equals(course.date())
                || !old.startTime().equals(course.startTime())) {
            throw new IllegalArgumentException("Occurrence identity cannot be changed");
        }
        importCourses(owner, course.semesterId(), List.of(course));
        return course;
    }

    /**
     * @param owner trusted principal ID
     * @param id occurrence ID; never deletes another owner's data
     */
    @Transactional
    public void deleteOwned(String owner, Long id) {
        validateOwner(owner);
        writeLock.acquire(owner);
        if (repository.deleteOwned(id, owner) == 0) {
            throw new dev.austai.backend.security.model.AuthFailure(404, "COURSE_NOT_FOUND");
        }
    }

    /**
     * Validates the full batch before atomic upsert; never deletes absent occurrences.
     *
     * @param ownerId trusted identity supplied by the server
     * @param semesterId import semester
     * @param incoming at most 1000 course records
     * @return distinct imported occurrence count
     * @throws IllegalArgumentException for invalid or conflicting batch data
     */
    @Transactional
    public int importCourses(String ownerId, String semesterId, List<CourseSession> incoming) {
        List<CourseSession> courses = prepareImport(ownerId, semesterId, incoming);
        if (!courses.isEmpty()) {
            writeLock.acquire(ownerId);
        }
        for (CourseSession course : courses) {
            repository.upsert(
                    ownerId,
                    course,
                    json.writeValueAsString(details(course.rooms(), course.classroom())),
                    json.writeValueAsString(details(course.teachers(), course.teacher())));
        }
        return courses.size();
    }

    /**
     * Validates the entire batch before database access and collapses identical keys.
     *
     * @param ownerId trusted identity
     * @param semesterId target semester
     * @param incoming supplied courses
     * @return unique occurrences in lock-safe order
     * @throws IllegalArgumentException for invalid or conflicting records
     */
    public List<CourseSession> prepareImport(
            String ownerId, String semesterId, List<CourseSession> incoming) {
        validateOwner(ownerId);
        if (semesterId == null
                || semesterId.isBlank()
                || semesterId.length() > 32
                || incoming == null
                || incoming.size() > 1000) {
            throw new IllegalArgumentException("Invalid semester or batch (maximum 1000 records)");
        }
        // Stable ordering reduces deadlocks between overlapping imports.
        Map<SessionKey, CourseSession> courses =
                new TreeMap<>(
                        Comparator.comparing(SessionKey::lessonId)
                                .thenComparing(SessionKey::date)
                                .thenComparing(SessionKey::start));
        for (CourseSession course : incoming) {
            validate(course, semesterId);
            SessionKey key = new SessionKey(course.lessonId(), course.date(), course.startTime());
            CourseSession previous = courses.putIfAbsent(key, course);
            if (previous != null && !previous.equals(course)) {
                throw new IllegalArgumentException("Conflicting records for one occurrence");
            }
        }
        return List.copyOf(courses.values());
    }

    /**
     * Queries an inclusive window limited to one year.
     *
     * @param ownerId trusted user identity
     * @param start first date
     * @param end last date
     * @return sorted courses, or an empty list
     * @throws IllegalArgumentException for invalid identity or date window
     */
    @Transactional(readOnly = true)
    public List<CourseSession> findBetween(String ownerId, LocalDate start, LocalDate end) {
        validateOwner(ownerId);
        if (start == null || end == null || start.isAfter(end) || end.isAfter(start.plusYears(1))) {
            throw new IllegalArgumentException("Invalid date range (maximum one year)");
        }
        return repository
                .findByOwnerIdAndDateBetweenOrderByDateAscStartTimeAscIdAsc(ownerId, start, end)
                .stream()
                .map(CourseSessionEntity::toModel)
                .toList();
    }

    /**
     * Checks the trusted identity.
     *
     * @param ownerId user identifier; throws for missing/oversized values
     */
    private void validateOwner(String ownerId) {
        if (ownerId == null || ownerId.isBlank() || ownerId.length() > 64) {
            throw new IllegalArgumentException("Invalid user identity");
        }
    }

    /**
     * Checks one occurrence before any writes.
     *
     * @param course input course
     * @param semesterId batch semester
     * @throws IllegalArgumentException for invalid fields or ranges
     */
    private void validate(CourseSession course, String semesterId) {
        if (course == null || !validator.validate(course).isEmpty()) {
            throw new IllegalArgumentException("Missing or invalid course fields");
        }
        if (!semesterId.equals(course.semesterId())
                || !course.endTime().isAfter(course.startTime())
                || course.startTime().getNano() != 0
                || course.endTime().getNano() != 0
                || course.date().getYear() < 1
                || course.date().getYear() > 9999
                || (course.startUnit() == null) != (course.endUnit() == null)
                || (course.startUnit() != null && course.endUnit() < course.startUnit())) {
            throw new IllegalArgumentException("Invalid semester, time or unit range");
        }
    }

    /**
     * Retains structured values, falling back to the legacy display name.
     *
     * @param values optional structured array
     * @param legacy optional display value
     * @return JSON-ready array
     */
    private List<Map<String, Object>> details(List<Map<String, Object>> values, String legacy) {
        return values != null
                ? values
                : legacy == null || legacy.isBlank() ? List.of() : List.of(Map.of("name", legacy));
    }

    private record SessionKey(String lessonId, LocalDate date, LocalTime start) {}
}
