package dev.austai.backend.academic.adapter;

import dev.austai.backend.academic.client.AcademicHttpClient;
import dev.austai.backend.academic.dto.ExamTask;
import dev.austai.backend.academic.exception.AcademicFailure;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;

@Component
public class AcademicExamAdapter {
    public List<ExamTask> adapt(JsonNode data) {
        if (!data.isArray()) throw invalid();
        var records = new ArrayList<ExamTask>();
        var ids = new HashSet<String>();
        for (var row : data) {
            var type = row.path("exam_type");
            var finished = row.path("finished");
            String id = AcademicHttpClient.id(row.get("exam_task_id"));
            if (!type.isIntegralNumber() || !type.canConvertToInt()
                    || !finished.isBoolean() || !ids.add(id)) throw invalid();
            try {
                String date = AcademicHttpClient.required(row, "date");
                String start = AcademicHttpClient.required(row, "time_start");
                String end = AcademicHttpClient.required(row, "time_end");
                if (!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")
                        || !start.matches("[0-9]{2}:[0-9]{2}(:[0-9]{2})?")
                        || !end.matches("[0-9]{2}:[0-9]{2}(:[0-9]{2})?")
                        || !LocalTime.parse(start).isBefore(LocalTime.parse(end))) throw invalid();
                var location = row.path("place_name");
                if (!location.isString()) throw invalid();
                records.add(new ExamTask(AcademicHttpClient.id(row.get("course_code")),
                        AcademicHttpClient.required(row, "course_name"), LocalDate.parse(date), id,
                        type.intValue(), AcademicHttpClient.required(row, "exam_type_name"), finished.booleanValue(),
                        AcademicHttpClient.id(row.get("lesson_id")), AcademicHttpClient.id(row.get("lesson_no")),
                        location.asString(), start, end));
            } catch (DateTimeException e) {
                throw invalid();
            }
        }
        records.sort(Comparator.comparing(ExamTask::date)
                .thenComparing(row -> LocalTime.parse(row.timeStart())).thenComparing(ExamTask::examTaskId));
        return List.copyOf(records);
    }

    private AcademicFailure invalid() {
        return new AcademicFailure("SCHOOL_READ_RESPONSE_INVALID");
    }
}
