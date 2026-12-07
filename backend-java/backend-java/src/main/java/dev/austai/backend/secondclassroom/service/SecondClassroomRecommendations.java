package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.client.SecondClassroomOperation.*;
import static dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;
import static dev.austai.backend.secondclassroom.service.SecondClassroomEligibility.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.client.SecondClassroomReadClient;
import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;
import dev.austai.backend.secondclassroom.model.SecondClassroomSession;
import jakarta.annotation.PreDestroy;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/** Bounded authenticated read; mutable eligibility and private detail are evaluated afresh. */
@Service
public class SecondClassroomRecommendations {
    private static final int PAGES = 2;
    private static final int PAGE_SIZE = 40;
    private static final int BROWSE_ALL_SIZE = 12;
    private static final int DETAILS = 16;
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final Pattern COMPETITION = Pattern.compile("竞赛|比赛|大赛|赛事|挑战赛|锦标赛");
    private final ThreadPoolExecutor pool = new ThreadPoolExecutor(4, 4, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(16), Thread.ofPlatform().daemon().name("second-class-detail-", 0).factory());
    private final SecondClassroomSessionService sessions;
    private final SecondClassroomReadService reads;
    private final SecondClassroomReadClient client;
    private final SecondClassroomAdapter adapter;
    private final SecondClassroomEligibility eligibility;

    public enum BrowseStatus { ALL, ELIGIBLE, JOINED, CLOSED, INELIGIBLE }
    public record Browse(ActivityQuery query, List<String> categories, List<EvaluatedActivity> items,
            int page, boolean hasNext) {}

    public record Filters(String search, Integer category, LocalDate start, LocalDate end,
            LocalDate deadline, boolean competitionOnly, ActivityMode mode, Integer sortType) {
        public Filters(String search, Integer category, LocalDate start, LocalDate end,
                LocalDate deadline, boolean competitionOnly, ActivityMode mode) {
            this(search, category, start, end, deadline, competitionOnly, mode, null);
        }
    }

    /**
     * @param sessions current authorized identity
     * @param reads shared platform activity pagination
     * @param client fixed detail and profile operations
     * @param adapter public projections
     * @param eligibility shared participation and qualification checks
     */
    public SecondClassroomRecommendations(SecondClassroomSessionService sessions, SecondClassroomReadService reads,
            SecondClassroomReadClient client, SecondClassroomAdapter adapter, SecondClassroomEligibility eligibility) {
        this.sessions = sessions;
        this.reads = reads;
        this.client = client;
        this.adapter = adapter;
        this.eligibility = eligibility;
    }

    /** Release bounded workers during application shutdown. */
    @PreDestroy
    void close() {
        pool.shutdownNow();
    }

    /**
     * @param filters validated search mode and optional conditions
     * @return distinct activities counted exactly once for the read scope, including partial failures
     */
    public ActivityQuery query(Filters filters) {
        return query(filters, 1);
    }

    /** Evaluate a bounded range starting at firstPage, preserving filter and eligibility evidence. */
    public ActivityQuery query(Filters filters, int firstPage) {
        if (firstPage < 1 || firstPage > 10000) throw new SecondClassroomFailure(INVALID_INPUT);
        if (filters.search().length() > 512 || filters.category() != null && filters.category() < 1
                || filters.start() != null && filters.end() != null && filters.start().isAfter(filters.end()))
            throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        return sessions.execute(row, token -> query(filters, row, token, firstPage, filters.search().isBlank() ? PAGES : 5, PAGE_SIZE, null, "", new TreeSet<>()));
    }

    /** Evaluates one school page; local evidence filters may return few or zero rows before the final page. */
    public Browse browse(Filters filters, int page, String categoryLabel, String organization, BrowseStatus status) {
        if (page < 1 || page > 10000 || filters.search().length() > 80 || organization.length() > 80
                || filters.sortType() != null && (filters.sortType() < 1 || filters.sortType() > 4)
                || filters.category() != null && filters.category() < 0
                || categoryLabel != null && categoryLabel.length() > 120
                || filters.start() != null && filters.end() != null && filters.start().isAfter(filters.end()))
            throw new SecondClassroomFailure(INVALID_INPUT);
        var row = sessions.require();
        var categories = new TreeSet<String>();
        boolean wideScan = status != BrowseStatus.ALL || (categoryLabel != null && !categoryLabel.isBlank());
        int scanPages = wideScan ? PAGES : 1;
        int scanSize = wideScan ? PAGE_SIZE : BROWSE_ALL_SIZE;
        int firstPage = (page - 1) * scanPages + 1;
        var result = sessions.execute(row, token -> query(filters, row, token, firstPage, scanPages, scanSize,
                categoryLabel, organization, categories));
        var rows = java.util.stream.Stream.concat(result.eligibleActivities().stream(), result.otherActivities().stream())
                .filter(item -> switch (status) {
                    case ALL -> true;
                    case ELIGIBLE -> item.eligibility().canEnroll();
                    case JOINED -> item.eligibility().reasons().contains("ALREADY_ENROLLED");
                    case CLOSED -> item.eligibility().enrollmentWindow() == EnrollmentWindow.CLOSED;
                    case INELIGIBLE -> item.eligibility().qualification() == Qualification.INELIGIBLE;
                }).toList();
        return new Browse(result, List.copyOf(categories), rows, page,
                result.queryStatus() != QueryStatus.FAILED
                        && result.sourceTotal() > (long) page * scanPages * scanSize);
    }

