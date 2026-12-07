package dev.austai.backend.academic.exception;

/** Sanitized protocol failure: never retain the upstream exception or response. */
public class AcademicFailure extends RuntimeException {

    private final String code;

    /**
     * @param code safe machine-readable reason
     */
    public AcademicFailure(String code) {
        super(code);
        this.code = code;
    }

    /**
     * @return safe category
     */
    public String code() {
        return code;
    }
}
