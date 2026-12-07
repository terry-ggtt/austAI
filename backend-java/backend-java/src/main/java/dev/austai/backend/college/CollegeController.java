package dev.austai.backend.college;

import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/colleges")
public class CollegeController {
    private final CollegeRepository colleges;

    /** @param colleges teaching-unit lookup */
    public CollegeController(CollegeRepository colleges) {
        this.colleges = colleges;
    }

    /** @return public catalog of enabled teaching units */
    @GetMapping
    public List<CollegeResponse> list() {
        return colleges.list();
    }

    /**
     * @param id stable positive college ID
     * @return an enabled teaching unit or a structured 404
     * @throws IllegalArgumentException for nonpositive IDs
     */
    @GetMapping("/{id}")
    public ResponseEntity<?> detail(@PathVariable long id) {
        if (id < 1) throw new IllegalArgumentException("Invalid college ID");
        return colleges.findById(id)
                .<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.status(404).body(
                        Map.of("code", "COLLEGE_NOT_FOUND", "message", "College not found")));
    }
}
