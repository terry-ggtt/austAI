package dev.austai.backend.academic.dto;

import java.util.List;

public record ExamSchedule(String semesterId, List<ExamTask> tasks) {}
