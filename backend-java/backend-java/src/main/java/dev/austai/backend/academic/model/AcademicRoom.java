package dev.austai.backend.academic.model;

/** Internal room identity and building relation; source mapping requires evidence. */
public record AcademicRoom(String id, String name, String buildingId) {}
