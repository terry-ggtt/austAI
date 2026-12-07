package dev.austai.backend.secondclassroom.client;

import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** Observed encodeURI-style JSON followed by percent escaping, not form encoding. */
public final class SecondClassroomParamsCodec {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /**
     * @param base trusted fixed base
     * @param path fixed operation
     * @param params raw values
     * @return final URI; callers must not encode it again
     */
    public URI uri(URI base, String path, Map<String, ?> params) {
        if (params.isEmpty()) return base.resolve(path);
        return URI.create(base.resolve(path) + "?" + form(params));
    }

    /**
     * @param params raw business fields @return final form body including empty-object params
     */
    public String form(Object params) {
        String json = JSON.writeValueAsString(params);
        StringBuilder encoded = new StringBuilder();
        for (byte b : json.getBytes(StandardCharsets.UTF_8)) {
            int c = b & 255;
            // Colon/comma remain literal in both supplied captures. Query delimiters never do.
            if ((c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z')
                    || (c >= '0' && c <= '9')
                    || "-_.!~*'():,".indexOf(c) >= 0) encoded.append((char) c);
            else encoded.append("%25").append(String.format("%02X", c));
        }
        return "params=" + encoded;
    }
}
