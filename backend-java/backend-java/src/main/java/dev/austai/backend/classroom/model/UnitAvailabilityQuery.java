package dev.austai.backend.classroom.model;

import dev.austai.backend.classroom.config.ClassroomTimetable;

import java.time.LocalDate;

/** One building/day; absent start/end requests all-day states, start alone requests one unit. */
public record UnitAvailabilityQuery(
        String buildingId,
        LocalDate date,
        Integer startUnit,
        Integer endUnit,
        String floor,
        Integer minCapacity,
        String roomType) {
    /**
     * @param buildingId school building ID, not a code
     * @param date explicit school-local date
     * @param startUnit optional inclusive one-based start
     * @param endUnit optional inclusive end; defaults to start
     * @param floor optional exact floor string
     * @param minCapacity optional inclusive minimum capacity
     * @param roomType optional exact school type label
     * @throws IllegalArgumentException before network access for invalid inputs
     */
    public UnitAvailabilityQuery {
        if (buildingId == null
                || buildingId.isBlank()
                || buildingId.length() > 100
                || date == null
                || (floor != null && (floor.isBlank() || floor.length() > 32))
                || (roomType != null && (roomType.isBlank() || roomType.length() > 100))
                || (minCapacity != null && minCapacity < 0)) {
            throw new IllegalArgumentException("Invalid classroom query");
        }
        if (startUnit != null && endUnit == null) {
            endUnit = startUnit;
        }
        if ((startUnit == null) != (endUnit == null)
                || (startUnit != null
                        && (startUnit < 1
                                || endUnit > ClassroomTimetable.UNIT_COUNT
                                || startUnit > endUnit))) {
            throw new IllegalArgumentException("Invalid unit range");
        }
    }
}
