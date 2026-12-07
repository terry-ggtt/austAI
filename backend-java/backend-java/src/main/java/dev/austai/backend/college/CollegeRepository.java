package dev.austai.backend.college;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class CollegeRepository {
    private static final String ENABLED_COLLEGES = """
            SELECT id,name,short_name,aliases,official_url,source_url,source_verified_at
            FROM college WHERE enabled
            """;
    private final JdbcTemplate jdbc;

    /** @param jdbc pooled PostgreSQL client */
    public CollegeRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** @return enabled teaching units in insertion order */
    public List<CollegeResponse> list() {
        return find(ENABLED_COLLEGES + " ORDER BY id");
    }

    /**
     * @param id stable college ID
     * @return enabled teaching unit if present
     */
    public Optional<CollegeResponse> findById(long id) {
        return find(ENABLED_COLLEGES + " AND id=?", id).stream().findFirst();
    }

    /**
     * @param sql repository-owned SELECT
     * @param parameters bound query values
     * @return records mapped to public DTOs
     */
    private List<CollegeResponse> find(String sql, Object... parameters) {
        return jdbc.query(sql, (r, rowNumber) -> new CollegeResponse(r.getLong("id"),
                r.getString("name"), r.getString("short_name"),
                List.of((String[]) r.getArray("aliases").getArray()), r.getString("official_url"),
                r.getString("source_url"), r.getObject("source_verified_at", OffsetDateTime.class)),
                parameters);
    }
}
