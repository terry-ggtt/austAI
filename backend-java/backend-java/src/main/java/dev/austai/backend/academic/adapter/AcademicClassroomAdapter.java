package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.model.*;
import dev.austai.backend.classroom.config.ClassroomTimetable;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.time.LocalDate;
import java.util.*;

@Component
public class AcademicClassroomAdapter {
    private final ClassroomResponseDecoder decoder;

    /** Daily occupancy is mapped directly; legacy room/page schemas remain unverified. */
    public AcademicClassroomAdapter() {
        this.decoder = null;
    }

    /**
     * @param decoder explicit reviewed mapping, or synthetic test-only decoder
     */
    public AcademicClassroomAdapter(ClassroomResponseDecoder decoder) {
        this.decoder = Objects.requireNonNull(decoder);
    }

    /**
     * @throws AcademicFailure until an evidence-reviewed decoder is installed
     */
    public void requireContract() {
        if (decoder == null) {
            throw new AcademicFailure("CLASSROOM_CONTRACT_UNVERIFIED");
        }
    }

    /**
     * @param data decoded upstream JSON
     * @return validated minimal buildings
     */
    public List<AcademicBuilding> buildings(JsonNode data) {
        requireContract();
        var rows = decode(() -> decoder.buildings(data));
        if (rows == null || rows.size() > 10000) {
            invalid();
        }
        var ids = new HashSet<String>();
        for (var row : rows) {
            if (row == null || !text(row.id()) || !text(row.name()) || !ids.add(row.id())) {
                invalid();
            }
        }
        return List.copyOf(rows);
    }

    /**
     * @param data decoded upstream JSON
     * @return validated room inventory, not a completeness claim
     */
    public List<AcademicRoom> rooms(JsonNode data) {
        requireContract();
        var rows = decode(() -> decoder.rooms(data));
        if (rows == null || rows.size() > 10000) {
            invalid();
        }
        var ids = new HashSet<String>();
        for (var row : rows) {
            if (row == null
                    || !text(row.id())
                    || !text(row.name())
                    || !text(row.buildingId())
                    || !ids.add(row.id())) {
                invalid();
            }
        }
        return List.copyOf(rows);
    }

    /**
     * @param data decoded upstream JSON
     * @param requestedPage normalized requested page
     * @param requestedSize requested limit
     * @return consistent, bounded normalized page
     */
    public OccupancyPage occupancy(JsonNode data, int requestedPage, int requestedSize) {
        requireContract();
        var result = decode(() -> decoder.occupancy(data));
        if (result == null
                || result.page() != requestedPage
                || result.size() != requestedSize
                || result.total() < 0
                || result.items().size() > requestedSize) {
            invalid();
        }
        long offset = (long) (requestedPage - 1) * requestedSize;
        long consumed = offset + result.items().size();
        if (consumed > result.total()
                || result.hasNext() != (consumed < result.total())
                || (result.hasNext() && result.items().size() != requestedSize)) {
            invalid();
        }
        for (var item : result.items()) {
            if (item == null
                    || !text(item.roomId())
                    || item.start() == null
                    || item.end() == null
                    || !item.start().isBefore(item.end())) {
                invalid();
            }
        }
        return result;
    }

    /**
     * Maps the user-provided daily response contract independently of unverified legacy pages.
     *
     * @param data decoded business_data array from the shared HTTP client
     * @param requestedDate single date sent to the school
     * @return complete returned batch; bad bitmaps retain UNKNOWN-capable markers
     * @throws AcademicFailure on invalid envelope, date, unit count or room identity
     */
    public DailyRoomOccupancy dailyOccupancy(JsonNode data, LocalDate requestedDate) {
        return decode(() -> parseDaily(data, requestedDate));
    }

