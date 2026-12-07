package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.model.*;

import tools.jackson.databind.JsonNode;

import java.util.List;

/** Legacy room/page extension point. Daily occupancy uses its separately reviewed mapping. */
public interface ClassroomResponseDecoder {
    /**
     * @param data decoded school envelope
     * @return minimal building models
     */
    List<AcademicBuilding> buildings(JsonNode data);

    /**
     * @param data decoded school envelope
     * @return rooms with verified building association
     */
    List<AcademicRoom> rooms(JsonNode data);

    /**
     * @param data decoded school envelope
     * @return normalized page with verified pagination semantics
     */
    OccupancyPage occupancy(JsonNode data);
}
