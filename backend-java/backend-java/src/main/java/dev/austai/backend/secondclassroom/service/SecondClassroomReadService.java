package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.client.SecondClassroomOperation.*;
import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.client.*;
import dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.model.RankingScope;

import org.springframework.stereotype.Service;

import java.util.*;

@Service
public class SecondClassroomReadService {
    private final SecondClassroomSessionService sessions;
    private final SecondClassroomReadClient client;
    private final SecondClassroomAdapter adapter;

    private record Cached(java.util.UUID generation, long expires, SchoolConfig value) {}

    private final Map<String, Cached> configs = new java.util.concurrent.ConcurrentHashMap<>();
    private static final Set<String> ACTIVITY_FILTERS =
            Set.of(
                    "search",
                    "pageNum",
                    "pageSize",
                    "sortType",
                    "activityTime",
                    "classifyId",
                    "status",
                    "level",
                    "organizationName",
                    "fieldType",
                    "keyWord");

    /**
     * @param sessions isolated credentials
     * @param client read protocol
     * @param adapter safe DTO mapping
     */
    public SecondClassroomReadService(
            SecondClassroomSessionService sessions,
            SecondClassroomReadClient client,
            SecondClassroomAdapter adapter) {
        this.sessions = sessions;
        this.client = client;
        this.adapter = adapter;
    }

    /**
     * @param page requested page
     * @param size bounded page size
     * @return typed upstream pagination
     */
    private Map<String, Object> pagination(int page, int size) {
        if (page < 1 || size < 1 || size > 100) throw new SecondClassroomFailure(INVALID_INPUT);
        return new LinkedHashMap<>(Map.of("pageNum", page, "pageSize", size));
    }

    /**
     * @param filters only evidenced filters; no fixed time or speculative defaults
     * @return paginated activities
     */
    public Page<Activity> activities(Map<String, String> filters) {
        sessions.current();
        var fields = activityFilters(filters);
        var row = sessions.require();
        return sessions.execute(row, token -> adapter.page(client.read(ACTIVITIES, fields, token), adapter::activity));
    }

    /**
     * @param filters allowlisted source pagination and search fields
     * @param token current user's school credential
     * @return a live page using the same contract for browsing, recommendation and write rechecks
     */
    Page<Activity> activityPage(Map<String, String> filters, String token) {
        return adapter.page(client.read(ACTIVITIES, activityFilters(filters), token), adapter::activity);
    }

    /** @param filters caller inputs @return validated school parameters, before authorization binding lookup */
    private Map<String, Object> activityFilters(Map<String, String> filters) {
        if (!ACTIVITY_FILTERS.containsAll(filters.keySet()))
            throw new SecondClassroomFailure(INVALID_INPUT);
        Map<String, Object> fields =
                pagination(
                        parse(filters.getOrDefault("pageNum", "1")),
                        parse(filters.getOrDefault("pageSize", "10")));
        // Captured combination, verified live without activityTime; do not guess date semantics.
        fields.putAll(
                Map.of(
                        "search",
                        "",
                        "sortType",
                        1,
                        "classifyId",
                        0,
                        "status",
                        "4,5,6,7",
                        "level",
                        0,
                        "organizationName",
                        "",
                        "fieldType",
                        "activity_iseErollment",
                        "keyWord",
                        "switch"));
        filters.forEach(
                (key, value) -> {
                    if (value.length() > 512) throw new SecondClassroomFailure(INVALID_INPUT);
                    if (Set.of("sortType", "classifyId", "level").contains(key))
                        fields.put(key, parse(value));
                    else if (key.equals("activityTime")) {
                        try {
                            long timestamp = Long.parseLong(value);
                            if (timestamp < 0) throw new NumberFormatException();
                            fields.put(key, timestamp);
                        } catch (NumberFormatException e) {
                            throw new SecondClassroomFailure(INVALID_INPUT);
                        }
                    } else if (!key.equals("pageNum") && !key.equals("pageSize"))
                        fields.put(key, value);
                });
        return fields;
    }

