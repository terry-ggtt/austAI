package dev.austai.backend.secondclassroom.exception;

/** Safe codes only: never retain upstream URI, message, response or cause. */
public final class SecondClassroomFailure extends RuntimeException {
    public enum Kind {
        DISABLED(503),
        KEY_UNAVAILABLE(503),
        NETWORK(503),
        TIMEOUT(504),
        UNAUTHORIZED(409),
        FORBIDDEN(403),
        RATE_LIMITED(429),
        UPSTREAM(502),
        BUSINESS(502),
        JSON_INVALID(502),
        FIELD_INVALID(502),
        TOO_LARGE(502),
        SCHOOL_MISMATCH(409),
        ACCOUNT_MISMATCH(409),
        NOT_BOUND(409),
        INVALID_INPUT(400),
        CONFIRMATION_REQUIRED(400),
        MATERIAL_UNVERIFIED(409),
        ENROLLMENT_CLOSED(409),
        ACTIVITY_FULL(409),
        INELIGIBLE(409),
        QUALIFICATION_UNVERIFIED(409),
        ALREADY_PARTICIPATING(409),
        NOT_PARTICIPATING(409),
        ENROLLMENT_STATUS_UNVERIFIED(409),
        DUPLICATE_OPERATION(409);
        public final int status;

        /**
         * @param status public HTTP status
         */
        Kind(int status) {
            this.status = status;
        }
    }

    private final Kind kind;
    private final String reason;

    /**
     * @param kind sanitized classification
     */
    public SecondClassroomFailure(Kind kind) {
        this(kind, null);
    }

    /**
     * @param kind safe category @param reason sanitized rejection for the current user
     */
    public SecondClassroomFailure(Kind kind, String reason) {
        super("SECOND_CLASSROOM_" + kind.name());
        this.reason = reason;
        this.kind = kind;
    }

    /**
     * @return sanitized reason or generic fallback
     */
    public String reason() {
        return reason == null || reason.isBlank()
                ? "Second classroom request unavailable or rejected"
                : reason;
    }

    /**
     * @return public classification
     */
    public Kind kind() {
        return kind;
    }
}
