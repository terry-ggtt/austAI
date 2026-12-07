package dev.austai.backend.schedule.entity;

import dev.austai.backend.schedule.model.CourseSession;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;

@Entity
@Table(name = "course_sessions")
public class CourseSessionEntity {
    @Column(name = "manual_course_id", insertable = false, updatable = false)
    private java.util.UUID manualCourseId;

    /** Returns the manual definition ID, or null for a school occurrence. */
    public java.util.UUID manualCourseId() {
        return manualCourseId;
    }

    @Column(name = "assistant_source", insertable = false, updatable = false)
    private String assistantSource;

    /** Returns the origin of a scheduled occurrence for the timetable. */
    public String source() {
        return manualCourseId == null ? "ACADEMIC" : assistantSource == null ? "MANUAL" : assistantSource;
    }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "owner_id", nullable = false)
    private String ownerId;

    @Column(name = "semester_id", nullable = false)
    private String semesterId;

    @Column(name = "lesson_id", nullable = false)
    private String lessonId;

    @Column(name = "course_code")
    private String courseCode;

    @Column(name = "course_name", nullable = false)
    private String courseName;

    @Column(name = "class_date", nullable = false)
    private LocalDate date;

    @Column(name = "start_time", nullable = false)
    private LocalTime startTime;

    @Column(name = "end_time", nullable = false)
    private LocalTime endTime;

    @Column(name = "start_unit")
    private Integer startUnit;

    @Column(name = "end_unit")
    private Integer endUnit;

    @Column(name = "classroom")
    private String classroom;

    @Column(name = "teacher")
    private String teacher;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "rooms", nullable = false, columnDefinition = "jsonb")
    private List<Map<String, Object>> rooms;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "teachers", nullable = false, columnDefinition = "jsonb")
    private List<Map<String, Object>> teachers;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** Creates an empty entity for JPA hydration. */
    protected CourseSessionEntity() {
        // JPA 需要无参构造方法
    }

    /** Returns the occurrence ID for authorized links and detail lookups. */
    public Long id() {
        return id;
    }

    /**
     * Creates an owner-scoped record.
     *
     * @param ownerId trusted server-side user identity
     * @param session validated course data
     */
    public CourseSessionEntity(String ownerId, CourseSession session) {
        this.ownerId = ownerId;
        this.semesterId = session.semesterId();
        this.lessonId = session.lessonId();
        this.courseCode = session.courseCode();
        this.courseName = session.courseName();
        this.date = session.date();
        this.startTime = session.startTime();
        this.endTime = session.endTime();
        this.startUnit = session.startUnit();
        this.endUnit = session.endUnit();
        this.classroom = session.classroom();
        this.teacher = session.teacher();
        this.rooms = session.rooms() == null ? List.of() : session.rooms();
        this.teachers = session.teachers() == null ? List.of() : session.teachers();
        this.createdAt = Instant.now();
        this.updatedAt = createdAt;
    }

    /**
     * Converts persistence data to the public DTO.
     *
     * @return course data without internal owner identity
     */
    public CourseSession toModel() {
        return new CourseSession(
                semesterId,
                lessonId,
                courseCode,
                courseName,
                date,
                startTime,
                endTime,
                startUnit,
                endUnit,
                classroom,
                teacher,
                rooms,
                teachers);
    }
}
