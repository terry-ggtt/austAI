package dev.austai.backend.academic.model;

import java.time.LocalDateTime;

/** Internal half-open campus-local time interval; excludes occupant/student details. */
public record RoomOccupancy(String roomId, LocalDateTime start, LocalDateTime end) {}
