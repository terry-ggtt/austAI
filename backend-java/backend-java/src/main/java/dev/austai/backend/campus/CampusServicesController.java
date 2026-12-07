package dev.austai.backend.campus;

import java.io.IOException;
import java.net.URI;
import java.util.List;

import org.springframework.core.io.ClassPathResource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/** Published campus help and links maintained in a local configuration resource. */
@RestController
public class CampusServicesController {
    public record Entry(String id, String title, String summary, URI officialUrl) {}

    private final List<Entry> entries;

    /**
     * Loads the campus directory and rejects entries outside official HTTPS domains.
     *
     * @param json configured JSON mapper
     * @throws IOException if the catalog cannot be opened
     * @throws IllegalArgumentException if an entry has an unapproved URL
     */
    public CampusServicesController(ObjectMapper json) throws IOException {
        try (var input = new ClassPathResource("campus-services.json").getInputStream()) {
            entries = List.copyOf(json.readValue(input, new TypeReference<List<Entry>>() {}));
        }
        for (var entry : entries) {
            var url = entry.officialUrl();
            var host = url.getHost();
            if (!"https".equals(url.getScheme()) || host == null || url.getUserInfo() != null
                    || !(host.equals("aust.edu.cn") || host.endsWith(".aust.edu.cn"))) {
                throw new IllegalArgumentException("Invalid campus service URL");
            }
        }
    }

    /**
     * @param id optional catalog key
     * @return the matching official entries, or all entries when no key is given
     */
    @GetMapping("/api/v1/campus/services")
    public List<Entry> list(@RequestParam(required = false) String id) {
        return id == null ? entries : entries.stream().filter(entry -> entry.id().equals(id)).toList();
    }
}
