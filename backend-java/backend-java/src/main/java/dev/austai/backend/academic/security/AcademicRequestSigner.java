package dev.austai.backend.academic.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/** Implements the public frontend's getMd5Sign and the existing Python signer. */
public class AcademicRequestSigner {

    /**
     * Signs only original business fields, leaving the input unchanged.
     *
     * @param secret bootstrap or session key
     * @param params string-valued business fields
     * @param timestamp Unix milliseconds
     * @param random integer from 0 through 99999
     * @return business fields plus sign, timestamp and random
     */
    public Map<String, String> sign(
            String secret, Map<String, String> params, long timestamp, int random) {
        if (secret == null
                || secret.isBlank()
                || random < 0
                || random > 99999
                || timestamp < 0
                || params.values().stream().anyMatch(Objects::isNull)
                || params.keySet().stream()
                        .anyMatch(Set.of("sign", "timestamp", "random")::contains)) {
            throw new IllegalArgumentException("Invalid signing input");
        }
        var fields = new TreeMap<>(params);
        var source = new StringBuilder(secret).append('|');
        fields.values().forEach(v -> source.append(v).append('|'));
        source.append(timestamp).append('|').append(random);
        try {
            fields.put(
                    "sign",
                    HexFormat.of()
                            .withUpperCase()
                            .formatHex(
                                    MessageDigest.getInstance("MD5")
                                            .digest(
                                                    source.toString()
                                                            .getBytes(StandardCharsets.UTF_8))));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("MD5 unavailable");
        }
        fields.put("timestamp", Long.toString(timestamp));
        fields.put("random", Integer.toString(random));
        return fields;
    }
}
