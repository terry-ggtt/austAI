package dev.austai.backend.classroom.model;

import java.time.LocalDateTime;

/** Completeness claims must come from reviewed source guarantees, never client query flags. */
public record AvailabilityEvidence(
        boolean inventoryComplete,
        boolean pagesComplete,
        boolean adjustmentsCovered,
        boolean examsCovered,
        boolean reservationsCovered,
        boolean timeRulesVerified,
        LocalDateTime coveredFrom,
        LocalDateTime coveredUntil) {
    /**
     * @param start requested interval start
     * @param end requested interval end
     * @return whether evidence proves complete coverage of the entire requested interval
     */
    public boolean covers(LocalDateTime start, LocalDateTime end) {
        return inventoryComplete
                && pagesComplete
                && adjustmentsCovered
                && examsCovered
                && reservationsCovered
                && timeRulesVerified
                && coveredFrom != null
                && coveredUntil != null
                && !coveredFrom.isAfter(start)
                && !coveredUntil.isBefore(end);
    }
}
