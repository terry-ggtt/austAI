import { z } from 'zod';

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const freshness = z.enum(['NEVER_SYNCED', 'STALE', 'FRESH']);

export const betaUpdate = z.object({
  packageName: z.literal('dev.austai.campus'),
  versionCode: z.number().int().min(1).max(2_100_000_000),
  versionName: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.-]{0,47}$/),
  releaseNotes: z.string().trim().min(1).max(240).optional(),
  size: z.number().int().min(1).max(250_000_000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type BetaUpdate = z.infer<typeof betaUpdate>;

export const college = z.object({ id, name: z.string(), shortName: z.string().nullable() });
const attachments = z.array(z.object({ name: z.string(), url: z.string() }));
export const notice = z.object({
  id, title: z.string().min(1), sourceName: z.string().nullable(), publishedAt: date,
  collegeId: id.nullable(), sourceUrl: z.string(), category: z.string().nullish(), sourceCode: z.string().nullish(),
});
export const detail = notice.extend({ content: z.string().nullable(), attachments });
export const page = z.object({
  items: z.array(notice), total: z.number().int().nonnegative(),
  page: z.number().int().nonnegative(), size: z.number().int().positive(),
});
export const coverage = z.object({
  college: college.nullable(),
  configurationStatus: z.enum(['NO_SOURCE', 'CONFIGURED']),
  sources: z.array(z.object({
    recentScan: freshness, fullScan: freshness,
    source: z.object({
      code: z.string(), name: z.string(),
      lastSuccessAt: z.string().nullable(),
      lastRunStatus: z.enum(['SUCCESS', 'FAILED', 'PARTIAL']).nullable(),
    }),
  })),
});
const agentNotice = z.object({ id, title: z.string().min(1), published_at: date, deadline: date.optional(),
  source_name: z.string().nullable(), source_url: z.string(),
  registration_status: z.enum(['BEFORE_DEADLINE', 'DEADLINE_TODAY', 'NOT_STARTED', 'CLOSED', 'UNKNOWN']).nullish() });
const creditFields = {
  credits: z.array(z.object({ categoryId: z.string().nullish(), category: z.string().min(1),
    hours: z.number().nonnegative() })).optional(),
  creditStatus: z.enum(['AVAILABLE', 'NOT_PUBLISHED', 'UNAVAILABLE']).nullish(),
};
const activityMode = z.enum(['ELIGIBLE', 'ALL', 'EXCLUDED']);
const eligibility = z.object({ qualification: z.enum(['ELIGIBLE', 'INELIGIBLE', 'UNKNOWN']),
  enrollmentWindow: z.enum(['OPEN', 'NOT_STARTED', 'CLOSED', 'UNKNOWN']),
  canEnroll: z.boolean(), excluded: z.boolean(), reasons: z.array(z.string()) });
const count = z.number().int().nonnegative();
const activityQuery = z.object({ scannedCount: count.nullish(), nextPage: count.nullish(), sourceTotal: count, totalCount: count, eligibleCount: count,
  excludedCount: count, unknownCount: count, exclusionSummary: z.record(z.string(), count),
  queryStatus: z.enum(['SUCCESS', 'PARTIAL', 'FAILED']), evaluatedAt: z.string(), mode: activityMode,
  issues: z.array(z.string()),
}).refine(query => query.totalCount === query.eligibleCount + query.excludedCount + query.unknownCount);
const classroomSlot = z.object({ unit: z.number().int().min(1).max(12),
  start: z.string().nullish(), end: z.string().nullish(), status: z.enum(['AVAILABLE', 'OCCUPIED', 'UNKNOWN']) });
const classroomResult = z.object({
  source: z.literal('ACADEMIC').nullish(),
  building: z.string(), floor: z.string().nullish(), room_number: z.string(), capacity: z.number().nullish(),
  periods: z.array(classroomSlot), current_period: z.number().int().nullish(), is_occupied_now: z.boolean().nullish(),
  next_free_period: z.number().int().nullish(), continuous_free_periods: z.number().int(), total_free_periods: z.number().int(),
  free_runs: z.array(z.object({ periods: z.array(z.number().int()), start: z.string().nullish(), end: z.string().nullish() })),
  queried_at: z.string().nullish(),
});
export type ClassroomSlot = z.infer<typeof classroomSlot>;
export const campusCard = z.object({
  kind: z.enum(['COURSE', 'ACTIVITY', 'CLASSROOM', 'BUILDING', 'PLAN', 'GRADE', 'ACADEMIC_INFO', 'SECOND_INFO', 'SERVICE']),
  id: z.string().min(1).max(220), title: z.string(), when: z.string().nullish(), location: z.string().nullish(),
  summary: z.string().nullish(), official_url: z.string().nullish(), classroom: classroomResult.nullish(),
  ...creditFields, eligibility: eligibility.nullish(), enrollmentDeadline: z.string().nullish(),
  activityMode: z.enum(['ELIGIBLE', 'ALL', 'EXCLUDED', 'ENROLLED', 'DETAIL']).nullish(),
}).refine(card => !['COURSE', 'ACTIVITY'].includes(card.kind) || /^\d{1,19}$/.test(card.id));
export const campusServices = z.array(z.object({ id: z.string(), title: z.string(), summary: z.string(), officialUrl: z.string() }));
export const campusDirectory = z.array(z.object({ name: z.string(), buildings: z.array(z.object({ id: z.string(), name: z.string() })) }));
const dailyRoom = z.object({
  room: z.object({ id: z.string(), name: z.string(), capacity: z.number().nullish(), floor: z.string().nullish() }),
  freeUnits: z.array(classroomSlot.omit({ status: true })),
  units: z.array(classroomSlot).optional(),
});
export const classroomAvailability = z.object({ date: z.string().optional(), buildingId: z.string().optional(),
  dataStatus: z.string(), notice: z.string(), semanticsVerified: z.boolean(), queriedAt: z.string().nullish(),
  rooms: z.array(dailyRoom), unknownRooms: z.array(dailyRoom).default([]),
});
export type DailyClassroom = z.infer<typeof dailyRoom>;
const planCourse = z.object({ id: z.union([z.string(), z.number()]).nullish(), courseName: z.string(),
  credits: z.object({ rawText: z.string().nullish() }).nullish() });
export type PlanGroup = { name: string; courses: z.infer<typeof planCourse>[]; groups: PlanGroup[] };
const planGroup: z.ZodType<PlanGroup> = z.lazy(() => z.object({ name: z.string(),
  courses: z.array(planCourse), groups: z.array(planGroup) }));
export const academicPlan = z.object({ name: z.string().nullish(), courses: z.array(planCourse), courseTree: z.array(planGroup) });
export type PlanSection = { title?: string | null; type?: string | null; content?: unknown; children: PlanSection[] };
const planSection: z.ZodType<PlanSection> = z.lazy(() => z.object({ title: z.string().nullish(),
  type: z.string().nullish(), content: z.unknown(), children: z.array(planSection) }));
export const planSections = z.array(planSection);
export const recurrence = z.object({ dayOfWeek: z.number().int().min(1).max(7), firstWeek: z.number().int().positive(),
  lastWeek: z.number().int().positive(), parity: z.enum(['EVERY', 'ODD', 'EVEN']), weeks: z.array(z.number().int()).nullish() });
export const courseInput = z.object({ name: z.string().min(1), location: z.string().min(1), teacher: z.string().nullish(),
  startTime: z.string(), endTime: z.string(), date: date.optional(), recurrence: recurrence.nullish(), note: z.string().nullish(),
  startUnit: z.number().int().positive().nullish(), endUnit: z.number().int().positive().nullish() });
export const courseOperation = z.object({
  id: z.uuid(), kind: z.enum(['REMOVE', 'RESTORE', 'UPDATE']), expiresAt: z.string(),
  courses: z.array(z.object({ id: z.uuid(), name: z.string(), semesterId: z.string(), location: z.string(),
    startTime: z.string(), endTime: z.string(), dates: z.array(z.iso.date()) })).min(1),
}).refine(operation => new Set(operation.courses.map(course => course.id)).size === operation.courses.length);
export type CourseOperation = z.infer<typeof courseOperation>;
export const courseOperationReceipt = z.object({
  id: z.uuid(), kind: z.enum(['REMOVE', 'RESTORE', 'UPDATE']), appliedAt: z.iso.datetime({ offset: true }),
  changedOn: z.iso.date().nullish(),
});
export const courseDraft = z.object({ id: z.uuid(), course: courseInput, dates: z.array(z.string()).min(1),
  conflicts: z.array(z.object({ id, title: z.string(), date: z.string(), startTime: z.string(), endTime: z.string() })), expiresAt: z.string() });
const aiSource = z.enum(['AI_TEXT', 'AI_IMAGE']);
export const batchDraft = z.object({ id: z.uuid(), semesterId: z.string(), expiresAt: z.string(),
  groups: z.array(courseDraft.omit({ id: true, expiresAt: true }).extend({ source: aiSource })).min(1).max(20) });
export type DraftTimePatch = {
  revision: string; ids: string[]; start_time?: string; end_time?: string; start_section?: number; end_section?: number;
  course_name?: string | null; classroom?: string | null; teacher?: string | null; day_of_week?: number | null;
  date?: string | null; weeks?: number[]; week_mode?: 'RANGE' | 'LIST'; parity?: 'EVERY' | 'ODD' | 'EVEN';
  only_missing_name?: boolean; save_only?: boolean;
};
export type DraftAction = { revision: string } & (
  { action: 'CONFIRM'; draft_id: string; allow_conflict: boolean } |
  { action: 'CANCEL'; draft_id: string | null }
);
const courseProposal = z.object({ draft_item_id: z.uuid().optional(),
  course_name: z.string().nullish(), course_type: z.string().nullish(), semester_id: z.string().nullish(),
  classroom: z.string().nullish(), teacher: z.string().nullish(), weeks: z.array(z.number().int()),
  week_mode: z.enum(['RANGE', 'LIST']).nullish(),
  parity: z.enum(['EVERY', 'ODD', 'EVEN']).default('EVERY'),
  day_of_week: z.number().int().min(1).max(7).nullish(), date: date.optional(),
  start_section: z.number().int().nullish(), end_section: z.number().int().nullish(),
  start_time: z.string().nullish(), end_time: z.string().nullish(), period: z.string().nullish(),
  missing_fields: z.array(z.string()), uncertain_fields: z.array(z.string()), source: aiSource,
});
export const courseTask = z.object({ revision: z.uuid().optional(), draft_id: z.uuid().nullish(), active: z.boolean(), groups: z.array(courseProposal).max(20),
  batch: batchDraft.nullish(), error: z.string().nullish(), committed: z.boolean().default(false),
  confirmation_blocked: z.boolean().optional(), changed_on: date.optional() });
export const assistantCourse = z.object({ id: z.uuid(), batchId: z.uuid().nullish(), semesterId: z.string(),
  name: z.string(), location: z.string(), startTime: z.string(), endTime: z.string(),
  dates: z.array(z.string()), source: aiSource, createdAt: z.string(), revokedAt: z.string().nullish() });
export type AssistantCourse = z.infer<typeof assistantCourse>;
export type CourseTask = z.infer<typeof courseTask>;
export type BatchDraft = z.infer<typeof batchDraft>;
export const clarificationOption = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('REPLY'), label: z.string().trim().min(1).max(80), message: z.string().trim().min(1).max(500) }),
  z.object({ kind: z.literal('EDIT'), label: z.string().trim().min(1).max(80), message: z.string().max(500) }),
]);

