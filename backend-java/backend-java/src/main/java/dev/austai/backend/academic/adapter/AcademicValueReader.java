package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.dto.AcademicReadModels.*;
import dev.austai.backend.academic.exception.AcademicFailure;

import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;

/** Shared lossless scalar handling for the two observed personal-data contracts. */
final class AcademicValueReader {
    private AcademicValueReader() {}

    /**
     * @param node expected object
     * @return same validated object
     */
    static JsonNode object(JsonNode node) {
        if (node == null || !node.isObject()) {
            throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        }
        return node;
    }

    /**
     * @param node expected array
     * @return same validated array
     */
    static JsonNode array(JsonNode node) {
        if (node == null || !node.isArray() || node.size() > 10000) {
            throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        }
        return node;
    }

    /**
     * @param node scalar
     * @return textual source value, or null if absent
     */
    static String text(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isValueNode()) {
            throw new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
        }
        return node.isString() ? node.asString() : node.toString();
    }

    /**
     * @param node numeric or textual field
     * @return exact BigDecimal or explicitly marked unparsed source
     */
    static DecimalValue decimal(JsonNode node) {
        String raw = text(node);
        if (raw == null) {
            return new DecimalValue(null, null, "MISSING");
        }
        try {
            if (raw.length() > 128) {
                throw new NumberFormatException();
            }
            var value = new BigDecimal(raw);
            if (Math.abs((long) value.scale()) > 100 || value.precision() > 40) {
                throw new NumberFormatException();
            }
            return new DecimalValue(raw, value, "PARSED");
        } catch (NumberFormatException e) {
            return new DecimalValue(raw, null, "UNPARSEABLE");
        }
    }

    /**
     * @param node boolean or string boolean
     * @return lossless boolean state, never false on unknown
     */
    static BooleanValue bool(JsonNode node) {
        String raw = text(node);
        Boolean value =
                "true".equals(raw) ? Boolean.TRUE : "false".equals(raw) ? Boolean.FALSE : null;
        return new BooleanValue(
                raw, value, raw == null ? "MISSING" : value == null ? "UNPARSEABLE" : "PARSED");
    }

    /**
     * @param node optional opaque field
     * @return defensive tree copy without invented child structure
     */
    static JsonNode copy(JsonNode node) {
        return node == null ? null : node.deepCopy();
    }
}
