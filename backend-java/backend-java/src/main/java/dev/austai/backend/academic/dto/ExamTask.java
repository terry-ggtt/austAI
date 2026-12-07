package dev.austai.backend.academic.dto;

import java.time.LocalDate;

public record ExamTask(
        String courseCode, String courseName, LocalDate date, String examTaskId,
        int examType, String examTypeName, boolean finished, String lessonId,
        String lessonNo, String placeName, String timeStart, String timeEnd) {}
