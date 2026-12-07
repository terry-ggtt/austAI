package dev.austai.backend.security.model;

/** Stable, credential-free authentication failure. */
public class AuthFailure extends RuntimeException {
    private final int status;

    /**
     * @param status HTTP status
     * @param code safe public code
     */
    public AuthFailure(int status, String code) {
        super(code);
        this.status = status;
    }

    /**
     * @return HTTP status
     */
    public int status() {
        return status;
    }
}