    /**
     * @param data decoded one-day array
     * @param date required request date
     * @return normalized source fields, retaining room/code distinctions
     */
    private DailyRoomOccupancy parseDaily(JsonNode data, LocalDate date) {
        if (date == null || data == null || !data.isArray() || data.size() > 1) {
            invalid();
        }
        if (data.isEmpty()) {
            return new DailyRoomOccupancy(date, null, List.of());
        }
        JsonNode day = data.get(0);
        if (!day.isObject() || !date.toString().equals(requiredText(day, "date"))) {
            invalid();
        }
        JsonNode count = day.path("max_unit");
        if (!count.isIntegralNumber()
                || !count.canConvertToInt()
                || count.intValue() != ClassroomTimetable.UNIT_COUNT) {
            invalid();
        }
        JsonNode rooms = day.path("rooms");
        if (!rooms.isArray() || rooms.size() > 10000) {
            invalid();
        }
        var result = new ArrayList<DailyRoomOccupancy.Room>();
        var ids = new HashSet<String>();
        var buildingCodes = new HashSet<String>();
        for (JsonNode room : rooms) {
            if (!room.isObject()) {
                invalid();
            }
            String id = requiredText(room, "room_id");
            if (!ids.add(id)) {
                invalid();
            }
            String code = optionalText(room, "building_code");
            if (code != null) {
                buildingCodes.add(code);
            }
            JsonNode capacity = room.path("room_capacity");
            Integer seats = null;
            if (!capacity.isMissingNode() && !capacity.isNull()) {
                if (!capacity.isIntegralNumber()
                        || !capacity.canConvertToInt()
                        || capacity.intValue() < 0) {
                    invalid();
                }
                seats = capacity.intValue();
            }
            JsonNode bitmap = room.path("occupy_units");
            String units = bitmap.isString() ? bitmap.asString() : null;
            DailyRoomOccupancy.EncodingStatus encoding = DailyRoomOccupancy.EncodingStatus.VALID;
            if (bitmap.isMissingNode() || bitmap.isNull()) {
                encoding = DailyRoomOccupancy.EncodingStatus.MISSING;
            } else if (!bitmap.isString()) {
                encoding = DailyRoomOccupancy.EncodingStatus.INVALID_CHARACTERS;
            } else if (units.length() != count.intValue()) {
                encoding = DailyRoomOccupancy.EncodingStatus.INVALID_LENGTH;
            } else if (!units.matches("[01]+")) {
                encoding = DailyRoomOccupancy.EncodingStatus.INVALID_CHARACTERS;
            }
            result.add(
                    new DailyRoomOccupancy.Room(
                            id,
                            optionalText(room, "room_code"),
                            requiredText(room, "room_name"),
                            code,
                            optionalText(room, "building_name"),
                            optionalText(room, "campus_code"),
                            optionalText(room, "campus_name"),
                            optionalText(room, "floor"),
                            seats,
                            optionalText(room, "room_type"),
                            units,
                            encoding));
        }
        if (buildingCodes.size() > 1) {
            invalid();
        }
        return new DailyRoomOccupancy(date, count.intValue(), List.copyOf(result));
    }

    /**
     * @param node source object
     * @param key source field
     * @return optional bounded string
     */
    private String optionalText(JsonNode node, String key) {
        JsonNode value = node.path(key);
        if (value.isMissingNode() || value.isNull()) {
            return null;
        }
        if (!value.isString() || !text(value.asString())) {
            invalid();
        }
        return value.asString();
    }

    /**
     * @param node source object
     * @param key required source field
     * @return nonblank string
     */
    private String requiredText(JsonNode node, String key) {
        String value = optionalText(node, key);
        if (value == null) {
            invalid();
        }
        return value;
    }

    /**
     * @param action reviewed mapping invocation
     * @param <T> normalized result type
     * @return normalized data
     * @throws AcademicFailure on malformed input without upstream details
     */
    private <T> T decode(java.util.function.Supplier<T> action) {
        try {
            return action.get();
        } catch (AcademicFailure e) {
            throw e;
        } catch (RuntimeException e) {
            throw new AcademicFailure("CLASSROOM_RESPONSE_INVALID");
        }
    }

    /**
     * @param value normalized text
     * @return whether safe nonblank bounded text
     */
    private boolean text(String value) {
        return value != null && !value.isBlank() && value.length() <= 255;
    }

    /** Rejects malformed source data without echoing payloads. */
    private void invalid() {
        throw new AcademicFailure("CLASSROOM_RESPONSE_INVALID");
    }
}
