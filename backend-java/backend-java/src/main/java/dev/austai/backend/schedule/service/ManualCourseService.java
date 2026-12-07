package dev.austai.backend.schedule.service;

import dev.austai.backend.schedule.repository.CourseSessionRepository;
import dev.austai.backend.schedule.entity.CourseSessionEntity;
import dev.austai.backend.classroom.config.ClassroomTimetable;
import dev.austai.backend.schedule.repository.ScheduleWriteLock;
import dev.austai.backend.security.model.AuthFailure;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Expands approved definitions into occurrences; school refresh never owns these rows. */
@Service
public class ManualCourseService {
    public enum Parity { EVERY, ODD, EVEN }
    public record Rule(@NotNull @Min(1) @Max(7) Integer dayOfWeek, @NotNull @Min(1) @Max(33) Integer firstWeek,
            @NotNull @Min(1) @Max(33) Integer lastWeek, @NotNull Parity parity, @Size(max = 33) List<@NotNull @Min(1) @Max(33) Integer> weeks) {
        /** Preserves the existing contiguous/parity input contract. */
        public Rule(Integer dayOfWeek, Integer firstWeek, Integer lastWeek, Parity parity) {
            this(dayOfWeek, firstWeek, lastWeek, parity, null);
        }
    }
    public record Input(@NotBlank @Size(max = 200) String name, @Size(max = 200) String teacher,
            @NotBlank @Size(max = 255) String location, LocalTime startTime, LocalTime endTime,
            @Positive Integer startUnit, @Positive Integer endUnit, LocalDate date, @jakarta.validation.Valid Rule recurrence,
            @Size(max = 1000) String note) {}
    public record Conflict(long id, String title, LocalDate date, LocalTime startTime, LocalTime endTime) {}
    public record Draft(UUID id, Input course, List<LocalDate> dates, List<Conflict> conflicts, Instant expiresAt) {}
    public enum Source { AI_TEXT, AI_IMAGE }
    public record Group(@NotNull @Valid Input course, @NotNull Source source) {}
    public record BatchInput(@NotBlank @Size(max = 32) String semesterId,
            @NotEmpty @Size(max = 20) List<@NotNull @Valid Group> groups) {}
    public record PreviewGroup(Input course, Source source, List<LocalDate> dates, List<Conflict> conflicts) {}
    public record BatchDraft(UUID id, String semesterId, List<PreviewGroup> groups, Instant expiresAt) {}
    public record BatchReceipt(UUID id, String semesterId, List<UUID> courseIds) {}
    public record AssistantCourse(UUID id, UUID batchId, String semesterId, String name, String location,
            LocalTime startTime, LocalTime endTime, List<LocalDate> dates, Source source, Instant createdAt, Instant revokedAt,
            Rule recurrence, LocalDate scheduledDate, List<Conflict> conflicts) {}
    public record AssistantRevocation(UUID id, String semesterId, Instant revokedAt) {}
    private record BatchSaved(String semester, List<PreviewGroup> groups, Instant expiry, BatchReceipt receipt, boolean cancelled) {}
    private record Saved(Input input, String conflicts, Instant expiry, boolean confirmed) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final ScheduleWriteLock lock;
    private final CurrentScheduleSync current;
    private final CourseSessionRepository courses;
    private final Clock clock;
    private final ClassroomTimetable unitTimes;

    /** Connects the current-term calendar, shared course lock, database and codec. */
    public ManualCourseService(JdbcTemplate jdbc, ObjectMapper json, ScheduleWriteLock lock,
            CurrentScheduleSync current, CourseSessionRepository courses, Clock clock, ClassroomTimetable unitTimes) {
        this.jdbc = jdbc;
        this.json = json;
        this.lock = lock;
        this.current = current;
        this.courses = courses;
        this.clock = clock;
        this.unitTimes = unitTimes;
    }

    /** Stores a short-lived owned preview (not a course); returns real dates and existing conflicts. */
    @Transactional
    public Draft draft(String owner, Input input) {
        lock.acquire(owner);
        var term = current.requiredTerm(owner);
        input = normalizeTimes(input);
        var dates = dates(term, input);
        var collisions = conflicts(owner, term.id(), input, dates, null);
        var id = UUID.randomUUID();
        var expiry = clock.instant().plusSeconds(900);
        jdbc.update("""
                INSERT INTO manual_course_drafts(id,user_id,semester_id,definition,conflicts,expires_at)
                VALUES (?,?,?,?::jsonb,?::jsonb,?)
                """, id, owner, term.id(), json.writeValueAsString(input), json.writeValueAsString(collisions), Timestamp.from(expiry));
        return new Draft(id, input, dates, collisions, expiry);
    }

