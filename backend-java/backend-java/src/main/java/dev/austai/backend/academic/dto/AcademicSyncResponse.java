package dev.austai.backend.academic.dto;

import dev.austai.backend.schedule.model.CourseSession;
import dev.austai.backend.schedule.service.ScheduleSyncService;

import java.util.List;

public record AcademicSyncResponse(
        boolean authenticated,
        boolean synced,
        String stage,
        String code,
        AcademicStudent student,
        String semesterId,
        ScheduleSyncService.SyncResult sync,
        List<CourseSession> courses) {}