const leaveDraftAction = z.object({
  kind: z.literal('DRAFT'),
  task_id: z.uuid().nullish(),
  task_revision: z.uuid().nullish(),
  expires_at: z.iso.datetime({ offset: true }).nullish(),
  leave_type: z.enum(['IN_CAMPUS', 'OUT_OF_CITY']).nullish(),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).nullish(),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).nullish(),
  reason: z.string().max(1000).nullish(),
  out: z.boolean().nullish(),
  destination: z.string().max(300).nullish(),
  active: z.boolean().default(true),
  step: z.enum(['REASON', 'TIME', 'TYPE', 'DESTINATION', 'APPROVER', 'CONFIRM']).nullish(),
  matched_courses: z.array(z.string()).max(12).default([]),
});
const leaveReportItem = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  type: z.string().default('请假'),
  start: z.string().default(''),
  end: z.string().default(''),
  reason: z.string().default(''),
  out: z.boolean().default(false),
  auto_report: z.boolean().default(false),
  act_status: z.string().default(''),
  report_places: z.array(z.string()).default([]),
  suggested_location: z.string().default(''),
  suggested_longitude: z.string().default(''),
  suggested_latitude: z.string().default(''),
});
const leavePresetPlace = z.object({
  id: z.string(),
  address: z.string(),
  longitude: z.string(),
  latitude: z.string(),
  radius: z.number().int().default(800),
});
const leaveReportAction = z.object({
  kind: z.literal('REPORT'),
  leaves: z.array(leaveReportItem).default([]),
  partial: z.boolean().default(false),
  selected_leave_id: z.string().nullish(),
  report_location: z.string().nullish(),
  longitude: z.string().nullish(),
  latitude: z.string().nullish(),
  preset_places: z.array(leavePresetPlace).default([]),
  ip_hint: z.string().nullish(),
});
const leaveAction = z.discriminatedUnion('kind', [
  leaveDraftAction,
  leaveReportAction,
  z.object({ kind: z.enum(['RECORDS', 'CHECKIN']), pending_withdraw: z.boolean().nullish() }),
]);
export type LeaveAction = z.infer<typeof leaveAction>;
export type LeaveDraftAction = z.infer<typeof leaveDraftAction>;
export type LeaveReportAction = z.infer<typeof leaveReportAction>;