    /**
     * @param f selected filters @param row bound identity @param token request-scoped credential
     * @return evaluated activity pages and separately reported platform scope and omissions
     */
    private ActivityQuery query(Filters f, SecondClassroomSession row, String token,
            int firstPage, int pageCount, int pageSize, String categoryLabel, String organization, Set<String> categories) {
        Set<String> issues = new LinkedHashSet<>();
        Map<String, Activity> source = new LinkedHashMap<>();
        long sourceTotal = 0;
        for (int page = firstPage; page < firstPage + pageCount; page++) {
            Map<String, String> params = new HashMap<>(Map.of("search", f.search(), "pageNum", "" + page,
                    "pageSize", "" + pageSize));
            if (!organization.isBlank()) params.put("organizationName", organization);
            if (f.category() != null) params.put("classifyId", f.category().toString());
            if (f.sortType() != null) params.put("sortType", f.sortType().toString());
            try {
                var result = reads.activityPage(params, token);
                if (result.pageNum() != page || result.total() < result.list().size()
                        || page == 1 && result.total() > 0 && result.list().isEmpty())
                    throw new SecondClassroomFailure(FIELD_INVALID);
                if (page > firstPage && sourceTotal != result.total()) issues.add("LIST_CHANGED");
                sourceTotal = result.total();
                for (var activity : result.list()) {
                    if (source.putIfAbsent(activity.id(), activity) != null) issues.add("LIST_CHANGED");
                }
                if (sourceTotal == source.size() || firstPage > 1 && (long) page * pageSize >= sourceTotal) break;
            } catch (SecondClassroomFailure e) {
                if (e.kind() == UNAUTHORIZED) throw e;
                issues.add("LIST_" + e.kind());
                if (page == firstPage) return new ActivityQuery(0, 0, 0, List.of(), 0, 0, Map.of(),
                        QueryStatus.FAILED, Instant.now(), f.mode(), List.of(), List.copyOf(issues), 0, null);
                break;
            }
        }
        if ((long) (firstPage - 1) * pageSize + source.size() < sourceTotal) issues.add("PAGE_LIMIT");
        source.values().stream().map(SecondClassroomRecommendations::categoryName).filter(name -> !name.isBlank())
                .forEach(categories::add);
        var candidates = source.values().stream().filter(activity -> matches(activity, f))
                .filter(activity -> categoryLabel == null || categoryLabel.equals(categoryName(activity))).toList();
        Set<String> joined = null;
        if (!candidates.isEmpty()) {
            try {
                joined = eligibility.participation(token);
            } catch (SecondClassroomFailure e) {
                if (e.kind() == UNAUTHORIZED) throw e;
                issues.add("PARTICIPATION_UNAVAILABLE");
            }
        }
        var evaluatedAt = Instant.now();
        Map<String, Eligibility> quick = new HashMap<>();
        for (var activity : candidates) {
            quick.put(activity.id(), evaluate(activity, null, null, joined == null ? null : joined.contains(activity.id()), evaluatedAt));
        }
        List<Activity> detailCandidates = new ArrayList<>(candidates.stream().filter(a -> quick.get(a.id()).canEnroll()).toList());
        if (f.mode() != ActivityMode.ELIGIBLE) {
            detailCandidates.addAll(candidates.stream().filter(a -> !quick.get(a.id()).canEnroll()
                    && a.creditStatus() == CreditStatus.UNAVAILABLE).toList());
        }
        if (detailCandidates.size() > DETAILS) issues.add("DETAIL_LIMIT");
        Map<String, Activity> details = loadDetails(detailCandidates.stream().limit(DETAILS).toList(), row, token, issues);
        Profile profile = null;
        if (details.keySet().stream().anyMatch(id -> quick.get(id).canEnroll())) {
            try {
                profile = adapter.profile(client.read(PROFILE, Map.of(), token), row.studentCode());
            } catch (SecondClassroomFailure e) {
                if (e.kind() == UNAUTHORIZED || e.kind() == ACCOUNT_MISMATCH || e.kind() == SCHOOL_MISMATCH) throw e;
                issues.add("PROFILE_UNAVAILABLE");
            }
        }
        evaluatedAt = Instant.now();
        List<EvaluatedActivity> eligible = new ArrayList<>();
        List<EvaluatedActivity> others = new ArrayList<>();
        Map<String, Integer> counts = new LinkedHashMap<>();
        int excluded = 0, unknown = 0;
        for (var activity : candidates) {
            var detail = details.get(activity.id());
            var decision = evaluate(activity, detail, profile, joined == null ? null : joined.contains(activity.id()), evaluatedAt);
            if (decision.canEnroll() && (detail == null || profile == null)) {
                decision = new Eligibility(Qualification.UNKNOWN, decision.enrollmentWindow(), false, false,
                        List.of(detail == null ? "DETAIL_UNVERIFIED" : "PROFILE_UNAVAILABLE"));
            }
            // Keep the small list projection in chat while applying fresher verified presentation fields.
            if (detail != null) {
                var fields = new HashMap<>(activity.fields());
                for (String name : List.of("startTime", "endTime", "enrollStartTime", "enrollEndTime",
                        "address", "campusList", "collegeList", "organizationName")) {
                    var value = detail.fields().get(name);
                    if (value != null && !value.isNull()) fields.put(name, value);
                }
                boolean useDetailCredits = detail.creditStatus() == CreditStatus.AVAILABLE
                        || activity.creditStatus() == CreditStatus.UNAVAILABLE;
                activity = new Activity(activity.id(), activity.name(), activity.introduce(), activity.hours(),
                        activity.credit(), activity.activityStatus(), fields, activity.unmappedFields(),
                        useDetailCredits ? detail.credits() : activity.credits(),
                        useDetailCredits ? detail.creditStatus() : activity.creditStatus());
            }
            var item = new EvaluatedActivity(activity, decision);
            if (decision.canEnroll()) eligible.add(item);
            else {
                if (decision.excluded()) excluded++;
                else unknown++;
                decision.reasons().forEach(reason -> counts.merge(reason, 1, Integer::sum));
                if (f.mode() == ActivityMode.ALL || f.mode() == ActivityMode.EXCLUDED && decision.excluded()) others.add(item);
            }
        }
        if (unknown > 0) issues.add("ELIGIBILITY_UNVERIFIED");
        return new ActivityQuery(sourceTotal, candidates.size(), eligible.size(), eligible, excluded, unknown,
                counts, issues.isEmpty() ? QueryStatus.SUCCESS : QueryStatus.PARTIAL, evaluatedAt,
                f.mode(), others, List.copyOf(issues), source.size(),
                issues.contains("PAGE_LIMIT") && issues.stream().noneMatch(issue -> issue.startsWith("LIST_")) ? firstPage + pageCount : null);
    }

