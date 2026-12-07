package dev.austai.backend.schedule.repository;

import dev.austai.backend.schedule.entity.CourseSessionEntity;
import dev.austai.backend.schedule.model.CourseSession;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;

public interface CourseSessionRepository extends JpaRepository<CourseSessionEntity, Long> {

    /** Selects owned occurrences visible in their latest school refresh window. */
    @Query(value = """
            SELECT c.* FROM course_sessions c LEFT JOIN academic_schedule_day d
              ON d.owner_id=c.owner_id AND d.semester_id=c.semester_id AND d.class_date=c.class_date
            WHERE c.owner_id=:owner AND (CAST(:semester AS varchar) IS NULL OR c.semester_id=:semester)
              AND c.class_date BETWEEN :fromDate AND :toDate AND (c.manual_course_id IS NOT NULL OR c.academic_generation=d.generation)
            ORDER BY c.class_date, c.start_time, c.id
            """, nativeQuery = true)
    List<CourseSessionEntity> findAcademicWindow(@Param("owner") String owner, @Param("semester") String semester,
            @Param("fromDate") LocalDate from, @Param("toDate") LocalDate to);

    /** Resolves an owned occurrence, excluding rows replaced by a newer school snapshot. */
    @Query(value = """
            SELECT c.* FROM course_sessions c LEFT JOIN academic_schedule_day d
              ON d.owner_id=c.owner_id AND d.semester_id=c.semester_id AND d.class_date=c.class_date
            WHERE c.owner_id=:owner AND c.id=:id AND (c.manual_course_id IS NOT NULL OR c.academic_generation=d.generation)
            """, nativeQuery = true)
    java.util.Optional<CourseSessionEntity> findAcademicDetail(@Param("owner") String owner, @Param("id") long id);

    /**
     * @param id occurrence ID
     * @param ownerId trusted owner
     * @return owned occurrence only
     */
    @Query("select c from CourseSessionEntity c where c.id = :id and c.ownerId = :ownerId and c.manualCourseId is null")
    java.util.Optional<CourseSessionEntity> findByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") String ownerId);

    /**
     * @param id occurrence ID
     * @param ownerId trusted owner
     * @return affected row count
     */
    @Modifying
    @Query("delete from CourseSessionEntity c where c.id = :id and c.ownerId = :ownerId and c.manualCourseId is null")
    int deleteOwned(@Param("id") Long id, @Param("ownerId") String ownerId);

    /**
     * Reads only the requested user's date window.
     *
     * @param ownerId trusted user identity
     * @param start inclusive first date
     * @param end inclusive last date
     * @return courses ordered by date, time and stable identifier
     */
    List<CourseSessionEntity> findByOwnerIdAndDateBetweenOrderByDateAscStartTimeAscIdAsc(
            String ownerId, LocalDate start, LocalDate end);

    /**
     * Reads only the affected owner/semester window for synchronization classification.
     *
     * @param ownerId trusted owner
     * @param semesterId target semester
     * @param start inclusive minimum date
     * @param end inclusive maximum date
     * @return matching entities
     */
    List<CourseSessionEntity> findByOwnerIdAndSemesterIdAndDateBetween(
            String ownerId, String semesterId, LocalDate start, LocalDate end);

    /**
     * Atomically inserts or updates one occurrence, including under concurrent imports.
     *
     * @param owner trusted server-side user
     * @param c validated course
     * @param rooms serialized JSON array
     * @param teachers serialized JSON array
     * @return affected row count (one)
     */
    @Modifying
    @Query(
            value =
                    """
INSERT INTO course_sessions(owner_id, semester_id, lesson_id, course_code, course_name,
  class_date, start_time, end_time, start_unit, end_unit, classroom, teacher, rooms, teachers)
VALUES (:owner, :#{#c.semesterId()}, :#{#c.lessonId()}, :#{#c.courseCode()}, :#{#c.courseName()},
  :#{#c.date()}, :#{#c.startTime()}, :#{#c.endTime()}, :#{#c.startUnit()}, :#{#c.endUnit()},
  :#{#c.classroom()}, :#{#c.teacher()}, CAST(:rooms AS jsonb), CAST(:teachers AS jsonb))
ON CONFLICT ON CONSTRAINT uq_course_session DO UPDATE SET
  course_code=EXCLUDED.course_code, course_name=EXCLUDED.course_name, end_time=EXCLUDED.end_time,
  start_unit=EXCLUDED.start_unit, end_unit=EXCLUDED.end_unit, classroom=EXCLUDED.classroom,
  teacher=EXCLUDED.teacher, rooms=EXCLUDED.rooms, teachers=EXCLUDED.teachers,
  updated_at=clock_timestamp()
WHERE course_sessions.manual_course_id IS NULL
""",
            nativeQuery = true)
    int upsert(
            @Param("owner") String owner,
            @Param("c") CourseSession c,
            @Param("rooms") String rooms,
            @Param("teachers") String teachers);
}