export const chat = z.object({
  leave_action: leaveAction.nullish(),
  answer: z.string(),
  notices: z.array(agentNotice),
  citations: z.array(z.object({ notice_id: id, title: z.string(), source_url: z.string() })),
  public_sources: z.array(z.object({
    kind: z.enum(['OFFICIAL_WEB', 'WEB', 'WEATHER']),
    title: z.string().min(1).max(1000), url: z.string(),
    excerpt: z.string().max(500).nullish(), published_on: date,
  })).max(16).default([]),
  second_class_portal: z.literal('https://win.9xueqi.com/').nullish(),
  coverage: z.object({
    status: z.enum(['NOT_CHECKED', 'UNAVAILABLE', 'NO_SOURCE', 'NEVER_SYNCED', 'FRESH', 'STALE', 'DEGRADED']),
  }),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
  request_id: z.string(),
  outcome: z.enum(['MATCHES', 'NO_MATCH', 'LIMITED_NO_MATCH', 'NO_SOURCE', 'CLARIFY', 'ERROR', 'CHAT', 'ACTION']),
  error_code: z.string().nullable(),
  campus_cards: z.array(campusCard).default([]),
  classroom_query: z.object({
    building_id: z.string().nullish(), building: z.string().nullish(), source: z.literal('ACADEMIC').optional(),
    floor: z.string().nullish(), query_date: z.iso.date(),
    intent: z.enum(['CURRENT', 'DAY', 'PERIOD', 'CLOCK']),
    filter_period: z.enum(['morning', 'afternoon', 'evening']).nullish(),
    start_unit: z.number().int().nullish(), end_unit: z.number().int().nullish(),
    at_time: z.string().nullish(), from_time: z.string().nullish(), to_time: z.string().nullish(),
    min_capacity: z.number().int().nullish(),
  }).nullish(),
  activity_queries: z.array(activityQuery).default([]),
  course_draft: courseDraft.nullish(),
  course_operation: courseOperation.nullish(),
  course_changed_on: z.string().nullish(),
  course_action: z.enum(['DELETE', 'UNDO', 'RESTORE', 'UPDATE', 'CONFIRMATION_REQUIRED']).nullish(),
  course_task: courseTask.nullish(),
  clarification_options: z.array(clarificationOption).max(8).default([]),
  authorization_required: z.enum(['ACADEMIC', 'SECOND_CLASSROOM', 'CPDAILY']).nullish(),
  tool_status: z.string().nullish(),
  composition: z.enum(['MODEL', 'DATA_ONLY', 'TEMPLATE', 'NOT_REQUIRED']).optional(),
});
const optionalText = z.string().nullish();
export const user = z.object({ id: z.string(), studentId: z.string(), displayName: z.string() });
export const sync = z.object({ synced: z.boolean(), code: z.string(), semesterId: optionalText });
export const login = z.object({ accessToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/), expiresAt: z.string(), user, scheduleSync: sync });
const binding = z.object({ status: z.string(), lastSyncedAt: optionalText, verifiedAt: optionalText, syncStatus: optionalText, errorCode: optionalText });
export const integrations = z.object({ academic: binding, secondClassroom: binding, cpdaily: binding.optional() });
export const academicSession = z.object({ connected: z.literal(true) });
const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const localTime = z.string().regex(/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/);
const course = z.object({ semesterId: z.string(), courseName: z.string(), courseCode: optionalText, date: localDay,
  startTime: localTime, endTime: localTime, startUnit: z.number().nullish(), endUnit: z.number().nullish(),
  teacher: optionalText, classroom: optionalText });
