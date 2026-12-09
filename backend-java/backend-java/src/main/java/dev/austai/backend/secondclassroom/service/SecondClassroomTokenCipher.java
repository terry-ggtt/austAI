package dev.austai.backend.secondclassroom.service;

import static dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.Kind.*;

import dev.austai.backend.secondclassroom.exception.SecondClassroomFailure;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Base64;

import javax.crypto.Cipher;
import javax.crypto.spec.*;

/** AES-256-GCM with fresh nonce and owner/school AAD; no default key. */
@Component
public class SecondClassroomTokenCipher {
    private final SecretKeySpec key;
    private final SecureRandom random = new SecureRandom();

    /**
     * @param encoded operator-provided base64 32-byte key; absent key disables credential use
     */
    public SecondClassroomTokenCipher(
            @Value("${aust.second-classroom.token-key:}") String encoded) {
        if (encoded.isBlank()) {
            key = null;
            return;
        }
        try {
            byte[] bytes = Base64.getDecoder().decode(encoded);
            if (bytes.length != 32) throw new IllegalArgumentException();
            key = new SecretKeySpec(bytes, "AES");
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Second classroom requires a base64 32-byte key");
        }
    }

    /** Fails before password is sent when storage encryption is unavailable. */
    public void requireKey() {
        if (key == null) throw new SecondClassroomFailure(KEY_UNAVAILABLE);
    }

    public boolean configured() {
        return key != null;
    }

    /**
     * @param owner internal identity
     * @param token secret
     * @return versioned authenticated ciphertext
     */
    public String encrypt(String owner, String token) {
        byte[] nonce = new byte[12];
        random.nextBytes(nonce);
        return "v1."
                + Base64.getEncoder().encodeToString(nonce)
                + "."
                + crypt(Cipher.ENCRYPT_MODE, owner, nonce, token.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * @param owner internal identity
     * @param encoded stored ciphertext
     * @return request-scoped JWT
     */
    public String decrypt(String owner, String encoded) {
        try {
            String[] parts = encoded.split("\\.");
            if (parts.length != 3 || !parts[0].equals("v1")) throw new IllegalArgumentException();
            return new String(
                    Base64.getDecoder()
                            .decode(
                                    crypt(
                                            Cipher.DECRYPT_MODE,
                                            owner,
                                            Base64.getDecoder().decode(parts[1]),
                                            Base64.getDecoder().decode(parts[2]))),
                    StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw new SecondClassroomFailure(KEY_UNAVAILABLE);
        }
    }

    /**
     * @param mode cipher operation
     * @param owner AAD owner
     * @param nonce GCM nonce
     * @param input bytes
     * @return base64 result; rejects tampering and wrong owner
     */
    private String crypt(int mode, String owner, byte[] nonce, byte[] input) {
        requireKey();
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce));
            cipher.updateAAD(("second-classroom:10361:" + owner).getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(cipher.doFinal(input));
        } catch (GeneralSecurityException e) {
            throw new SecondClassroomFailure(KEY_UNAVAILABLE);
        }
    }
}
