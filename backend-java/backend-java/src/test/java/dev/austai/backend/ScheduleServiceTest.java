package dev.austai.backend;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.anyString;
import static org.mockito.Mockito.contains;
import static org.mockito.Mockito.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.repository.CourseSessionRepository;
import dev.austai.backend.schedule.repository.ScheduleWriteLock;
import dev.austai.backend.schedule.service.ScheduleService;

import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import tools.jackson.databind.json.JsonMapper;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;

class ScheduleServiceTest {

    private CourseSessionRepository repository;

    private ScheduleService service;

    private ValidatorFactory validators;

    /** Builds isolated service collaborators for each test. */
    @BeforeEach
    void setup() {
        repository = mock(CourseSessionRepository.class);
        validators = Validation.buildDefaultValidatorFactory();
        service =
                new ScheduleService(
                        repository,
                        validators.getValidator(),
                        JsonMapper.builder().build(),
                        mock(ScheduleWriteLock.class));
    }

    /** Releases the validator factory. */
    @AfterEach
    void close() {
        validators.close();
    }

    /**
     * Creates a synthetic occurrence.
     *
     * @param name display name
     * @param start start time
     * @param end end time
     * @return test course
     */
    static CourseSession course(String name, LocalTime start, LocalTime end) {
        return new CourseSession(
                "340",
                "demo",
                "CS",
                name,
                LocalDate.of(2026, 11, 9),
                start,
                end,
                1,
                2,
                "A101",
                "Demo",
                List.of(Map.of("id", "room-1", "name", "A101")),
                null);
    }

    /** Verifies normal imports and exact duplicate collapse. */
    @Test
    void importsAndDeduplicates() {
        var c = course("Course", LocalTime.of(8, 0), LocalTime.of(9, 0));
        assertEquals(1, service.importCourses("alice", "340", List.of(c, c)));
        verify(repository).upsert(eq("alice"), eq(c), contains("room-1"), contains("Demo"));
    }

    /** Rejects invalid time before any persistence operation. */
    @Test
    void rejectsTime() {
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service.importCourses(
                                "alice",
                                "340",
                                List.of(course("Course", LocalTime.of(9, 0), LocalTime.of(8, 0)))));
        verifyNoInteractions(repository);
    }

    /** Rejects missing mandatory data before writes. */
    @Test
    void rejectsBlankName() {
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service.importCourses(
                                "alice",
                                "340",
                                List.of(course(" ", LocalTime.of(8, 0), LocalTime.of(9, 0)))));
        verifyNoInteractions(repository);
    }

    /** Rejects ambiguous updates within the same batch. */
    @Test
    void rejectsConflictingDuplicate() {
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service.importCourses(
                                "alice",
                                "340",
                                List.of(
                                        course("One", LocalTime.of(8, 0), LocalTime.of(9, 0)),
                                        course("Two", LocalTime.of(8, 0), LocalTime.of(9, 0)))));
        verifyNoInteractions(repository);
    }

    /** Checks the semester scope, not only individual DTO fields. */
    @Test
    void rejectsSemesterMismatch() {
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        service.importCourses(
                                "alice",
                                "other",
                                List.of(course("Course", LocalTime.of(8, 0), LocalTime.of(9, 0)))));
    }

    /** Checks empty results and owner/window propagation. */
    @Test
    void readsScopedWindow() {
        LocalDate day = LocalDate.of(2026, 11, 9);
        when(repository.findByOwnerIdAndDateBetweenOrderByDateAscStartTimeAscIdAsc(
                        "alice", day, day))
                .thenReturn(List.of());
        assertEquals(List.of(), service.findBetween("alice", day, day));
        verify(repository)
                .findByOwnerIdAndDateBetweenOrderByDateAscStartTimeAscIdAsc("alice", day, day);
    }

    /** Rejects reversed date bounds. */
    @Test
    void rejectsDateRange() {
        assertThrows(
                IllegalArgumentException.class,
                () -> service.findBetween("alice", LocalDate.now(), LocalDate.now().minusDays(1)));
        verifyNoInteractions(repository);
    }

    /** Preserves persistence failures for the transactional interceptor. */
    @Test
    void propagatesDatabaseFailure() {
        when(repository.upsert(anyString(), any(), anyString(), anyString()))
                .thenThrow(new DataIntegrityViolationException("test"));
        assertThrows(
                DataIntegrityViolationException.class,
                () ->
                        service.importCourses(
                                "alice",
                                "340",
                                List.of(course("Course", LocalTime.of(8, 0), LocalTime.of(9, 0)))));
    }
}
