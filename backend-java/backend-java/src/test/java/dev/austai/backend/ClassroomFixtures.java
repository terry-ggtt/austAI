package dev.austai.backend;

import dev.austai.backend.classroom.config.ClassroomTimetable;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.Properties;

/** Synthetic school-shaped occupancy fixtures used to exercise the protocol and timetable rules. */
final class ClassroomFixtures {
    private ClassroomFixtures() {}

    /**
     * @return a synthetic one-room day with free units 5, 6 and 9
     * @throws Exception on missing fixture
     */
    static JsonNode example() throws Exception {
        return AcademicFixtures.JSON.readTree("""
                [{
                  "date": "2026-11-17", "max_unit": 12,
                  "rooms": [{
                    "room_id": "521", "room_code": "046101", "room_name": "合成示例教室",
                    "building_code": "21", "building_name": "明理南楼", "campus_code": "4",
                    "floor": "1", "room_capacity": 89, "room_type": "多媒体教室",
                    "occupy_units": "111100110111"
                  }]
                }]
                """);
    }

    /**
     * @return 63 generated mock rooms across 5 floors, never real full capture evidence
     * @throws Exception fixture failure
     */
    static JsonNode syntheticBatch() throws Exception {
        JsonNode data = example();
        ObjectNode template = (ObjectNode) data.get(0).get("rooms").get(0);
        var rooms = ((ObjectNode) data.get(0)).putArray("rooms");
        for (int index = 0; index < 63; index++) {
            var room = template.deepCopy();
            room.put("room_id", "synthetic-id-" + index);
            room.put("room_code", "synthetic-code-" + index);
            room.put("room_name", "Synthetic room " + index);
            room.put("floor", Integer.toString(index % 5 + 1));
            room.put("room_capacity", 20 + index);
            rooms.add(room);
        }
        return data;
    }

    /**
     * @return actual shared timetable defaults
     * @throws Exception configuration read failure
     */
    static ClassroomTimetable timetable() throws Exception {
        return timetable(true, true, "0");
    }

    /**
     * @param semantics confirmed bitmap meaning
     * @param times confirmed times
     * @param free free character
     * @return configured timetable
     * @throws Exception resource failure
     */
    static ClassroomTimetable timetable(boolean semantics, boolean times, String free)
            throws Exception {
        var properties = new Properties();
        try (var input =
                ClassroomFixtures.class.getResourceAsStream("/classroom-times.properties")) {
            properties.load(input);
        }
        return new ClassroomTimetable(
                properties.getProperty("aust.classroom.unit-times"),
                free,
                semantics,
                times,
                properties.getProperty("aust.classroom.timezone"));
    }
}
