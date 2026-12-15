package dev.austai.backend.academic.model;

import java.time.Instant;
import java.util.List;

/** Server-side credential pair. Never expose this object through HTTP. */
public final class AcademicSession {

    private final java.util.UUID generation;

    public java.util.UUID generation() {
        return generation;
    }

    private final String studentId;

    private final String name;

    private final String owner;

    private final String token;

    private final String secret;

    private final List<String> projects;

    private final Instant expires;

    /**
     * @param studentId verified user code
     * @param name display name
     * @param owner hashed persistence owner
     * @param token school token
     * @param secret paired dynamic secret
     * @param projects authorized project IDs
     * @param expires absolute expiry
     */
    public AcademicSession(
            String studentId,
            String name,
            String owner,
            String token,
            String secret,
            List<String> projects,
            Instant expires) {
        this(studentId, name, owner, token, secret, projects, expires, java.util.UUID.randomUUID());
    }

    public AcademicSession(String studentId, String name, String owner, String token, String secret,
                           List<String> projects, Instant expires, java.util.UUID generation) {
        this.generation = generation;
        this.studentId = studentId;
        this.name = name;
        this.owner = owner;
        this.token = token;
        this.secret = secret;
        this.projects = List.copyOf(projects);
        this.expires = expires;
    }

    /**
     * @return redacted diagnostic representation
     */
    @Override
    public String toString() {
        return "AcademicSession[REDACTED]";
    }

    /**
     * Returns the server-side session studentId. Never expose the session through HTTP.
     *
     * @return studentId from the authenticated session
     */
    public String studentId() {
        return studentId;
    }

    /**
     * Returns the server-side session name. Never expose the session through HTTP.
     *
     * @return name from the authenticated session
     */
    public String name() {
        return name;
    }

    /**
     * Returns the server-side session owner. Never expose the session through HTTP.
     *
     * @return owner from the authenticated session
     */
    public String owner() {
        return owner;
    }

    /**
     * Returns the server-side session token. Never expose the session through HTTP.
     *
     * @return token from the authenticated session
     */
    public String token() {
        return token;
    }

    /**
     * Returns the server-side session secret. Never expose the session through HTTP.
     *
     * @return secret from the authenticated session
     */
    public String secret() {
        return secret;
    }

    /**
     * Returns the server-side session projects. Never expose the session through HTTP.
     *
     * @return projects from the authenticated session
     */
    public List<String> projects() {
        return projects;
    }

    /**
     * Returns the server-side session expires. Never expose the session through HTTP.
     *
     * @return expires from the authenticated session
     */
    public Instant expires() {
        return expires;
    }
}
