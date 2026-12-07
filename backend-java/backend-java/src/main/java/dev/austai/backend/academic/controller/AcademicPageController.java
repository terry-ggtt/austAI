package dev.austai.backend.academic.controller;

import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("local")
public class AcademicPageController {

    /**
     * @return local login document; credentials are never embedded
     */
    @GetMapping(value = "/academic", produces = "text/html;charset=UTF-8")
    public ClassPathResource page() {
        return new ClassPathResource("academic-ui/login.html");
    }

    /**
     * @return local browser behavior without external dependencies
     */
    @GetMapping(value = "/academic/app.js", produces = "application/javascript;charset=UTF-8")
    public ClassPathResource script() {
        return new ClassPathResource("academic-ui/app.js");
    }
}