export const occurrence = z.object({ id, course, source: z.enum(['ACADEMIC', 'MANUAL', 'AI_TEXT', 'AI_IMAGE']).default('ACADEMIC'),
  manualCourseId: z.uuid().nullish(), conflict: z.boolean().default(false) });
export const timetable = z.object({ status: z.enum(['READY', 'NO_DATA', 'SYNC_STALE']), semesterId: optionalText,
  lastSyncedAt: optionalText, courses: z.array(occurrence) });
export const semesters = z.object({ currentSemesterId: optionalText, semesterIds: z.array(z.string()),
  previousSemesterId: optionalText, nextSemesterId: optionalText,
  terms: z.array(z.object({ id: z.string(), name: optionalText, year: optionalText })).optional() });
const examClock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
export const examTask = z.object({
  courseCode: z.string(), courseName: z.string().min(1), date: localDay,
  examTaskId: z.string().min(1), examType: z.number().int(), examTypeName: z.string(),
  finished: z.boolean(), lessonId: z.string().min(1), lessonNo: z.string(),
  placeName: z.string(), timeStart: examClock, timeEnd: examClock,
});
export const examSchedule = z.object({ semesterId: z.string(), tasks: z.array(examTask) });
export type ExamTask = z.infer<typeof examTask>;
export type ExamSchedule = z.infer<typeof examSchedule>;
export type AcademicSemesters = z.infer<typeof semesters>;
export const syncState = z.object({ status: z.enum(['NOT_SYNCED', 'WAITING', 'RUNNING', 'SUCCESS', 'FAILED']),
  errorCode: optionalText, lastSyncedAt: optionalText, term: z.object({ id: z.string(), name: z.string(),
    startsOn: localDay, endsOn: localDay, currentWeek: z.number().int().positive() }).nullish() });
