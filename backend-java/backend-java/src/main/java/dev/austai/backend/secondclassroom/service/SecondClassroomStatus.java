package dev.austai.backend.secondclassroom.service;

import java.util.LinkedHashMap;
import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.BooleanNode;
import tools.jackson.databind.node.StringNode;

/** Interprets each school status in its own namespace after membership has been verified. */
public final class SecondClassroomStatus {
    private SecondClassroomStatus() {}

    public static String lifecycle(JsonNode code) {
        return switch (scalar(code)) {
            case "4" -> "NOT_OPEN";
            case "5" -> "ENROLLING";
            case "6" -> "UPCOMING";
            case "7" -> "ONGOING";
            case "8" -> "ENDED";
            default -> "UNKNOWN";
        };
    }

    public static Map<String, JsonNode> participation(Map<String, JsonNode> record, boolean present) {
        var fields = new LinkedHashMap<>(record);
        String application = !present ? "NOT_ENROLLED" : switch (scalar(fields.get("applyStatus"))) {
            case "1" -> "PENDING";
            case "2" -> "APPROVED";
            case "3" -> "REJECTED";
            default -> "UNKNOWN";
        };
        String cancellation = switch (scalar(fields.get("cancelStatus"))) {
            case "" -> "NONE";
            case "1" -> "PENDING";
            case "2" -> "CANCELLED";
            case "3" -> "REJECTED";
            default -> "UNKNOWN";
        };
        String phase = switch (scalar(fields.get("status"))) {
            case "1" -> "PENDING";
            case "3" -> "REJECTED";
            case "4" -> "NOT_OPEN";
            case "5" -> "ENROLLING";
            case "6" -> "UPCOMING";
            case "7" -> "ONGOING";
            case "8" -> "CLOSURE_PENDING";
            case "9" -> "CLOSURE_REVIEW";
            case "10" -> "CLOSURE_REJECTED";
            case "11" -> "CLOSED_WITHOUT_HOURS";
            case "12" -> "CLOSED";
            default -> "UNKNOWN";
        };
        fields.put("membership", StringNode.valueOf(present ? "PRESENT" : "ABSENT"));
        fields.put("applyState", StringNode.valueOf(application));
        fields.put("cancelState", StringNode.valueOf(cancellation));
        fields.put("participationPhase", StringNode.valueOf(phase));
        fields.put("applyLabel", StringNode.valueOf(switch (application) {
            case "NOT_ENROLLED" -> "未报名";
            case "PENDING" -> "报名待审核";
            case "APPROVED" -> "报名已通过";
            case "REJECTED" -> "报名被驳回";
            default -> "报名状态待核实";
        }));
        fields.put("cancelLabel", StringNode.valueOf(switch (cancellation) {
            case "PENDING" -> "取消报名待审核";
            case "CANCELLED" -> "已取消报名";
            case "REJECTED" -> "取消报名被驳回";
            case "NONE" -> "";
            default -> "取消状态待核实";
        }));
        fields.put("canRequestCancellation", BooleanNode.valueOf(present && "NONE".equals(cancellation)
                && ("PENDING".equals(application) || "APPROVED".equals(application))));
        return Map.copyOf(fields);
    }

    private static String scalar(JsonNode code) {
        if (code == null || code.isNull()) return "";
        return code.isIntegralNumber() || code.isTextual() ? code.asText().strip() : "?";
    }
}
