-- School credentials belong to exactly one app session. Existing sessions remain valid.
ALTER TABLE auth_sessions
    ADD COLUMN academic_generation UUID,
    ADD COLUMN academic_ciphertext TEXT,
    ADD CONSTRAINT chk_academic_credentials
        CHECK ((academic_generation IS NULL) = (academic_ciphertext IS NULL));