    /**
     * @param candidates at most the configured detail budget @param row owning binding
     * @param token request-scoped credential @param issues partial result codes
     * @return completed details only; deadline or saturation leaves candidates unconfirmed
     */
    private Map<String, Activity> loadDetails(List<Activity> candidates, SecondClassroomSession row,
            String token, Set<String> issues) {
        Map<String, Future<Activity>> futures = new LinkedHashMap<>();
        Map<String, Activity> result = new HashMap<>();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
        try {
            for (var activity : candidates) {
                try {
                    futures.put(activity.id(), pool.submit(() -> {
                        var detail = adapter.activity(client.read(DETAIL, Map.of("id", Long.parseLong(activity.id())), token), true);
                        if (!activity.id().equals(detail.id())) throw new SecondClassroomFailure(FIELD_INVALID);
                        return detail;
                    }));
                } catch (RejectedExecutionException e) {
                    issues.add("DETAIL_BUSY");
                }
            }
            for (var entry : futures.entrySet()) {
                try {
                    result.put(entry.getKey(), entry.getValue().get(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS));
                } catch (ExecutionException e) {
                    if (e.getCause() instanceof SecondClassroomFailure failure && failure.kind() == UNAUTHORIZED) {
                        sessions.invalidate(row);
                        throw failure;
                    }
                    issues.add("DETAIL_UNAVAILABLE");
                } catch (TimeoutException e) {
                    issues.add("DETAIL_UNAVAILABLE");
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            issues.add("DETAIL_UNAVAILABLE");
        } finally {
            futures.values().forEach(future -> future.cancel(true));
            pool.purge();
        }
        return result;
    }

    /** Returns the platform activity category label used as a local page filter. */
    private static String categoryName(Activity activity) {
        var name = activity.fields().get("classifyName");
        return name != null && name.isTextual() ? name.asText().strip() : "";
    }

    /** @param activity source item @param f query filters @return whether source evidence matches */
    private boolean matches(Activity activity, Filters f) {
        var fields = activity.fields();
        if (!f.search().isBlank() && !activity.name().toLowerCase(java.util.Locale.ROOT)
                .contains(f.search().strip().toLowerCase(java.util.Locale.ROOT))) return false;
        if (f.competitionOnly() && !COMPETITION.matcher(activity.name() + " "
                + fields.get("classifyName") + " " + fields.get("classifySecondName")).find()) return false;
        var start = stamp(fields.get("startTime"));
        var deadline = stamp(fields.get("enrollEndTime"));
        var day = start == null ? null : start.atZone(ZONE).toLocalDate();
        return (f.start() == null || day != null && !day.isBefore(f.start()))
                && (f.end() == null || day != null && !day.isAfter(f.end()))
                && (f.deadline() == null || deadline != null && !deadline.atZone(ZONE).toLocalDate().isAfter(f.deadline()));
    }
}
