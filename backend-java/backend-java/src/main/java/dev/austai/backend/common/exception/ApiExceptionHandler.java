package dev.austai.backend.common.exception;

import dev.austai.backend.academic.exception.AcademicFailure;
import dev.austai.backend.academic.exception.AcademicImportException;

import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestControllerAdvice
public class ApiExceptionHandler {

    public record AcademicError(String code, String message, Integer recordIndex, String field) {}

    /**
     * @param error safe parser failure
     * @return categorized error with no original source values
     */
    @ExceptionHandler(AcademicImportException.class)
    public ResponseEntity<AcademicError> academic(AcademicImportException error) {
        return ResponseEntity.status(error.code().equals("PAYLOAD_TOO_LARGE") ? 413 : 400)
                .body(
                        new AcademicError(
                                error.code(),
                                error.getMessage(),
                                error.recordIndex(),
                                error.field()));
    }

    /**
     * @param error sanitized local session failure
     * @return re-login error without credentials
     */
    @ExceptionHandler(AcademicFailure.class)
    public ResponseEntity<ApiError> session(AcademicFailure error) {
        int status =
                switch (error.code()) {
                    case "PLAN_COURSE_FORBIDDEN" -> 403;
                    case "SCHOOL_TIMEOUT" -> 504;
                    case "CLASSROOM_CONTRACT_UNVERIFIED", "SCHOOL_BUILDING_DATA_INCOMPLETE" -> 503;
                    case "SCHOOL_READ_RESPONSE_INVALID" -> 502;
                    case "CLASSROOM_RESPONSE_INVALID",
                                    "CLASSROOM_PAGINATION_UNCERTAIN",
                                    "CLASSROOM_PAGINATION_LIMIT" ->
                            502;
                    case "SCHOOL_RATE_LIMITED" -> 429;
                    case "SCHOOL_RESPONSE_INVALID",
                                    "SCHOOL_BUSINESS_REJECTED",
                                    "SCHOOL_RESPONSE_TOO_LARGE" ->
                            502;
                    case "PROJECT_SELECTION_REQUIRED", "SEMESTER_SELECTION_REQUIRED", "EXAMS_CURRENT_TERM_ONLY" -> 409;
                    case "INVALID_ACADEMIC_PARAMETERS" -> 400;
                    case "LIVE_ACCESS_DISABLED", "SCHOOL_UNAVAILABLE" -> 503;
                    case "ADDITIONAL_VERIFICATION_REQUIRED", "SCHOOL_REAUTHENTICATION_REQUIRED" ->
                            409;
                    default -> 401;
                };
        return ResponseEntity.status(status)
                .body(new ApiError(error.code(), "School authentication unavailable or rejected"));
    }

    /**
     * @param error safe application auth failure
     * @return stable HTTP error
     */
    @ExceptionHandler(dev.austai.backend.security.model.AuthFailure.class)
    public ResponseEntity<ApiError> auth(dev.austai.backend.security.model.AuthFailure error) {
        return ResponseEntity.status(error.status())
                .body(new ApiError(error.getMessage(), "Request rejected"));
    }

    /**
     * @param error sanitized second classroom classification @return existing uniform error format
     */
    @ExceptionHandler(dev.austai.backend.secondclassroom.exception.SecondClassroomFailure.class)
    public ResponseEntity<ApiError> secondClassroom(
            dev.austai.backend.secondclassroom.exception.SecondClassroomFailure error) {
        return ResponseEntity.status(error.kind().status)
                .body(new ApiError(error.getMessage(), error.reason()));
    }

    public record ApiError(String code, String message) {}

    /**
     * Converts invalid inputs without echoing private request data.
     *
     * @return stable HTTP 400 error body
     */
    @ExceptionHandler({
        MethodArgumentNotValidException.class,
        org.springframework.web.method.annotation.HandlerMethodValidationException.class,
        IllegalArgumentException.class,
        HttpMessageNotReadableException.class,
        MethodArgumentTypeMismatchException.class,
        MissingServletRequestParameterException.class
    })
    public ResponseEntity<ApiError> invalid() {
        return ResponseEntity.badRequest()
                .body(
                        new ApiError(
                                "INVALID_REQUEST", "Invalid schedule parameters or course data"));
    }

    /**
     * Hides SQL details from clients; transaction errors propagate to rollback first.
     *
     * @return stable HTTP 503 error body
     */
    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    public ResponseEntity<ApiError> storage() {
        return ResponseEntity.status(503)
                .body(new ApiError("STORAGE_UNAVAILABLE", "Schedule storage is unavailable"));
    }
}
