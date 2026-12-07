package dev.austai.backend.secondclassroom.repository;

import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.Profile;
import dev.austai.backend.secondclassroom.model.SecondClassroomSession;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.*;
import java.util.*;

@Repository
public class SecondClassroomSessionRepository {
    private final JdbcTemplate jdbc;

    /**
     * @param jdbc existing PostgreSQL infrastructure
     */
    public SecondClassroomSessionRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param row verified encrypted credentials; atomically replaces account/session binding
     */
    public void save(SecondClassroomSession row) {
        jdbc.update(
                """
INSERT INTO second_classroom_sessions(user_id,school_id,student_code,external_user_id,
    encrypted_token,status,created_at,verified_at,generation,name,college_name,major_name,class_name,grade)
VALUES (?,?,?,?,?,'ACTIVE',?,?,?,?,?,?,?,?)
ON CONFLICT(user_id) DO UPDATE SET school_id=excluded.school_id,student_code=excluded.student_code,
    external_user_id=excluded.external_user_id,encrypted_token=excluded.encrypted_token,status='ACTIVE',
    created_at=excluded.created_at,verified_at=excluded.verified_at,generation=excluded.generation,
    name=excluded.name,college_name=excluded.college_name,major_name=excluded.major_name,class_name=excluded.class_name,grade=excluded.grade
""",
                row.userId(),
                row.schoolId(),
                row.studentCode(),
                row.externalUserId(),
                row.encryptedToken(),
                Timestamp.from(row.createdAt()),
                Timestamp.from(row.verifiedAt()),
                row.generation(),
                row.profile().name(),
                row.profile().collegeName(),
                row.profile().majorName(),
                row.profile().className(),
                row.profile().grade());
    }

    /**
     * @param owner authenticated internal ID
     * @return optional isolated row
     */
    public Optional<SecondClassroomSession> find(String owner) {
        return jdbc
                .query("SELECT * FROM second_classroom_sessions WHERE user_id=?", this::map, owner)
                .stream()
                .findFirst();
    }

    /**
     * @param rs row
     * @param index unused row index
     * @return credential entity
     * @throws SQLException DB failure
     */
    private SecondClassroomSession map(ResultSet rs, int index) throws SQLException {
        return new SecondClassroomSession(
                rs.getString("user_id"),
                rs.getString("school_id"),
                rs.getString("student_code"),
                rs.getString("external_user_id"),
                rs.getString("encrypted_token"),
                rs.getString("status"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("verified_at").toInstant(),
                rs.getObject("generation", UUID.class),
                new Profile(
                        rs.getString("student_code"),
                        rs.getString("name"),
                        rs.getString("college_name"),
                        rs.getString("major_name"),
                        rs.getString("class_name"),
                        rs.getObject("grade", Integer.class)));
    }

    /**
     * @param row failed generation; a stale response cannot invalidate a newer login
     */
    public void invalidate(SecondClassroomSession row) {
        jdbc.update(
                "UPDATE second_classroom_sessions SET status='INVALID',encrypted_token=NULL WHERE"
                        + " user_id=? AND generation=?",
                row.userId(),
                row.generation());
    }

    /**
     * @param row successful current profile verification
     * @param now verification instant
     */
    public void verified(SecondClassroomSession row, java.time.Instant now) {
        jdbc.update(
                "UPDATE second_classroom_sessions SET verified_at=? WHERE user_id=? AND"
                        + " generation=? AND status='ACTIVE'",
                Timestamp.from(now),
                row.userId(),
                row.generation());
    }

    /**
     * @param owner current identity; deletes local binding only
     */
    public void delete(String owner) {
        jdbc.update("DELETE FROM second_classroom_sessions WHERE user_id=?", owner);
    }
}
