package dev.austai.backend;

import static dev.austai.backend.secondclassroom.dto.SecondClassroomModels.*;
import static dev.austai.backend.secondclassroom.service.SecondClassroomEligibility.evaluate;
import static org.junit.jupiter.api.Assertions.*;

import dev.austai.backend.secondclassroom.adapter.SecondClassroomAdapter;
import dev.austai.backend.secondclassroom.service.SecondClassroomStatus;
import java.math.BigDecimal;
import java.util.Map;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class SecondClassroomWorkflowTest {
    private static final Instant NOW = Instant.ofEpochMilli(2000);
    private final SecondClassroomAdapter adapter = new SecondClassroomAdapter();

    /**
     * @param fields extra activity evidence
     * @param platform numeric platform flag
     * @return minimal list activity with a known open window by default
     */
    private Activity activity(String fields, int platform) {
        return adapter.activity(AcademicFixtures.JSON.readTree(
                "{\"id\":42,\"name\":\"Synthetic\",\"activityStatus\":5,"
                + "\"enrollStartTime\":1000,\"enrollEndTime\":3000,\"isfull\":2,\"isAbleEnroll\":"
                + platform + fields + "}"));
    }

    /** Qualifying, closed and unknown candidates have distinct outcomes. */
    @Test
    void distinguishesQualificationWindowAndParticipation() {
        assertTrue(evaluate(activity("", 1), null, null, false, NOW).canEnroll());
        var closed = evaluate(activity("", 1), null, null, false, Instant.ofEpochMilli(3000));
        assertEquals(Qualification.ELIGIBLE, closed.qualification());
        assertEquals(EnrollmentWindow.CLOSED, closed.enrollmentWindow());
        assertTrue(closed.excluded());
        var unknown = evaluate(activity("", 999), null, null, false, NOW);
        assertEquals(Qualification.UNKNOWN, unknown.qualification());
        assertFalse(unknown.canEnroll());
        assertFalse(unknown.excluded());
        assertTrue(evaluate(activity("", 1), null, null, true, NOW).reasons().contains("ALREADY_ENROLLED"));
        assertTrue(evaluate(activity(",\"enrollCount\":2,\"peopleLimit\":2", 1), null, null, false, NOW).reasons().contains("FULL"));
        assertTrue(evaluate(activity("", 0), null, null, false, NOW).excluded());
    }

    /**
     * @param field activity restriction list
     * @param value exact disallowed college, major or enrollment year
     * @param reason expected exclusion explanation
     */
    @ParameterizedTest
    @CsvSource({"collegeList,其他学院,COLLEGE", "majorList,其他专业,MAJOR", "gradeList,2023级,GRADE"})
    void excludesKnownRestrictionMismatch(String field, String value, String reason) {
        var profile = new Profile("synthetic", "Synthetic", "本学院", "本专业", "本班", 2025);
        var list = activity("", 1);
        var detail = activity(",\"enrollMaterial\":0,\"" + field + "\":[{\"name\":\"" + value + "\"}]", 1);
        var decision = evaluate(list, detail, profile, false, NOW);
        assertEquals(Qualification.INELIGIBLE, decision.qualification());
        assertEquals(EnrollmentWindow.OPEN, decision.enrollmentWindow());
        assertTrue(decision.reasons().contains(reason));
    }

    @Test
    void membershipAndApplicationStatesDoNotConflateSchoolCodes() {
        for (var code : Map.of(5, "ENROLLING", 6, "UPCOMING", 7, "ONGOING", 8, "ENDED", 99, "UNKNOWN").entrySet())
            assertEquals(code.getValue(), SecondClassroomStatus.lifecycle(AcademicFixtures.JSON.readTree(code.getKey().toString())));
        for (var code : Map.of(1, "PENDING", 2, "APPROVED", 3, "REJECTED").entrySet()) {
            var field = AcademicFixtures.JSON.readTree(code.getKey().toString());
            assertEquals(code.getValue(), SecondClassroomStatus.participation(Map.of("applyStatus", field), true)
                    .get("applyState").asText());
            assertEquals("NOT_ENROLLED", SecondClassroomStatus.participation(Map.of("applyStatus", field), false)
                    .get("applyState").asText());
        }
        for (var test : Map.of("1", "PENDING", "2", "CANCELLED", "3", "REJECTED", "null", "NONE", "\"\"", "NONE").entrySet()) {
            var field = AcademicFixtures.JSON.readTree(test.getKey());
            assertEquals(test.getValue(), SecondClassroomStatus.participation(Map.of("cancelStatus", field), true)
                    .get("cancelState").asText());
        }
    }

    @Test
    void verifiesConductOrganizationAndActivityStartWithFreshEvidence() {
        var profile = new Profile("synthetic", "Synthetic", "本学院", "本专业", "本班", 2025, "本组织", BigDecimal.valueOf(5));
        var list = activity("", 1);
        assertTrue(evaluate(list, activity(",\"enrollMaterial\":0,\"honestLimit\":null", 1), profile, false, NOW).canEnroll());
        assertTrue(evaluate(list, activity(",\"enrollMaterial\":0,\"honestLimit\":6", 1), profile, false, NOW)
                .reasons().contains("CONDUCT_CREDIT_MISMATCH"));
        assertTrue(evaluate(list, activity(",\"enrollMaterial\":0,\"organizationList\":[{\"name\":\"其他组织\"}]", 1),
                profile, false, NOW).reasons().contains("ORGANIZATION"));
        assertTrue(evaluate(list, activity(",\"enrollMaterial\":0,\"startTime\":2000", 1), profile, false, NOW)
                .reasons().contains("STARTED_OR_ENDED"));
    }
}