const activityFields = z.record(z.string(), z.unknown());
export const activity = z.object({ id: z.string().regex(/^\d{1,19}$/), name: z.string(), introduce: optionalText,
  hours: z.number().nullish(), credit: z.number().nullish(), fields: activityFields, ...creditFields });
const myActivity = z.object({ id: z.union([id, z.string().regex(/^\d{1,19}$/)]), name: z.string() }).passthrough()
  .transform(value => ({ id: String(value.id), name: value.name, fields: value }));
const pageFields = { total: z.number().nonnegative(), pageNum: z.number().int().positive(), pageSize: z.number().nonnegative() };
export const activities = z.object({ ...pageFields, list: z.array(activity) });
const activityChoice = z.object({ id: z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform(String),
  name: z.string().min(1) });
export const activityChoices = z.object({ sortArray: z.array(activityChoice), filterArray: z.array(activityChoice) });
export const activitySection = z.object({
  section: z.enum(['notices', 'materials']),
  total: z.number().int().nonnegative(),
  items: z.array(activityFields),
});
export const secondProfile = z.object({ collegeName: optionalText, majorName: optionalText,
  grade: z.number().int().nullish() });
export const browseStatus = z.enum(['ALL', 'ELIGIBLE', 'JOINED', 'CLOSED', 'INELIGIBLE']);
export type BrowseStatus = z.infer<typeof browseStatus>;
export const activityBrowse = z.object({ categories: z.array(z.string()), page: z.number().int(), hasNext: z.boolean(),
  query: z.object({ queryStatus: z.enum(['SUCCESS', 'PARTIAL', 'FAILED']), issues: z.array(z.string()) }),
  items: z.array(z.object({ activity, eligibility })) });
