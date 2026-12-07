package dev.austai.backend;

import dev.austai.backend.classroom.config.ClassroomTimetable;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.Properties;

/** The one-room example is user supplied; the 63-room batch is explicitly synthetic. */
final class ClassroomFixtures {
    private ClassroomFixtures() {}

    /**
     * @return the provided single-room example
     * @throws Exception on missing fixture
     */
    static JsonNode example() throws Exception {
        try (var input =
                ClassroomFixtures.class.getResourceAsStream(
                        "/classroom/occupancy.user-example.json")) {
            return AcademicFixtures.JSON.readTree(input);
        }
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
