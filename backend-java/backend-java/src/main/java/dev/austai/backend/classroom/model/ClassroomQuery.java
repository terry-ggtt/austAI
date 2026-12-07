package dev.austai.backend.classroom.model;

import java.time.LocalDate;

/** AUST input policy; not school requiredness or date format evidence. */
public record ClassroomQuery(
        LocalDate start,
        LocalDate end,
        String buildingId,
        String roomId,
        String roomName,
        int page,
        int size) {
    /**
     * Validates bounded local query before school access.
     *
     * @param start inclusive first date
     * @param end inclusive last date
     * @param buildingId optional filter
     * @param roomId optional filter
     * @param roomName optional filter
     * @param page normalized one-based page
     * @param size bounded requested size
     */
    public ClassroomQuery {
        if (start == null
                || end == null
                || start.isAfter(end)
                || end.isAfter(start.plusDays(30))
                || page < 1
                || page > 10000
                || size < 1
                || size > 100) {
            throw new IllegalArgumentException("Invalid classroom query");
        }
        for (String value : new String[] {buildingId, roomId, roomName}) {
            if (value != null && (value.isBlank() || value.length() > 100)) {
                throw new IllegalArgumentException("Invalid classroom filter");
            }
        }
    }
}