    /**
     * @param value integer input
     * @return exact integer or safe validation error
     */
    private int parse(String value) {
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException e) {
            throw new SecondClassroomFailure(INVALID_INPUT);
        }
    }

    /**
     * @param id observed activity identifier
     * @return untruncated detail
     */
    public Activity detail(long id) {
        sessions.current();
        if (id < 1) throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        return sessions.execute(
                row, token -> adapter.activity(client.read(DETAIL, Map.of("id", id), token), true));
    }

    public Map<String, Object> activityChoices() {
        var row = sessions.require();
        return sessions.execute(row, token -> {
            var raw = adapter.object(client.read(ACTIVITY_CHOICES, Map.of("moduleId", "1"), token));
            return Map.of("sortArray", adapter.array(raw.get("sortArray"), n -> adapter.select(n, "id name")),
                    "filterArray", adapter.array(raw.get("filterArray"), n -> adapter.select(n, "id name")));
        });
    }

    public Map<String, Object> activitySection(long id, String section) {
        if (id < 1 || !Set.of("notices", "materials").contains(section))
            throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        return sessions.execute(row, token -> {
            if (section.equals("notices")) {
                var raw = client.read(ACTIVITY_NOTICES, Map.of("activityId", id, "pageNum", 1, "pageSize", 100), token);
                var page = adapter.page(raw, n -> adapter.select(n, "id title name content"));
                return Map.of("section", section, "total", page.total(), "items", page.list());
            }
            var raw = client.read(ACTIVITY_MATERIALS, Map.of("activityId", id, "collectStage", 1, "isTeam", 0), token);
            var items = adapter.array(raw.isArray() ? raw : raw.get("list"),
                    n -> adapter.select(n, "filedId filedName filedType isRequired isTeam"));
            return Map.of("section", section, "total", items.size(), "items", items);
        });
    }

    /**
     * @param nature captured comma-separated codes
     * @return organizations retaining duplicate names
     */
    public List<Organization> organizations(String nature) {
        sessions.current();
        if (!nature.matches("(?:1|2|3|4|7|19)(?:,(?:1|2|3|4|7|19))*") || nature.length() > 50)
            throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        return sessions.execute(
                row,
                token ->
                        adapter.array(
                                client.read(ORGANIZATIONS, Map.of("nature", nature), token),
                                adapter::organization));
    }

    /**
     * @param page page index
     * @param size page size
     * @param status only evidenced 0
     * @return own transcript
     */
    public Page<TranscriptCategory> transcript(int page, int size, int status) {
        var fields = pagination(page, size);
        if (status != 0) throw new SecondClassroomFailure(INVALID_INPUT);
        fields.put("scoreStatus", status);
        var row = sessions.require();
        return sessions.execute(
                row,
                token -> {
                    var data = client.read(TRANSCRIPT, fields, token);
                    adapter.object(data);
                    var copy = (tools.jackson.databind.node.ObjectNode) data.deepCopy();
                    if (!copy.has("pageNum")) copy.put("pageNum", page);
                    if (!copy.has("pageSize")) copy.put("pageSize", size);
                    return adapter.page(copy, adapter::transcript);
                });
    }

    /**
     * @param page page index
     * @param size page size
     * @param level confirmed scope
     * @return privacy-minimized live ranks
     */
    public Page<Rank> rankings(int page, int size, int level) {
        var fields = pagination(page, size);
        fields.put("level", RankingScope.from(level).level);
        var row = sessions.require();
        return sessions.execute(
                row,
                token ->
                        adapter.page(
                                client.read(RANK, fields, token),
                                n -> adapter.rank(n, row.studentCode())));
    }

    /**
     * @param level confirmed scope
     * @return single own rank, never parsed as a page
     */
    public Rank self(int level) {
        var fields = Map.of("level", RankingScope.from(level).level);
        var row = sessions.require();
        return sessions.execute(
                row,
                token -> {
                    var data = client.read(SELF_RANK, fields, token);
                    if (!row.studentCode().equals(adapter.required(data, "code")))
                        throw new SecondClassroomFailure(ACCOUNT_MISMATCH);
                    return adapter.rank(data, row.studentCode());
                });
    }

    /**
     * @return current school's configuration; no shared private-data cache
     */
    public SchoolConfig config() {
        var row = sessions.require();
        var cached = configs.get(row.userId());
        long now = System.nanoTime();
        if (cached != null
                && cached.generation().equals(row.generation())
                && cached.expires() > now) return cached.value();
        SchoolConfig result =
                sessions.execute(
                        row,
                        token ->
                                adapter.config(
                                        client.read(CONFIG, Map.of(), token),
                                        client.read(
                                                UNIT,
                                                Map.of(
                                                        "fieldType",
                                                        "school",
                                                        "keyWord",
                                                        "score_unit"),
                                                token)));
        if (configs.size() >= 1000) configs.clear();
        configs.put(
                row.userId(),
                new Cached(
                        row.generation(),
                        now + java.util.concurrent.TimeUnit.MINUTES.toNanos(5),
                        result));
        return result;
    }
}
