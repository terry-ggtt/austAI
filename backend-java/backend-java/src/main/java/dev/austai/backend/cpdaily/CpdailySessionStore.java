package dev.austai.backend.cpdaily;

import dev.austai.backend.secondclassroom.service.SecondClassroomTokenCipher;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.security.model.AuthFailure;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

@Repository
class CpdailySessionStore {
    record Saved(UUID generation, Instant verifiedAt, String encryptedCookies) {}

    private final JdbcTemplate jdbc;
    private final SecondClassroomTokenCipher cipher;
    private final CpdailyClient upstream;

    CpdailySessionStore(JdbcTemplate jdbc, SecondClassroomTokenCipher cipher, CpdailyClient upstream) {
        this.jdbc = jdbc;
        this.cipher = cipher;
        this.upstream = upstream;
    }

    boolean enabled() {
        return cipher.configured();
    }

    Saved find(String owner) {
        return jdbc.query("""
                SELECT generation, verified_at, encrypted_cookies FROM cpdaily_authorizations WHERE user_id = ?
                """, (rs, n) -> new Saved(rs.getObject("generation", UUID.class),
                rs.getTimestamp("verified_at").toInstant(), rs.getString("encrypted_cookies")), owner)
                .stream().findFirst().orElse(null);
    }

    UUID save(String owner, CpdailyClient.Session session, Instant verifiedAt) {
        var generation = UUID.randomUUID();
        var encrypted = cipher.encrypt(context(owner, generation), upstream.exportCookies(session, verifiedAt));
        jdbc.update("""
                INSERT INTO cpdaily_authorizations (user_id, generation, encrypted_cookies, verified_at)
                VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET generation = EXCLUDED.generation,
                    encrypted_cookies = EXCLUDED.encrypted_cookies, verified_at = EXCLUDED.verified_at
                """, owner, generation, encrypted, Timestamp.from(verifiedAt));
        return generation;
    }

    CpdailyClient.Session restore(String owner, Saved saved, Instant now) {
        try {
            return upstream.restoreCookies(cipher.decrypt(context(owner, saved.generation()), saved.encryptedCookies()), now);
        } catch (SecondClassroomFailure invalidCiphertext) {
            throw new AuthFailure(503, "AUTH_STORAGE_UNAVAILABLE");
        }
    }

    // Rotate only the generation still owned by this login. Logout or reauthorization must win.
    UUID refresh(String owner, UUID previous, String cookies, Instant verified) {
        var generation = UUID.randomUUID();
        var encrypted = cipher.encrypt(context(owner, generation), cookies);
        int changed = jdbc.update("""
                UPDATE cpdaily_authorizations SET generation = ?, encrypted_cookies = ?, verified_at = ?
                WHERE user_id = ? AND generation = ?
                """, generation, encrypted, Timestamp.from(verified), owner, previous);
        return changed == 1 ? generation : null;
    }

    void delete(String owner) {
        jdbc.update("DELETE FROM cpdaily_authorizations WHERE user_id = ?", owner);
    }

    void invalidate(String owner, UUID generation) {
        jdbc.update("DELETE FROM cpdaily_authorizations WHERE user_id = ? AND generation = ?", owner, generation);
    }

    private static String context(String owner, UUID generation) {
        return "cpdaily:" + owner + ":" + generation;
    }
}
