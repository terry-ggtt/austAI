package dev.austai.backend.academic.exception;

/** Safe error: never contains upstream messages, raw payload or field values. */
public class AcademicImportException extends RuntimeException {

    private final String code;

    private final Integer recordIndex;

    private final String field;

    /**
     * Creates a safe validation failure.
     *
     * @param code stable machine-readable category
     * @param recordIndex zero-based course index, or null for envelope failures
     * @param field field name, never its value
     */
    public AcademicImportException(String code, Integer recordIndex, String field) {
        super("Academic response validation failed");
        this.code = code;
        this.recordIndex = recordIndex;
        this.field = field;
    }

    /**
     * @return stable error category
     */
    public String code() {
        return code;
    }

    /**
     * @return failing zero-based record index, if any
     */
    public Integer recordIndex() {
        return recordIndex;
    }

    /**
     * @return failing field name, if any
     */
    public String field() {
        return field;
    }
}