export const enrollmentPreflight = z.object({ requestId: z.uuid(), activity, student: activityFields.optional(), qualification: z.string(), notice: z.string() });
export const enrollmentResult = z.object({ submission: z.enum(['ACKNOWLEDGED', 'UNKNOWN']),
  acknowledgement: activityFields, participant: activityFields.nullable(), refreshError: z.string().nullable() });
export const memory = z.object({ memoryId: z.uuid(), memoryType: z.string(), memoryKey: z.string(),
  memoryValue: z.array(z.string()), source: z.string(), confidence: z.number(),
  createdAt: z.string(), updatedAt: z.string(), expiresAt: z.string().nullable() });
export type UserMemory = z.infer<typeof memory>;
export const myActivities = z.object({ ...pageFields, list: z.array(myActivity) });
const decimal = z.object({ value: z.number().nullish(), status: z.string() }).nullish();
const termGrade = z.object({ id: optionalText, label: optionalText, year: z.number().int().nullish(),
  semester: z.number().int().nullish(), courseCount: z.number().int().nonnegative(), credits: decimal, gp: decimal });
export const gradeOverview = z.object({ totalCredits: decimal, totalGp: decimal, courseCount: z.number().int().nonnegative(),
  fetchedAt: z.string(), coverage: z.literal('OFFICIAL_RESPONSE'), years: z.array(z.object({
    academicYear: optionalText, gp: decimal, semesters: z.array(termGrade),
  })) });
export const semesterGrades = z.object({ summary: termGrade, courses: z.array(z.object({
  ordinal: z.number().int().nonnegative(), code: optionalText, name: optionalText, score: optionalText,
  credits: decimal, gp: decimal, numericScore: decimal, courseType: optionalText,
})) });
export type GradeOverview = z.infer<typeof gradeOverview>;
export type GradeRow = z.infer<typeof semesterGrades>['courses'][number];
export const transcript = z.object({ ...pageFields, list: z.array(z.object({ name: optionalText, classifyName: optionalText,
  rtScore: decimal, rtHours: decimal, minHours: z.number().nullish(), minScore: z.number().nullish() })) });
export type Login = z.infer<typeof login>;
export type CourseOccurrence = z.infer<typeof occurrence>;
export type Activity = z.infer<typeof activity>;
export type CampusCard = z.infer<typeof campusCard>;
export type College = z.infer<typeof college>;
export type Notice = z.infer<typeof notice>;
export type Detail = z.infer<typeof detail>;
export type Page = z.infer<typeof page>;
export type Coverage = z.infer<typeof coverage>;
export type Chat = z.infer<typeof chat>;
export type CourseInput = z.infer<typeof courseInput>;
export type CourseDraft = z.infer<typeof courseDraft>;

// Transient official WebView handoff. Do not persist, log, send to Agent, or place in URLs.
export const secondWebSession = z.object({ url: z.literal('https://win.9xueqi.com/#/home'),
  storage: z.record(z.string(), z.string()).refine(value => !!value.Token && value.schoolId === '10361') });
export type SecondWebSession = z.infer<typeof secondWebSession>;