    /** Commits an owned, unexpired draft once; refuses unexpected conflicts and requires explicit override. */
    @Transactional
    public UUID confirm(String owner, UUID id, boolean allowConflict) {
        lock.acquire(owner);
        var term = current.requiredTerm(owner);
        var saved = jdbc.query("""
                SELECT definition::text, conflicts::text, expires_at, confirmed_at FROM manual_course_drafts
                WHERE id=? AND user_id=? AND semester_id=?
                """, (rs, index) -> new Saved(json.readValue(rs.getString(1), Input.class), rs.getString(2),
                    rs.getTimestamp(3).toInstant(), rs.getTimestamp(4) != null), id, owner, term.id()).stream()
                .findFirst().orElseThrow(() -> new AuthFailure(404, "DRAFT_NOT_FOUND"));
        if (saved.confirmed()) return id;
        if (!clock.instant().isBefore(saved.expiry())) throw new AuthFailure(409, "DRAFT_EXPIRED");
        var dates = dates(term, saved.input());
        var collisions = conflicts(owner, term.id(), saved.input(), dates, null);
        if (!json.readTree(saved.conflicts()).equals(json.readTree(json.writeValueAsString(collisions)))) {
            throw new AuthFailure(409, "DRAFT_CONFLICTS_CHANGED");
        }
        if (!collisions.isEmpty() && !allowConflict) throw new AuthFailure(409, "COURSE_CONFLICT");
        jdbc.update("""
                INSERT INTO manual_courses(id,user_id,semester_id,definition,created_by) VALUES (?,?,?,?::jsonb,?)
                """, id, owner, term.id(), json.writeValueAsString(saved.input()), owner);
        insertOccurrences(owner, term.id(), id, saved.input(), dates);
        jdbc.update("UPDATE manual_course_drafts SET confirmed_at=now() WHERE id=? AND user_id=?", id, owner);
        return id;
    }

    /**
     * Previews an ordered batch for owner in the currently verified term.
     * Returns an immutable, expiring confirmation ID and actual dates and conflicts.
     */
    @Transactional
    public BatchDraft draftBatch(String owner, BatchInput input) {
        lock.acquire(owner);
        var term = current.requiredTerm(owner);
        if (!term.id().equals(input.semesterId())) throw new AuthFailure(409, "DRAFT_TERM_CHANGED");
        var previews = previewGroups(owner, term, input.groups());
        var id = UUID.randomUUID();
        var expiry = clock.instant().plusSeconds(900);
        jdbc.update("""
                INSERT INTO manual_course_batch_drafts(id,user_id,semester_id,preview,expires_at)
                VALUES (?,?,?,?::jsonb,?)
                """, id, owner, term.id(), json.writeValueAsString(previews), Timestamp.from(expiry));
        return new BatchDraft(id, term.id(), previews, expiry);
    }

