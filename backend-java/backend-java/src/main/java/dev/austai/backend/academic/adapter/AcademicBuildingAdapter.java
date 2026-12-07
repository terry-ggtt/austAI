package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.client.AcademicHttpClient;
import dev.austai.backend.academic.dto.AcademicReadModels.*;

import org.springframework.stereotype.Component;

import tools.jackson.databind.JsonNode;

import java.util.*;

@Component
public class AcademicBuildingAdapter {
    /**
     * @param data observed campus array
     * @return campuses with distinct codes/IDs and explicit missing-list state
     */
    public List<Campus> adapt(JsonNode data) {
        AcademicValueReader.array(data);
        var campuses = new ArrayList<Campus>();
        var campusIds = new HashSet<String>();
        for (var raw : data) {
            AcademicValueReader.object(raw);
            String id = AcademicHttpClient.required(raw, "id");
            if (!campusIds.add(id)) {
                throw new dev.austai.backend.academic.exception.AcademicFailure(
                        "SCHOOL_READ_RESPONSE_INVALID");
            }
            var rows = raw.get("buildings");
            boolean available = rows != null && !rows.isNull();
            var buildings = new ArrayList<Building>();
            var buildingIds = new HashSet<String>();
            if (available) {
                for (var item : AcademicValueReader.array(rows)) {
                    String buildingId = AcademicHttpClient.required(item, "id");
                    if (!buildingIds.add(buildingId)) {
                        throw new dev.austai.backend.academic.exception.AcademicFailure(
                                "SCHOOL_READ_RESPONSE_INVALID");
                    }
                    buildings.add(
                            new Building(
                                    buildingId,
                                    AcademicHttpClient.required(item, "code"),
                                    AcademicHttpClient.required(item, "name"),
                                    id));
                }
            }
            campuses.add(
                    new Campus(
                            id,
                            AcademicHttpClient.required(raw, "code"),
                            AcademicHttpClient.required(raw, "name"),
                            available,
                            List.copyOf(buildings)));
        }
        return List.copyOf(campuses);
    }
}
