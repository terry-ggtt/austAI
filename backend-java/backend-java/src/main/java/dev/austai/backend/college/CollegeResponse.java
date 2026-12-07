package dev.austai.backend.college;

import java.time.OffsetDateTime;
import java.util.List;

/** Public teaching-unit record with provenance. */
public record CollegeResponse(
        long id, String name, String shortName, List<String> aliases,
        String officialUrl, String sourceUrl, OffsetDateTime sourceVerifiedAt) {}
