-- Additive migration: never rewrite an already applied V1 checksum.
ALTER TABLE course_sessions
    ADD COLUMN rooms JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN teachers JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE course_sessions SET rooms = jsonb_build_array(jsonb_build_object('name', classroom))
WHERE classroom IS NOT NULL AND btrim(classroom) <> '';
UPDATE course_sessions SET teachers = jsonb_build_array(jsonb_build_object('name', teacher))
WHERE teacher IS NOT NULL AND btrim(teacher) <> '';
ALTER TABLE course_sessions
    ADD CONSTRAINT chk_course_arrays CHECK (jsonb_typeof(rooms)='array' AND jsonb_typeof(teachers)='array'),
    ADD CONSTRAINT chk_course_units CHECK (
        (start_unit IS NULL AND end_unit IS NULL) OR
        (start_unit IS NOT NULL AND end_unit IS NOT NULL AND start_unit > 0 AND end_unit >= start_unit)),
    ADD CONSTRAINT chk_course_names CHECK (
        btrim(owner_id) <> '' AND btrim(semester_id) <> '' AND btrim(lesson_id) <> '' AND btrim(course_name) <> '');
