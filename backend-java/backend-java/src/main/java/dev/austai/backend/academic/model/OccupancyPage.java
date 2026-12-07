package dev.austai.backend.academic.model;

import java.util.List;

/** Normalized ONE-based pagination contract, not upstream field names or page numbering. */
public record OccupancyPage(
        int page, int size, long total, boolean hasNext, List<RoomOccupancy> items) {
    /**
     * @param page normalized page
     * @param size limit
     * @param total proven total
     * @param hasNext proven continuation
     * @param items immutable normalized records
     */
    public OccupancyPage {
        items = List.copyOf(items);
    }
}