    /**
     * Commits all groups for owner or rolls back the entire transaction.
     * Repeating an already committed ID returns the same receipt, even after the term changes.
     */
    @Transactional
    public BatchReceipt confirmBatch(String owner, UUID id, boolean allowConflict) {
        lock.acquire(owner);
        var saved = jdbc.query("""
                SELECT semester_id,preview::text,expires_at,receipt::text,cancelled_at
                FROM manual_course_batch_drafts WHERE id=? AND user_id=?
                """, (rs, index) -> new BatchSaved(rs.getString(1),
                    List.of(json.readValue(rs.getString(2), PreviewGroup[].class)), rs.getTimestamp(3).toInstant(),
                    rs.getString(4) == null ? null : json.readValue(rs.getString(4), BatchReceipt.class), rs.getTimestamp(5) != null), id, owner)
                .stream().findFirst().orElseThrow(() -> new AuthFailure(404, "DRAFT_NOT_FOUND"));
        if (saved.receipt() != null) return saved.receipt();
        if (saved.cancelled()) throw new AuthFailure(409, "DRAFT_CANCELLED");
        if (!clock.instant().isBefore(saved.expiry())) throw new AuthFailure(409, "DRAFT_EXPIRED");
        var term = current.requiredTerm(owner);
        if (!term.id().equals(saved.semester())) throw new AuthFailure(409, "DRAFT_TERM_CHANGED");
        var checked = previewGroups(owner, term, saved.groups().stream()
                .map(row -> new Group(row.course(), row.source())).toList());
        if (!checked.equals(saved.groups())) throw new AuthFailure(409, "DRAFT_CONFLICTS_CHANGED");
        if (!allowConflict && checked.stream().anyMatch(group -> !group.conflicts().isEmpty())) {
            throw new AuthFailure(409, "COURSE_CONFLICT");
        }
        var ids = new ArrayList<UUID>();
        for (var group : checked) {
            var courseId = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO manual_courses(id,user_id,semester_id,definition,created_by,assistant_source,assistant_batch_id)
                    VALUES (?,?,?,?::jsonb,?,?,?)
                    """, courseId, owner, term.id(), json.writeValueAsString(group.course()), owner, group.source().name(), id);
            insertOccurrences(owner, term.id(), courseId, group.course(), group.dates(), group.source().name());
            ids.add(courseId);
        }
        var receipt = new BatchReceipt(id, term.id(), List.copyOf(ids));
        jdbc.update("UPDATE manual_course_batch_drafts SET receipt=?::jsonb WHERE id=? AND user_id=?",
                json.writeValueAsString(receipt), id, owner);
        return receipt;
    }

    /**
     * Resolves each group's school times and dates against the owner and term.
     * Rejects exact duplicates and reports both existing and between-group time conflicts.
     */
    private List<PreviewGroup> previewGroups(String owner, CurrentScheduleSync.Term term, List<Group> groups) {
        var previews = new ArrayList<PreviewGroup>();
        for (var group : groups) {
            var input = normalizeTimes(group.course());
            var dates = dates(term, input);
            var existing = courses.findAcademicWindow(owner, term.id(), dates.getFirst(), dates.getLast());
            var collisions = new ArrayList<>(conflicts(existing, input, dates, null));
            if (existing.stream().map(row -> row.toModel()).anyMatch(row -> dates.contains(row.date())
                    && duplicate(input, row.courseName(), row.classroom(), row.startTime(), row.endTime()))) {
                throw new AuthFailure(409, "DUPLICATE_COURSE");
            }
            for (int index = 0; index < previews.size(); index++) {
                var prior = previews.get(index);
                var other = prior.course();
                for (var day : dates) {
                    if (!prior.dates().contains(day)) continue;
                    if (duplicate(input, other.name(), other.location(), other.startTime(), other.endTime())) {
                        throw new AuthFailure(409, "DUPLICATE_COURSE");
                    }
                    if (other.startTime().isBefore(input.endTime()) && input.startTime().isBefore(other.endTime())) {
                        collisions.add(new Conflict(index + 1L, "草稿第" + (index + 1) + "组 · " + other.name(),
                                day, other.startTime(), other.endTime()));
                    }
                }
            }
            previews.add(new PreviewGroup(input, group.source(), dates, List.copyOf(collisions)));
        }
        return List.copyOf(previews);
    }

    /** Compares the schedule identity of input with the given course, location and clock interval. */
    private boolean duplicate(Input input, String name, String location, LocalTime start, LocalTime end) {
        return input.name().strip().equalsIgnoreCase(name.strip())
                && location != null && input.location().strip().equalsIgnoreCase(location.strip())
                && input.startTime().equals(start) && input.endTime().equals(end);
    }

    /** Cancels the owner's uncommitted batch; the same ID cannot subsequently be confirmed. */
    @Transactional
    public UUID cancelBatch(String owner, UUID id) {
        lock.acquire(owner);
        if (jdbc.update("""
                UPDATE manual_course_batch_drafts SET cancelled_at=coalesce(cancelled_at,now())
                WHERE id=? AND user_id=? AND receipt IS NULL
                """, id, owner) != 1) throw new AuthFailure(409, "DRAFT_NOT_CANCELLABLE");
        return id;
    }

    /** Lists the owner's assistant course history in stable reverse chronological order. */
    @Transactional(readOnly = true)
    public List<AssistantCourse> assistantCourses(String owner, boolean includeRevoked, String courseName, boolean revokedOnly, boolean checkConflict) {
        if (checkConflict && (courseName == null || courseName.isBlank())) throw new AuthFailure(400, "COURSE_OPERATION_INVALID");
        return jdbc.query("""
                SELECT m.id, m.assistant_batch_id, m.semester_id, m.definition::text, m.assistant_source, m.created_at,
                    m.revoked_at, coalesce((SELECT array_agg(c.class_date ORDER BY c.class_date)
                          FROM course_sessions c WHERE c.manual_course_id=m.id),ARRAY[]::date[]) AS dates
                FROM manual_courses m WHERE user_id=? AND assistant_source IS NOT NULL AND (? OR ? OR revoked_at IS NULL)
                  AND (NOT ? OR revoked_at IS NOT NULL) AND (?::text IS NULL OR definition->>'name'=?)
                ORDER BY created_at DESC,id DESC LIMIT 150
                """, (rs, index) -> {
                    var input = json.readValue(rs.getString(4), Input.class);
                    var dates = java.util.Arrays.stream((java.sql.Date[]) rs.getArray(8).getArray())
                            .map(java.sql.Date::toLocalDate).toList();
                    var revoked = rs.getTimestamp(7);
                    return new AssistantCourse(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3),
                            input.name(), input.location(), input.startTime(), input.endTime(), dates,
                            Source.valueOf(rs.getString(5)), rs.getTimestamp(6).toInstant(), revoked == null ? null : revoked.toInstant(),
                            input.recurrence(), input.date(), checkConflict && !dates.isEmpty() ? conflicts(owner, rs.getString(3), input, dates, rs.getObject(1, UUID.class)) : null);
                }, owner, includeRevoked, revokedOnly, revokedOnly, courseName, courseName);
    }

    public enum OperationKind { REMOVE, RESTORE, UPDATE }
    public enum OperationScope { SELECTED, ALL, LATEST_ADDITION, LATEST_REMOVAL }
    public record CourseMove(@Min(1) @Max(7) Integer dayOfWeek,
            @Min(1) @Max(12) Integer startUnit, @Min(1) @Max(12) Integer endUnit, @Size(max=255) String location) {}
    public record OperationRequest(@NotNull OperationKind kind, @NotNull OperationScope scope,
            @Size(max = 150) List<@NotNull UUID> ids, @Valid CourseMove move) {}
    public record OperationCourse(UUID id, String name, String semesterId, String location,
            LocalTime startTime, LocalTime endTime, List<LocalDate> dates) {}
    public record OperationPreview(UUID id, OperationKind kind, List<OperationCourse> courses, Instant expiresAt) {}
    public record OperationReceipt(UUID id, OperationKind kind, Instant appliedAt, LocalDate changedOn) {}
    private record OperationRow(UUID id, String semester, Input input, Source source, long revision,
            Instant revokedAt, List<LocalDate> dates) {}
    private record OperationItem(OperationRow before, Input after, List<LocalDate> dates) {}
    private record OperationSnapshot(List<OperationItem> items) {}
    private record SavedOperation(UUID id, OperationKind kind, OperationSnapshot snapshot, Instant expiresAt,
            Instant appliedAt, UUID restoresId) {}

    /** Load owned AI definitions and actual occurrence dates, including auditable revoked definitions.
     * @param owner authenticated application user
     * @return all owned AI definitions in creation order, newest first
     */
    private List<OperationRow> operationRows(String owner) {
        return jdbc.query("""
                SELECT m.id, m.semester_id, m.definition::text, m.assistant_source, m.revision, m.revoked_at,
                    ARRAY(SELECT c.class_date FROM course_sessions c
                          WHERE c.owner_id=m.user_id AND c.manual_course_id=m.id ORDER BY c.class_date)
                FROM manual_courses m WHERE m.user_id=? AND m.assistant_source IN ('AI_TEXT','AI_IMAGE')
                ORDER BY m.created_at DESC,m.id DESC
                """, (rs, index) -> {
                    var revoked = rs.getTimestamp(6);
                    var dates = java.util.Arrays.stream((java.sql.Date[]) rs.getArray(7).getArray())
                            .map(java.sql.Date::toLocalDate).toList();
                    return new OperationRow(rs.getObject(1, UUID.class), rs.getString(2),
                            json.readValue(rs.getString(3), Input.class), Source.valueOf(rs.getString(4)),
                            rs.getLong(5), revoked == null ? null : revoked.toInstant(), dates);
                }, owner);
    }

    /** Read the owner's saved preview or latest still-restorable removal.
     * @param owner authenticated application user
     * @param id exact preview ID, or null to find the latest applied removal
     * @return operation snapshot, or null when absent
     */
    private SavedOperation savedOperation(String owner, UUID id) {
        String where = id == null ? """
                AND a.id=(SELECT latest.id FROM assistant_course_operations latest
                          WHERE latest.user_id=a.user_id AND latest.kind='REMOVE' AND latest.applied_at IS NOT NULL
                          ORDER BY latest.applied_order DESC LIMIT 1)
                AND NOT EXISTS (
                    SELECT 1 FROM assistant_course_operations r
                    WHERE r.restores_id=a.id AND r.applied_at IS NOT NULL)
                """ : "AND a.id=?";
        var arguments = id == null ? new Object[]{owner} : new Object[]{owner, id};
        return jdbc.query("""
                SELECT a.id,a.kind,a.snapshot::text,a.expires_at,a.applied_at,a.restores_id
                FROM assistant_course_operations a WHERE a.user_id=?
                """ + where, (rs, index) -> {
                    var applied = rs.getTimestamp(5);
                    return new SavedOperation(rs.getObject(1, UUID.class), OperationKind.valueOf(rs.getString(2)),
                            json.readValue(rs.getString(3), OperationSnapshot.class), rs.getTimestamp(4).toInstant(),
                            applied == null ? null : applied.toInstant(), rs.getObject(6, UUID.class));
                }, arguments).stream().findFirst().orElse(null);
    }

    /** Freeze the reviewed target set without changing any course.
     * @param owner authenticated application user
     * @param request validated scope, target IDs and optional schedule edit
     * @return reviewable immutable target list and confirmation ID
     * @throws AuthFailure if a target changed, cannot be found, or is outside the supported scope
     */
    @Transactional
    public OperationPreview previewOperation(String owner, OperationRequest request) {
        lock.acquire(owner);
        var ids = request.ids() == null ? List.<UUID>of() : request.ids();
        boolean selectedIds = request.scope() == OperationScope.SELECTED;
        if (selectedIds == ids.isEmpty() || (request.kind() != OperationKind.UPDATE && request.move() != null))
            throw new AuthFailure(400, "COURSE_OPERATION_INVALID");
        var rows = operationRows(owner);
        var active = rows.stream().filter(row -> row.revokedAt() == null).toList();
        var items = new ArrayList<OperationItem>();
        UUID restoresId = null;
        if (request.kind() == OperationKind.RESTORE) {
            if (request.scope() == OperationScope.LATEST_ADDITION)
                throw new AuthFailure(400, "COURSE_OPERATION_INVALID");
            var latest = request.scope() == OperationScope.LATEST_REMOVAL ? savedOperation(owner, null) : null;
            if (request.scope() == OperationScope.LATEST_REMOVAL && latest == null)
                throw new AuthFailure(404, "COURSE_OPERATION_NO_MATCH");
            restoresId = latest == null ? null : latest.id();
            // Only the applied removal of this exact revision can supply its occurrence dates.
            var snapshots = jdbc.query("""
                    SELECT item::text FROM assistant_course_operations a
                    CROSS JOIN LATERAL jsonb_array_elements(a.snapshot->'items') item
                    JOIN manual_courses m ON m.id=(item->'before'->>'id')::uuid
                    WHERE a.user_id=? AND m.user_id=a.user_id AND a.kind='REMOVE' AND a.applied_at IS NOT NULL
                    AND m.revoked_at IS NOT NULL AND m.assistant_source IN ('AI_TEXT','AI_IMAGE')
                    AND m.revision=(item->'before'->>'revision')::bigint+1
                    AND (?::uuid IS NULL OR a.id=?::uuid) ORDER BY m.created_at,m.id
                    """, (rs, index) -> json.readValue(rs.getString(1), OperationItem.class), owner, restoresId, restoresId);
            var revoked = rows.stream().collect(java.util.stream.Collectors.toMap(OperationRow::id, row -> row));
            for (var snapshot : snapshots) {
                var original = snapshot.before();
                if (request.scope() != OperationScope.SELECTED || ids.contains(original.id()))
                    items.add(new OperationItem(revoked.get(original.id()), original.input(), original.dates()));
            }
            if (request.scope() == OperationScope.SELECTED && items.size() != ids.size())
                throw new AuthFailure(404, "COURSE_OPERATION_NO_MATCH");
        } else {
            List<OperationRow> selected = switch (request.scope()) {
                case ALL -> active;
                case SELECTED -> active.stream().filter(row -> ids.contains(row.id())).toList();
                case LATEST_ADDITION -> {
                    if (rows.isEmpty()) yield List.of();
                    var latestId = rows.getFirst().id();
                    var batch = jdbc.queryForObject("SELECT assistant_batch_id FROM manual_courses WHERE id=? AND user_id=?",
                            UUID.class, latestId, owner);
                    if (batch == null) yield active.stream().filter(row -> row.id().equals(latestId)).toList();
                    var batchIds = jdbc.queryForList("SELECT id FROM manual_courses WHERE user_id=? AND assistant_batch_id=?",
                            UUID.class, owner, batch);
                    yield active.stream().filter(row -> batchIds.contains(row.id())).toList();
                }
                case LATEST_REMOVAL -> throw new AuthFailure(400, "COURSE_OPERATION_INVALID");
            };
            if (request.scope() == OperationScope.SELECTED && selected.size() != ids.size()) {
                throw new AuthFailure(409, "COURSE_OPERATION_CHANGED");
            }
            if (request.kind() == OperationKind.UPDATE) {
                if (selected.size() != 1 || request.scope() != OperationScope.SELECTED || request.move() == null) {
                    throw new AuthFailure(400, "COURSE_OPERATION_INVALID");
                }
                var row = selected.getFirst();
                var term = current.requiredTerm(owner);
                if (!term.id().equals(row.semester())) throw new AuthFailure(409, "DRAFT_TERM_CHANGED");
                var input = moveCourse(row.input(), request.move());
                var dates = dates(term, input);
                if (!conflicts(owner, term.id(), input, dates, row.id()).isEmpty()) throw new AuthFailure(409, "COURSE_CONFLICT");
                items.add(new OperationItem(row, input, dates));
            } else {
                for (var row : selected) items.add(new OperationItem(row, row.input(), row.dates()));
            }
        }
        if (items.isEmpty()) throw new AuthFailure(404, "COURSE_OPERATION_NO_MATCH");
        var id = UUID.randomUUID();
        var expiry = clock.instant().plusSeconds(900);
        jdbc.update("""
                INSERT INTO assistant_course_operations (id,user_id,kind,snapshot,expires_at,restores_id)
                VALUES (?,?,?,?::jsonb,?,?)
                """, id, owner, request.kind().name(), json.writeValueAsString(new OperationSnapshot(items)), Timestamp.from(expiry), restoresId);
        var display = items.stream().map(item -> new OperationCourse(item.before().id(), item.after().name(),
                item.before().semester(), item.after().location(), item.after().startTime(), item.after().endTime(), item.dates())).toList();
        return new OperationPreview(id, request.kind(), display, expiry);
    }

    /** Reuse the existing schedule validator for a partial weekday/period edit.
     * @param input stored definition
     * @param move explicitly supplied changes
     * @return replacement definition with the untouched fields preserved
     */
    private Input moveCourse(Input input, CourseMove move) {
        var rule = input.recurrence();
        var date = input.date();
        if (move.dayOfWeek() != null) {
            if (rule != null) rule = new Rule(move.dayOfWeek(), rule.firstWeek(), rule.lastWeek(), rule.parity(), rule.weeks());
            else if (date != null) date = date.plusDays(move.dayOfWeek() - date.getDayOfWeek().getValue());
        }
        boolean period = move.startUnit() != null && move.endUnit() != null;
        if ((move.startUnit() == null) != (move.endUnit() == null) || !period && move.dayOfWeek() == null && (move.location() == null || move.location().isBlank()))
            throw new AuthFailure(400, "COURSE_OPERATION_INVALID");
        return normalizeTimes(new Input(input.name(), input.teacher(), move.location() == null ? input.location() : move.location(),
                period ? null : input.startTime(), period ? null : input.endTime(),
                period ? move.startUnit() : input.startUnit(), period ? move.endUnit() : input.endUnit(), date, rule, input.note()));
    }

    /** Invalidate an uncommitted preview under the same lock as confirmation.
     * @param owner authenticated application user
     * @param id reviewed preview identifier
     * @return cancelled ID, including repeated cancellation of an expired preview
     */
    @Transactional
    public UUID cancelOperation(String owner, UUID id) {
        lock.acquire(owner);
        var saved = savedOperation(owner, id);
        if (saved == null) throw new AuthFailure(404, "COURSE_OPERATION_NO_MATCH");
        if (saved.appliedAt() != null) throw new AuthFailure(409, "COURSE_OPERATION_CHANGED");
        jdbc.update("UPDATE assistant_course_operations SET expires_at=least(expires_at, ?) WHERE id=? AND user_id=?",
                Timestamp.from(clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MICROS)), id, owner);
        return id;
    }

    /** Apply the exact reviewed snapshot under the same owner lock as official sync and course edits.
     * @param owner authenticated application user
     * @param id reviewed preview identifier, also used as the idempotency key
     * @return stable committed receipt, including the earliest changed date for timetable refresh
     * @throws AuthFailure if the preview expired, a revision changed, or an update now collides
     */
    @Transactional
    public OperationReceipt confirmOperation(String owner, UUID id) {
        return confirmOperation(owner, id, null);
    }

    /** Apply an owned snapshot, optionally restricting removal to selected original course IDs.
     * @param owner authenticated owner @param id original preview @param ids selected IDs or null for full preview
     * @return the persisted operation receipt
     */
    @Transactional
    public OperationReceipt confirmOperation(String owner, UUID id, List<UUID> ids) {
        lock.acquire(owner);
        var saved = savedOperation(owner, id);
        if (saved == null) throw new AuthFailure(404, "COURSE_OPERATION_NO_MATCH");
        var items = saved.snapshot().items();
        if (ids != null) {
            var selected = new java.util.HashSet<>(ids);
            var subset = items.stream().filter(item -> selected.contains(item.before().id())).toList();
            if (saved.kind() != OperationKind.REMOVE || ids.isEmpty() || subset.size() != ids.size()
                    || saved.appliedAt() != null && subset.size() != items.size())
                throw new AuthFailure(409, "COURSE_OPERATION_CHANGED");
            items = subset;
        }
        var changedOn = items.stream()
                .flatMap(item -> java.util.stream.Stream.concat(item.before().dates().stream(), item.dates().stream()))
                .min(LocalDate::compareTo).orElse(null);
        if (saved.appliedAt() != null) return new OperationReceipt(id, saved.kind(), saved.appliedAt(), changedOn);
        var now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        if (!now.isBefore(saved.expiresAt())) throw new AuthFailure(409, "COURSE_OPERATION_EXPIRED");
        if (saved.kind() == OperationKind.UPDATE) {
            var item = saved.snapshot().items().getFirst();
            var term = current.requiredTerm(owner);
            if (!term.id().equals(item.before().semester()) || !dates(term, item.after()).equals(item.dates()))
                throw new AuthFailure(409, "COURSE_OPERATION_CHANGED");
            if (!conflicts(owner, term.id(), item.after(), item.dates(), item.before().id()).isEmpty())
                throw new AuthFailure(409, "COURSE_CONFLICT");
        }
        for (var item : items) {
            var before = item.before();
            if (jdbc.update("""
                    UPDATE manual_courses SET revision=revision+1,revoked_at=?,definition=?::jsonb
                    WHERE id=? AND user_id=? AND assistant_source IN ('AI_TEXT','AI_IMAGE') AND revision=? AND (revoked_at IS NOT NULL)=?
                    """, saved.kind() == OperationKind.REMOVE ? Timestamp.from(now) : null,
                    json.writeValueAsString(item.after()), before.id(), owner, before.revision(), saved.kind() == OperationKind.RESTORE) != 1)
                throw new AuthFailure(409, "COURSE_OPERATION_CHANGED");
            jdbc.update("DELETE FROM course_sessions WHERE owner_id=? AND manual_course_id=?", owner, before.id());
            if (saved.kind() != OperationKind.REMOVE)
                insertOccurrences(owner, before.semester(), before.id(), item.after(), item.dates(), before.source().name());
        }
        jdbc.update("UPDATE assistant_course_operations SET snapshot=?::jsonb,applied_at=?,applied_order=nextval('assistant_course_apply_order') WHERE id=? AND user_id=?",
                json.writeValueAsString(new OperationSnapshot(items)), Timestamp.from(now), id, owner);
        return new OperationReceipt(id, saved.kind(), now, changedOn);
    }

    /** Revokes an owned assistant course and all its occurrences, retaining an idempotent audit row. */
    @Transactional
    public AssistantRevocation revokeAssistant(String owner, UUID id) {
        lock.acquire(owner);
        var before = operationRows(owner).stream().filter(row -> row.id().equals(id)).findFirst()
                .orElseThrow(() -> new AuthFailure(404, "ASSISTANT_COURSE_NOT_FOUND"));
        if (before.revokedAt() != null) return new AssistantRevocation(id, before.semester(), before.revokedAt());
        var preview = previewOperation(owner, new OperationRequest(OperationKind.REMOVE, OperationScope.SELECTED, List.of(id), null));
        return new AssistantRevocation(id, before.semester(), confirmOperation(owner, preview.id()).appliedAt());
    }

    /** Replaces an owned definition and all its occurrences atomically, rejecting new collisions by default. */
    @Transactional
    public void update(String owner, UUID id, Input input, boolean allowConflict) {
        lock.acquire(owner);
        var term = current.requiredTerm(owner);
        input = normalizeTimes(input);
        var dates = dates(term, input);
        if (jdbc.update("UPDATE manual_courses SET definition=?::jsonb,revision=revision+1 WHERE id=? AND user_id=? AND semester_id=? AND revoked_at IS NULL",
                json.writeValueAsString(input), id, owner, term.id()) != 1) {
            throw new AuthFailure(404, "COURSE_NOT_FOUND");
        }
        if (!allowConflict && !conflicts(owner, term.id(), input, dates, id).isEmpty()) {
            throw new AuthFailure(409, "COURSE_CONFLICT");
        }
        var source = jdbc.query("""
                SELECT assistant_source FROM course_sessions WHERE manual_course_id=? AND owner_id=? LIMIT 1
                """, (rs, index) -> rs.getString(1), id, owner);
        jdbc.update("DELETE FROM course_sessions WHERE manual_course_id=? AND owner_id=?", id, owner);
        insertOccurrences(owner, term.id(), id, input, dates, source.isEmpty() ? null : source.getFirst());
    }

    /** Deletes only a manual definition of this owner and its current-term occurrences via FK cascade. */
    @Transactional
    public void delete(String owner, UUID id) {
        lock.acquire(owner);
        if (jdbc.update("DELETE FROM manual_courses WHERE id=? AND user_id=? AND semester_id=? AND assistant_source IS NULL",
                id, owner, current.requiredTerm(owner).id()) != 1) throw new AuthFailure(404, "COURSE_NOT_FOUND");
    }

    /** Discards draft payloads after the idempotency window, without touching confirmed courses. */
    @Scheduled(fixedDelay = 900000)
    public void expireDrafts() {
        jdbc.update("DELETE FROM manual_course_drafts WHERE expires_at < now() - interval '1 day'");
        jdbc.update("DELETE FROM manual_course_batch_drafts WHERE expires_at < now() - interval '1 day'");
        jdbc.update("DELETE FROM assistant_course_operations WHERE applied_at IS NULL AND expires_at < now() - interval '1 day'");
    }

    /** Resolves school units through the verified schedule; rejects contradictory supplied time and units. */
    private Input normalizeTimes(Input input) {
        if (input.startUnit() == null && input.endUnit() == null) {
            if (input.startTime() == null || input.endTime() == null) throw new IllegalArgumentException("Missing course times");
            return input;
        }
        if (input.startUnit() == null || input.endUnit() == null || input.startUnit() > input.endUnit()
                || input.startUnit() < 1 || input.endUnit() > ClassroomTimetable.UNIT_COUNT) {
            throw new IllegalArgumentException("Invalid school units");
        }
        if (!unitTimes.timesVerified()) throw new AuthFailure(409, "UNIT_TIMES_UNAVAILABLE");
        var start = unitTimes.units().get(input.startUnit() - 1).start();
        var end = unitTimes.units().get(input.endUnit() - 1).end();
        if ((input.startTime() != null && !input.startTime().equals(start))
                || (input.endTime() != null && !input.endTime().equals(end))) {
            throw new IllegalArgumentException("School units do not match chosen times");
        }
        return new Input(input.name(), input.teacher(), input.location(), start, end, input.startUnit(), input.endUnit(),
                input.date(), input.recurrence(), input.note());
    }

    /** Expands a one-off or week/parity rule into dates within the verified calendar. */
    static List<LocalDate> dates(CurrentScheduleSync.Term term, Input input) {
        if (!input.startTime().isBefore(input.endTime()) || (input.date() == null) == (input.recurrence() == null)
                || (input.startUnit() == null) != (input.endUnit() == null)
                || (input.startUnit() != null && input.startUnit() > input.endUnit())) {
            throw new IllegalArgumentException("Invalid manual course");
        }
        if (input.date() != null) {
            if (input.date().isBefore(term.startsOn()) || input.date().isAfter(term.endsOn())) {
                throw new AuthFailure(409, "DATE_OUTSIDE_CURRENT_TERM");
            }
            return List.of(input.date());
        }
        var rule = input.recurrence();
        if (term.startsOn().plusWeeks(rule.lastWeek() - 1L).isAfter(term.endsOn())) {
            throw new AuthFailure(409, "DATE_OUTSIDE_CURRENT_TERM");
        }
        if (rule.firstWeek() > rule.lastWeek() || rule.weeks() != null && (rule.weeks().isEmpty()
                || !rule.weeks().equals(rule.weeks().stream().distinct().sorted().toList())
                || !rule.firstWeek().equals(rule.weeks().getFirst()) || !rule.lastWeek().equals(rule.weeks().getLast())
                || rule.parity() != Parity.EVERY)) throw new IllegalArgumentException("Invalid week selection");
        var dates = new ArrayList<LocalDate>();
        for (int week = rule.firstWeek(); week <= rule.lastWeek(); week++) {
            if (rule.weeks() != null && !rule.weeks().contains(week)) continue;
            if (rule.parity() != Parity.EVERY && (week % 2 == 1) != (rule.parity() == Parity.ODD)) continue;
            var date = term.startsOn().plusWeeks(week - 1L).plusDays(rule.dayOfWeek() - 1L);
            if (date.isAfter(term.endsOn())) throw new AuthFailure(409, "DATE_OUTSIDE_CURRENT_TERM");
            dates.add(date);
        }
        if (dates.isEmpty()) throw new IllegalArgumentException("No recurring dates");
        return dates;
    }

    /** Lists overlap in half-open intervals; adjacent classes are not conflicts. */
    private List<Conflict> conflicts(String owner, String semester, Input input, List<LocalDate> dates, UUID skip) {
        var existing = courses.findAcademicWindow(owner, semester, dates.getFirst(), dates.getLast());
        return conflicts(existing, input, dates, skip);
    }

    private List<Conflict> conflicts(List<CourseSessionEntity> existing, Input input, List<LocalDate> dates, UUID skip) {
        var dateSet = java.util.Set.copyOf(dates);
        var found = new ArrayList<Conflict>();
        for (var row : existing) {
            if (skip != null && skip.equals(row.manualCourseId())) continue;
            var course = row.toModel();
            if (dateSet.contains(course.date()) && course.startTime().isBefore(input.endTime())
                    && input.startTime().isBefore(course.endTime())) {
                found.add(new Conflict(row.id(), course.courseName(), course.date(), course.startTime(), course.endTime()));
            }
        }
        return List.copyOf(found);
    }

    /** Inserts the display projection; the manual foreign key protects source and ownership. */
    private void insertOccurrences(String owner, String semester, UUID id, Input input, List<LocalDate> dates) {
        insertOccurrences(owner, semester, id, input, dates, null);
    }

    /** Inserts owner and semester scoped dates with an optional verified AI source. */
    private void insertOccurrences(String owner, String semester, UUID id, Input input, List<LocalDate> dates, String source) {
        jdbc.batchUpdate("""
                INSERT INTO course_sessions(owner_id,semester_id,lesson_id,course_name,class_date,start_time,end_time,
                    start_unit,end_unit,classroom,teacher,manual_course_id,assistant_source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                """, dates.stream().map(date -> new Object[]{owner, semester, "manual-" + id, input.name(), date,
                input.startTime(), input.endTime(), input.startUnit(), input.endUnit(), input.location(), input.teacher(), id, source}).toList());
    }
}
