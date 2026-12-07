package dev.austai.backend.academic.dto;

import tools.jackson.databind.JsonNode;
import java.util.List;

public record AcademicSemesterLessons(
        String semesterId, List<JsonNode> arrangeLessons, List<JsonNode> unarrangeLessons) {}
