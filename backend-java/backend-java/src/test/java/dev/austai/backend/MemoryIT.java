package dev.austai.backend;

import dev.austai.backend.memory.MemoryService;
import dev.austai.backend.security.model.AuthFailure;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class MemoryIT extends PostgresIntegrationSupport {
    @Autowired MemoryService memories;

    /** A stored preference survives rereads, updates in place, and cannot be read/deleted by another user. */
    @Test
    void ownerIsolationAndUpsert() {
        memories.clear("alice"); memories.clear("bob");
        var input = new MemoryService.Input("activity_preference", "preferred_categories", List.of("计算机竞赛"), null, true);
        var id = memories.save("alice", input);
        assertTrue(memories.list("bob").isEmpty());
        assertFalse(memories.delete("bob", id));
        assertEquals(id, memories.save("alice", new MemoryService.Input("activity_preference", "preferred_categories", List.of("机器人"), null, true)));
        assertEquals(List.of("机器人"), memories.list("alice").getFirst().memoryValue());
        assertEquals(0, memories.clear("bob"));
        assertTrue(memories.delete("alice", id));
        assertTrue(memories.list("alice").isEmpty());
    }

    /** Unconfirmed and sensitive preferences never become durable rows. */
    @Test
    void explicitConsentAndSensitiveContent() {
        assertThrows(AuthFailure.class, () -> memories.save("alice",
                new MemoryService.Input("interest", "topics", List.of("计算机"), null, false)));
        assertThrows(AuthFailure.class, () -> memories.save("alice",
                new MemoryService.Input("explicit_note", "note", List.of("密码: synthetic"), null, true)));
    }

    /** A deterministic Agent note key is accepted and repeated writes return the same record. */
    @Test
    void acceptsAgentNoteKeyWithoutRelaxingCredentialFilter() {
        var values = List.of("合成备注");
        var input = new MemoryService.Input("explicit_note", "note_0123456789abcdef0123456789", values, null, true);
        var id = memories.save("alice", input);
        try {
            assertEquals(id, memories.save("alice", input));
            assertEquals(values, memories.list("alice").stream()
                    .filter(row -> row.memoryId().equals(id)).findFirst().orElseThrow().memoryValue());
            var credentialLikeKey = "note_" + "a".repeat(64);
            assertThrows(AuthFailure.class, () -> memories.save("alice",
                    new MemoryService.Input("explicit_note", credentialLikeKey, values, null, true)));
        } finally {
            memories.delete("alice", id);
        }
    }
}
