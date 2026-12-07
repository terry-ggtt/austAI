package dev.austai.backend.academic.model;

import java.time.LocalDate;
import java.util.List;

/** One school-reported date; null maxUnit means the school returned an empty outer array. */
public record DailyRoomOccupancy(LocalDate date, Integer maxUnit, List<Room> rooms) {
    public enum EncodingStatus {
        VALID,
        MISSING,
        INVALID_LENGTH,
        INVALID_CHARACTERS
    }

    /** School codes remain distinct from IDs; building ID comes only from the request. */
    public record Room(
            String id,
            String code,
            String name,
            String buildingCode,
            String buildingName,
            String campusCode,
            String campusName,
            String floor,
            Integer capacity,
            String type,
            String occupyUnits,
            EncodingStatus encodingStatus) {}
}
