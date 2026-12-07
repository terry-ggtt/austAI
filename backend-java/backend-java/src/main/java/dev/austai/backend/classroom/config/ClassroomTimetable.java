package dev.austai.backend.classroom.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.PropertySource;
import org.springframework.stereotype.Component;

import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/** Server-owned school slot times and separately confirmed bitmap semantics. */
@Component
@PropertySource("classpath:classroom-times.properties")
public class ClassroomTimetable {
    public static final int UNIT_COUNT = 12;

    public record UnitTime(int unit, LocalTime start, LocalTime end) {}

    private final List<UnitTime> units;
    private final char freeCharacter;
    private final boolean semanticsVerified;
    private final boolean timesVerified;
    private final ZoneId timezone;

    /**
     * @param times ordered comma-separated HH:mm-HH:mm ranges
     * @param freeCharacter confirmed free bitmap character
     * @param semanticsVerified whether the character meaning is confirmed
     * @param timesVerified whether the slot times are confirmed
     * @param timezone school timezone
     * @throws IllegalArgumentException on invalid/overlapping configuration; fails startup
     */
    public ClassroomTimetable(
            @Value("${aust.classroom.unit-times}") String times,
            @Value("${aust.classroom.free-character}") String freeCharacter,
            @Value("${aust.classroom.semantics-verified}") boolean semanticsVerified,
            @Value("${aust.classroom.times-verified}") boolean timesVerified,
            @Value("${aust.classroom.timezone}") String timezone) {
        if (!"0".equals(freeCharacter) && !"1".equals(freeCharacter)) {
            throw new IllegalArgumentException("Free character must be binary");
        }
        var parsed = new ArrayList<UnitTime>();
        for (String range : times.split(",", -1)) {
            String[] pair = range.trim().split("-", -1);
            if (pair.length != 2) {
                throw new IllegalArgumentException("Invalid unit time range");
            }
            LocalTime start = LocalTime.parse(pair[0]);
            LocalTime end = LocalTime.parse(pair[1]);
            if (!start.isBefore(end)
                    || start.getSecond() != 0
                    || end.getSecond() != 0
                    || start.getNano() != 0
                    || end.getNano() != 0
                    || (!parsed.isEmpty() && start.isBefore(parsed.getLast().end()))) {
                throw new IllegalArgumentException("Invalid or overlapping unit times");
            }
            parsed.add(new UnitTime(parsed.size() + 1, start, end));
        }
        if (parsed.size() != UNIT_COUNT) {
            throw new IllegalArgumentException("Expected twelve unit times");
        }
        this.units = List.copyOf(parsed);
        this.freeCharacter = freeCharacter.charAt(0);
        this.semanticsVerified = semanticsVerified;
        this.timesVerified = timesVerified;
        this.timezone = ZoneId.of(timezone);
    }

    /**
     * @return immutable ordered school slots
     */
    public List<UnitTime> units() {
        return units;
    }

    /**
     * @return server-confirmed free character
     */
    public char freeCharacter() {
        return freeCharacter;
    }

    /**
     * @return whether binary status may be interpreted
     */
    public boolean semanticsVerified() {
        return semanticsVerified;
    }

    /**
     * @return whether actual times may be exposed
     */
    public boolean timesVerified() {
        return timesVerified;
    }

    /**
     * @return timezone for displayed school times
     */
    public ZoneId timezone() {
        return timezone;
    }
}
