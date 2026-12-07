package dev.austai.backend.classroom.dto;

import dev.austai.backend.academic.model.DailyRoomOccupancy;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

/** Mobile response scoped to one queried building/day, never a physical-access guarantee. */
public record RoomOccupancyResponse(
        LocalDate date,
        String buildingId,
        String buildingName,
        Integer maxUnit,
        Integer startUnit,
        Integer endUnit,
        Instant queriedAt,
        String timezone,
        String source,
        String coverage,
        String notice,
        String dataStatus,
        boolean semanticsVerified,
        boolean timeMappingVerified,
        int observedRoomCount,
        int excludedUnknownMetadata,
        List<RoomState> rooms,
        List<RoomState> unknownRooms) {
    public enum Status {
        AVAILABLE,
        OCCUPIED,
        MIXED,
        UNKNOWN
    }

    public record UnitState(int unit, LocalTime start, LocalTime end, Status status) {}

    /** Free units include their actual time; unknown bitmap data never yields free units. */
    public record RoomState(
            DailyRoomOccupancy.Room room,
            Status status,
            List<UnitState> freeUnits,
            List<UnitState> units) {}
}
