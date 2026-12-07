package dev.austai.backend.memory;

import dev.austai.backend.security.model.AuthenticatedUser;
import dev.austai.backend.security.model.AuthFailure;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import java.util.*;

/** Current-user memory API; application authentication is also used for Agent service requests. */
@RestController
@RequestMapping("/api/v1/memories")
public class MemoryController {
    private final MemoryService service;
    public record Confirmation(boolean confirmed) {}
    /** @param service owned preference persistence */
    public MemoryController(MemoryService service) { this.service = service; }
    /** @param user resolved authenticated identity @return active owned memory rows */
    @GetMapping
    public List<MemoryService.Memory> list(@AuthenticationPrincipal AuthenticatedUser user) { return service.list(user.id()); }
    /** @param user resolved identity @param input explicit preference @return stored memory identifier */
    @PostMapping
    public Map<String, UUID> save(@AuthenticationPrincipal AuthenticatedUser user, @RequestBody MemoryService.Input input) {
        return Map.of("memoryId", service.save(user.id(), input));
    }
    /** @param user resolved identity @param id owned memory @param body confirmation @return removal outcome without revealing another owner */
    @DeleteMapping("/{id}")
    public Map<String, Boolean> delete(@AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID id, @RequestBody Confirmation body) {
        if (!body.confirmed()) throw new AuthFailure(400, "MEMORY_CONFIRMATION_REQUIRED");
        return Map.of("deleted", service.delete(user.id(), id));
    }
    /** @param user resolved identity @param body explicit clear-all confirmation @return owned removal count */
    @DeleteMapping
    public Map<String, Integer> clear(@AuthenticationPrincipal AuthenticatedUser user, @RequestBody Confirmation body) {
        if (!body.confirmed()) throw new AuthFailure(400, "MEMORY_CONFIRMATION_REQUIRED");
        return Map.of("deleted", service.clear(user.id()));
    }
}