export const cpdailySession = z.object({ connected: z.literal(true), passwordVerified: z.boolean().optional() });
export const cpdailySessionStatus = z.object({
  connected: z.boolean(),
  verifiedAt: optionalText,
  expiresAt: optionalText,
});
export const cpdailyQrStart = z.object({
  qrId: z.string().regex(/^[A-Za-z0-9_-]{6,128}$/),
  imageBase64: z.string().min(8),
  expiresAt: z.string(),
});
export const cpdailyQrStatus = z.object({
  status: z.enum(['WAITING', 'SCANNED', 'CONNECTED', 'EXPIRED']),
  connected: z.boolean(),
});
const cpdailyId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const cpdailyShareUrl = z.string().regex(/^https:\/\/aust\.campusphere\.net\/wec-counselor-leave-apps\/leave\/share\/index\.html\?id=[A-Za-z0-9_-]{1,64}&needApproval=[01]$/);
const cpdailyLeave = z.object({
  id: cpdailyId, type: z.string(), status: z.string(), start: z.string(), end: z.string(), reason: z.string(),
  actStatus: z.string().default(''), submittedAt: z.string().default(''), actualPeriod: z.string().default(''),
});
export type CpdailyLeaveRow = z.infer<typeof cpdailyLeave>;
export const cpdailyLeavePage = z.object({ rows: z.array(cpdailyLeave), more: z.boolean() });
export const cpdailyLeaveDetail = z.object({
  leave: cpdailyLeave, reportStatus: z.string(), reportHint: z.string(), autoReport: z.boolean().default(false),
  reportPlaces: z.array(z.string()),
  approvalSteps: z.array(z.string()),
  approvalTimeline: z.array(z.object({
    node: z.string(), approver: z.string(), opinion: z.string(), time: z.string(), status: z.string(),
  })).default([]),
  applyLocation: z.string().default(''), disclaimer: z.string().default(''), dormitory: z.string().default(''),
  reportRule: z.enum(['AUTO', 'SELF', 'APPROVAL', 'UNKNOWN']).default('UNKNOWN'),
  reportScope: z.enum(['REQUIRED', 'OUT_ONLY', 'UNKNOWN']).catch('UNKNOWN'),
  canReport: z.boolean().default(false),
  out: z.boolean().default(false),
  destination: z.string().default(''),
  phone: z.string().default(''),
  ccNames: z.array(z.string()).default([]),
  canWithdraw: z.boolean().default(false),
  duration: z.string().default(''),
  shareUrl: cpdailyShareUrl.nullish().catch(null),
});
export type CpdailyLeaveDetail = z.infer<typeof cpdailyLeaveDetail>;
export const cpdailyLeaveTypes = z.array(z.object({
  code: z.number().int(), name: z.string(), mustOut: z.boolean(), reasonMin: z.number().int(),
  maxAttachments: z.number().int().default(4),
}));
export type CpdailyLeaveType = z.infer<typeof cpdailyLeaveTypes>[number];
export const cpdailyLeaveFormRules = z.object({
  maxAttachments: z.number().int().min(0).max(4), attachmentRequired: z.boolean(),
  chooseAttendance: z.boolean(), officialReason: z.string(), locationRequired: z.boolean().default(false),
});
export type CpdailyCcPerson = {
  id: string; userId: string; name: string; label: string; personType: number; source?: string;
};
export const cpdailyCcList = z.array(z.object({
  id: cpdailyId, userId: z.string().default(''), name: z.string(), label: z.string().default(''),
  personType: z.number().int().min(0).max(1), source: z.string().default(''),
}));
export type CpdailyLeaveInput = {
  type: number; start: string; end: string; reason: string; out: boolean; destination: string; phone: string;
  cc?: { id: string; userId: string; name: string; label: string; personType: number }[];
  attachments?: string[];
  attendance?: "0" | "1";
  position?: import('./phonePosition').PhonePosition;
};
export type LeaveForm = Omit<CpdailyLeaveInput, 'type' | 'position'> & { type: number | null; includePosition: boolean };
export type LeaveFormSnapshot = { source: LeaveDraftAction; form: LeaveForm };

export function leaveDraftIsCurrent(draft: LeaveDraftAction, now = Date.now()) {
  return draft.active && (!draft.expires_at || Date.parse(draft.expires_at) > now);
}

export function restoreLeaveForm(draft?: LeaveDraftAction, saved?: LeaveFormSnapshot): LeaveForm {
  const seed = (source?: LeaveDraftAction): LeaveForm => ({
    type: null, start: source?.start ?? '', end: source?.end ?? '', reason: source?.reason ?? '',
    out: source?.out ?? (source?.leave_type === 'OUT_OF_CITY'), destination: source?.destination ?? '',
    phone: '', cc: [], attachments: [], includePosition: !!source,
  });
  const latest = seed(draft);
  if (!saved || !draft?.task_id || draft.task_id !== saved.source.task_id || !leaveDraftIsCurrent(draft)) return latest;
  if (draft.task_revision === saved.source.task_revision) return saved.form;

  const original = seed(saved.source);
  const form = { ...saved.form };
  for (const field of ['start', 'end', 'reason', 'destination'] as const) {
    if (original[field] !== latest[field]) form[field] = latest[field];
  }
  if (original.out !== latest.out) form.out = latest.out;
  if (draft.leave_type !== saved.source.leave_type) form.type = null;
  if (draft.leave_type !== saved.source.leave_type || original.out !== latest.out) form.attendance = undefined;
  return form;
}
export const cpdailyApprover = z.object({
  id: cpdailyId, name: z.string(), role: z.string(), counselor: z.boolean().default(false),
});
export type CpdailyApprover = z.infer<typeof cpdailyApprover>;
export const cpdailyApproveFlow = z.object({
  approvers: z.array(cpdailyApprover),
  steps: z.array(z.string()).default([]),
  defaultApproverId: z.string().default(''),
});
export const cpdailyPreview = z.object({
  id: z.uuid(), disclaimer: z.string(),
  approvers: z.array(cpdailyApprover).min(1),
  defaultApproverId: z.string().default(''), steps: z.array(z.string()).default([]),
});
export const cpdailyReceipt = z.object({
  id: cpdailyId, verification: z.enum(['VERIFIED', 'PENDING']).default('PENDING'),
  detail: cpdailyLeaveDetail.nullish(),
}).refine(receipt => receipt.verification !== 'VERIFIED' || receipt.detail?.leave.id === receipt.id);
export const cpdailyActionReceipt = z.object({ id: z.string().optional(), instanceId: z.string().optional(), status: z.string() });
export const cpdailyUploadReceipt = z.object({ url: z.string().startsWith('https://') });
export const cpdailyCampusPlace = z.object({
  id: z.string(), address: z.string(), longitude: z.string(), latitude: z.string(), radius: z.number().int().default(800),
});
export type CpdailyCampusPlace = z.infer<typeof cpdailyCampusPlace>;
export const cpdailyUnreported = z.object({
  partial: z.boolean().default(false),
  items: z.array(z.object({
    leave: cpdailyLeave,
    out: z.boolean().default(false),
    autoReport: z.boolean().default(false),
    reportPlaces: z.array(z.string()).default([]),
    suggestedLocation: z.string().default(''),
    suggestedLongitude: z.string().default(''),
    suggestedLatitude: z.string().default(''),
  })),
  presetPlaces: z.array(cpdailyCampusPlace).default([]),
  ipHint: z.string().default(''),
});
export const cpdailyChannel = z.enum(['sign', 'attendance', 'dorm']);
export type CpdailyChannel = z.infer<typeof cpdailyChannel>;
const cpdailyTask = z.object({
  group: z.enum(['unSignedTasks', 'signedTasks', 'leaveTasks', 'codeRcvdTasks']),
  id: z.string(), instanceId: z.string(), name: z.string(), start: z.string(), end: z.string(), status: z.string(),
});
export type CpdailyTask = z.infer<typeof cpdailyTask>;
export const cpdailyTaskList = z.array(cpdailyTask);
export const cpdailyToday = z.array(z.object({
  channel: cpdailyChannel, tasks: cpdailyTaskList, available: z.boolean(),
}));
export const cpdailyCheckinSummary = z.object({
  month: z.string(),
  availableMonths: z.array(z.string()).default([]),
  stats: z.object({
    totalCount: z.number().int().default(0),
    signedCount: z.number().int().default(0),
    unsignedCount: z.number().int().default(0),
    leaveCount: z.number().int().default(0),
  }),
  tasks: cpdailyTaskList,
});
export const cpdailyCheckinDetail = z.object({
  name: z.string(), description: z.string(), photo: z.boolean(), extra: z.boolean(), status: z.string(),
  places: z.array(z.string()), photoRequirements: z.array(z.string()),
  sender: z.string().default(''), start: z.string().default(''), end: z.string().default(''),
  presetPlaces: z.array(cpdailyCampusPlace).default([]),
});
