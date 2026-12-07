"""Independent structured intent recognition; this module never executes campus tools."""
import json
from typing import Literal
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.clients.model import ModelRejected


# The synthetic confidence profile is exercised by test_classifier_confidence_profile.
# Use confidence for clarification; identity, state and confirmation independently guard writes.
MIN_CONFIDENCE = .65


class Intent(StrEnum):
    schedule_query = 'schedule_query'
    schedule_sync = 'schedule_sync'
    schedule_sync_status = 'schedule_sync_status'
    integration_status = 'integration_status'
    assistant_course_history = 'assistant_course_history'
    course_batch_add = 'course_batch_add'
    course_draft_update = 'course_draft_update'
    image_schedule_parse = 'image_schedule_parse'
    capability_query = 'capability_query'
    exam_query = 'exam_query'
    semester_query = 'semester_query'
    semester_lessons_query = 'semester_lessons_query'
    grade_query = 'grade_query'
    gpa_query = 'gpa_query'
    training_plan_query = 'training_plan_query'
    campus_link_query = 'campus_link_query'
    activity_credit_query = 'activity_credit_query'
    eligible_activity_query = 'eligible_activity_query'
    clarification = 'clarification'
    course_create = 'course_create'
    course_remove = 'course_remove'
    course_delete = 'course_delete'
    course_check_conflict = 'course_check_conflict'
    course_confirm_create = 'course_confirm_create'
    course_draft_query = 'course_draft_query'
    course_restore = 'course_restore'
    course_undo = 'course_undo'
    course_update = 'course_update'
    course_draft_cancel = 'course_draft_cancel'
    notice_attachment = 'notice_attachment'
    academic_info_query = 'academic_info_query'
    course_query = 'course_query'
    classroom_query = 'classroom_query'
    activity_query = 'activity_query'
    activity_recommend = 'activity_recommend'
    activity_detail = 'activity_detail'
    activity_enroll = 'activity_enroll'
    activity_status = 'activity_status'
    competition_query = 'competition_query'
    second_class_query = 'second_class_query'
    enrollment_query = 'enrollment_query'
    second_class_enroll = 'second_class_enroll'
    notice_query = 'notice_query'
    notice_detail = 'notice_detail'
    school_info_query = 'school_info_query'
    memory_query = 'memory_query'
    memory_update = 'memory_update'
    memory_delete = 'memory_delete'
    general_chat = 'general_chat'
    multi_intent = 'multi_intent'
    unknown = 'unknown'


class IntentTask(BaseModel):
    model_config = ConfigDict(extra='forbid')
    intent: Intent
    # Validated wire intent selects the domain and business action. Legacy action labels feed existing metrics.
    verb: Literal["", "QUERY", "SYNC", "DETAIL", "CREATE", "UPDATE", "DELETE", "RESTORE", "CANCEL_DRAFT",
                  "CONFIRM_CREATE", "UNDO_CREATE", "CHECK_CONFLICT", "RECOMMEND", "ENROLL", "QUERY_ENROLLMENT",
                  "CHECK_AUTH", "CHAT", "CAPABILITY", "UNKNOWN", "CLARIFY", "MULTI"] = ""
    scope: Literal["SELECTED", "ALL", "LATEST_ADDITION", "LATEST_REMOVAL"] | None = None
    context_mode: Literal["NEW", "CONTINUE"] = "NEW"
    domain: Literal["", "COURSE", "SCHEDULE", "CLASSROOM", "ACTIVITY", "NOTICE", "GPA", "GRADE", "AUTH", "GENERAL", "ACADEMIC", "MEMORY", "COMPETITION"] = ""
    action: str = ""
    target: str | None = Field(default=None, max_length=200)
    filters: dict = Field(default_factory=dict)
    missing_slots: list[str] = Field(default_factory=list, max_length=20)
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False, strict=True)
    entities: dict = Field(default_factory=dict)
    extracted_slots: dict = Field(default_factory=dict)
    required_tools: list[str] = Field(default_factory=list, max_length=4)
    need_memory: bool = False
    requires_confirmation: bool = False
    clarification_required: bool = False
    missing_fields: list[str] = Field(default_factory=list, max_length=20)
    related_context: dict = Field(default_factory=dict)


class IntentResult(IntentTask):
    answer: str | None = Field(default=None, max_length=2000)
    secondary_intents: list[Intent] = Field(default_factory=list, max_length=3)
    tasks: list[IntentTask] = Field(default_factory=list, max_length=4)

    @model_validator(mode='after')
    def validate_plan(self):
        """Validate self's bounded task structure and enforce write/uncertainty policy; return self."""
        if (self.intent == Intent.multi_intent) != (len(self.tasks) >= 2):
            raise ValueError('Multi-intent requires at least two independent tasks')
        if self.tasks and self.intent != Intent.multi_intent:
            raise ValueError('Single intent cannot contain hidden tasks')
        self.secondary_intents = [task.intent for task in self.tasks[1:]]
        for task in [self, *self.tasks]:
            if task is not self and task.intent == Intent.multi_intent:
                raise ValueError('Nested task plan')
            name = task.intent.value
            declared = (task.domain, task.action, task.verb)
            task.action = {
                Intent.course_remove: "COURSE_DELETE", Intent.course_draft_update: "COURSE_UPDATE",
                Intent.course_batch_add: "COURSE_CREATE", Intent.schedule_sync: "COURSE_SYNC",
                Intent.assistant_course_history: "COURSE_QUERY", Intent.classroom_query: "EMPTY_ROOM_QUERY",
                Intent.activity_query: "SECOND_CLASS_QUERY", Intent.activity_recommend: "SECOND_CLASS_QUERY",
                Intent.activity_detail: "SECOND_CLASS_DETAIL", Intent.activity_enroll: "SECOND_CLASS_ENROLL",
                Intent.activity_status: "SECOND_CLASS_STATUS", Intent.enrollment_query: "SECOND_CLASS_STATUS",
                Intent.clarification: "CLARIFICATION_REQUIRED",
            }.get(task.intent, name.upper())
            task.domain = (
                "SCHEDULE" if name.startswith("schedule_") else "CLASSROOM" if name.startswith("classroom_") else
                "AUTH" if name == "integration_status" else "COMPETITION" if name == "competition_query" else
                "GRADE" if name == "grade_query" else "GPA" if name == "gpa_query" else
                "MEMORY" if name.startswith("memory_") else "COURSE" if (task.action or "").startswith("COURSE_") or name == "image_schedule_parse" else
                "ACADEMIC" if name.startswith(("academic_", "training_")) else
                "ACTIVITY" if name.startswith(("activity_", "second_class_", "eligible_", "enrollment_")) else
                "NOTICE" if name.startswith("notice_") else "GENERAL")
            task.verb = {
                Intent.course_create: "CREATE", Intent.image_schedule_parse: "CREATE", Intent.course_batch_add: "CREATE",
                Intent.course_delete: "DELETE", Intent.course_remove: "DELETE", Intent.course_restore: "RESTORE",
                Intent.course_undo: "RESTORE" if task.filters.get("scope") == "LATEST_REMOVAL" else "UNDO_CREATE",
                Intent.course_confirm_create: "CONFIRM_CREATE", Intent.course_check_conflict: "CHECK_CONFLICT",
                Intent.course_update: "UPDATE", Intent.course_draft_update: "UPDATE", Intent.course_draft_cancel: "CANCEL_DRAFT",
                Intent.schedule_sync: "SYNC", Intent.activity_detail: "DETAIL", Intent.notice_detail: "DETAIL",
                Intent.notice_attachment: "DETAIL", Intent.activity_enroll: "ENROLL", Intent.second_class_enroll: "ENROLL",
                Intent.enrollment_query: "QUERY_ENROLLMENT", Intent.activity_status: "QUERY_ENROLLMENT",
                Intent.activity_recommend: "RECOMMEND", Intent.eligible_activity_query: "RECOMMEND",
                Intent.integration_status: "CHECK_AUTH", Intent.capability_query: "CAPABILITY", Intent.unknown: "UNKNOWN",
                Intent.clarification: "CLARIFY", Intent.general_chat: "CHAT", Intent.multi_intent: "MULTI",
                Intent.memory_update: "UPDATE", Intent.memory_delete: "DELETE",
            }.get(task.intent, "QUERY")
            if "scope" in task.filters and task.domain == "COURSE":
                if task.filters["scope"] not in {"SELECTED", "ALL", "LATEST_ADDITION", "LATEST_REMOVAL"}:
                    raise ValueError("Unsupported course scope")
                task.scope = task.filters["scope"]
            if (declared[0] and declared[0] != task.domain or
                    declared[1] and declared[1] not in {task.action, task.verb} or
                    declared[2] and declared[2] != task.verb):
                raise ValueError("Inconsistent business intent")
            task.missing_slots = list(dict.fromkeys([*task.missing_slots, *task.missing_fields]))[:20]
            if task.intent in {Intent.course_confirm_create, Intent.course_restore, Intent.course_delete, Intent.course_undo, Intent.course_update, Intent.activity_enroll, Intent.second_class_enroll, Intent.course_create, Intent.course_remove, Intent.course_batch_add, Intent.course_draft_update, Intent.image_schedule_parse, Intent.memory_update, Intent.memory_delete}:
                task.requires_confirmation = True
            if task.confidence < MIN_CONFIDENCE or task.intent in {Intent.unknown, Intent.clarification}:
                task.clarification_required = True
        self.clarification_required |= self.confidence < MIN_CONFIDENCE or any(t.clarification_required for t in self.tasks)
        self.requires_confirmation |= any(t.requires_confirmation for t in self.tasks)
        self.need_memory |= any(t.need_memory for t in self.tasks)
        return self


async def recognize(model, question, references, tools, request_id):
    """Classify question with model and verified references, using tools as a name whitelist.

    request_id correlates budgeted model calls. Returns IntentResult without executing anything.
    Raises ModelError/ModelRejected on unavailable providers, invalid JSON or unknown tool names.
    """
    schema = IntentResult.model_json_schema()
    for definition in [schema, schema["$defs"]["IntentTask"]]:
        for field in ("domain", "action", "verb", "scope", "context_mode"):
            definition["properties"].pop(field, None)
    payload = {'response_format': {'type': 'json_object'}, 'messages': [
        {'role': 'system', 'content': 'AUST_INTENT_V1。你是独立意图识别器，不调用工具、不回答业务结果。'
         'domain、action、verb、scope、context_mode由服务端派生，请省略。返回符合以下 schema 的 JSON。拆分最多四个独立任务；组合请求 intent=multi_intent。单意图的tasks必须为空数组或省略。'
         '打招呼寒暄、日常闲聊、情绪倾诉、通用学习/编程/考研/备考问题、写作润色、无需查询本人教务或二课后台即可解答的校园生活经验与通用规则咨询（如绩点怎么算、转专业怎么准备、大一怎么规划）以及对前文的开放追问，一律归为 general_chat，设 confidence=1 且 clarification_required=false。'
         '口语化的校园业务表达应直接归入对应业务意图并保持高置信度（如「待会上啥课/下午有安排没」->schedule_query，「找个地方自习/哪间教室空着」->classroom_query，「最近有啥能混学时的活动」->eligible_activity_query，「把课记进课表」->course_create）。'
         '仅当用户明确要查询或操作具体校园业务记录，但缺少核心指代且 references 历史中也无法消解时（如无上下文单独说「看看那个」「查一下这个」），才降低 confidence 或使用 unknown 并设 clarification_required=true；严禁因用户未按固定模板提问而要求澄清。'
         'references 中的 HISTORY 是最近对话摘录，仅用于消解指代。以本次问题为准。'
         '记忆只限用户明确要求记住、查看或删除；不要把普通陈述自动存为偏好。'
         '不要扩大用户偏好：计算机不等于人工智能。entities/extracted_slots 保留原话。'
         'memory_update 的 extracted_slots 必须为 memory_type（interest/activity_preference/reply_preference/explicit_note）、'
         'memory_key（活动偏好统一 preferred_categories）和 memory_value（原话子串列表）。'
         'memory_delete 的 extracted_slots 用 memory_type 指定删除类别；清空所有记忆用 clear_all=true。'
         '记忆操作由独立节点处理，required_tools必须为空。'
         '报名只引导活动详情确认。查询同步进度使用 schedule_sync_status；查询账号连接状态使用 integration_status。'
         '区分 AI 课程记录查询、创建、修改、删除和恢复。恢复已删除课程使用 course_restore，撤销已添加课程使用 course_undo。target 仅填写用户原话中的课程名称。禁止生成记录ID或猜测全部范围。'
         'general_chat 在 answer 直接回复。不要猜测个人记录、校园实时数据或声称已执行操作。'
         '普通只读任务可以在 required_tools 放一个工具名，在 extracted_slots.tool_arguments 填查询参数。'
         '不要传记录 ID、学期 ID、账号、链接或路径。拿不准工具时省略参数。查询助手添加过的课程使用 assistant_course_history。'
         '普通竞赛使用 competition_query/search_competitions；明确二课范围才使用 second_class_query。'
         'enrollment_query 查询本人记录；second_class_enroll 只引导确认。'
         '常用只读工具：get_courses_by_date(start,end)，get_today_courses()，get_next_course()，'
         'get_academic_plan(keyword)，get_exam_schedule(course)，get_campus_services()。'
         + '\nJSON schema: ' + json.dumps(schema, ensure_ascii=False)},
        {'role': 'user', 'content': json.dumps({'question': question, 'references': {
            **{key: value for key, value in references.items() if key not in {'HISTORY', 'COMPRESSED_HISTORY'}},
            'HISTORY': [{key: value[:400] for key, value in row.items() if key in {'user', 'assistant'}}
                        for row in references.get('HISTORY', [])[-2:]],
        }}, ensure_ascii=False)},
    ]}
    for attempt in range(2):
        try:
            output = await model.complete(payload, request_id, retry=False)
            content = output.get('content')
            if not isinstance(content, str) or len(content) > 12000:
                raise ValueError('Invalid intent content')
            result = IntentResult.model_validate_json(content)
            for task in [result, *result.tasks]:
                if any(name not in tools for name in task.required_tools):
                    raise ValueError('Unknown intent tool')
            return result
        except (ValueError, TypeError, ModelRejected):
            if attempt:
                raise ModelRejected from None
            payload['messages'].append({'role': 'user', 'content': '上次结构未通过校验。重新输出合法JSON：单意图tasks为空，组合至少两个任务；不使用白名单以外的工具，不添加字段。'})
    raise ModelRejected()


# The classifier describes tasks. This server-owned table is also enforced after model planning.
ALLOWED = {
    Intent.course_query: {"get_assistant_course_history", "get_current_semester_schedule"},
    Intent.notice_attachment: {"get_notice_detail"},
    Intent.academic_info_query: {"get_my_academic_information"},
    Intent.schedule_query: {"get_current_semester_schedule", "get_today_courses", "get_courses_by_date", "get_next_course", "get_course_detail"},
    Intent.schedule_sync: {"sync_current_semester_schedule"},
    Intent.schedule_sync_status: {"get_schedule_sync_status"},
    Intent.integration_status: {"get_platform_connections"},
    Intent.assistant_course_history: {"get_assistant_course_history"},
    Intent.course_create: set(),
    Intent.course_remove: {"prepare_manual_course_removal"},
    Intent.classroom_query: {"list_classroom_buildings", "find_available_classrooms", "find_classrooms_if_no_courses"},
    Intent.activity_query: {"search_second_class_activities", "suggest_activities_in_free_time", "find_second_class_activity_detail", "get_second_class_unread_count"},
    Intent.activity_recommend: {"recommend_activities", "suggest_activities_in_free_time", "search_second_class_activities"},
    Intent.eligible_activity_query: {"search_second_class_activities", "recommend_activities", "suggest_activities_in_free_time"},
    Intent.second_class_query: {"search_second_class_activities", "suggest_activities_in_free_time", "recommend_activities"},
    Intent.activity_credit_query: {"get_second_class_credits"},
    Intent.activity_detail: {"get_second_class_activity_detail", "find_second_class_activity_detail"},
    Intent.second_class_enroll: {"get_second_class_activity_detail", "find_second_class_activity_detail"},
    Intent.activity_status: {"get_second_class_participant", "get_my_second_class_enrollments", "get_my_second_class_records"},
    Intent.enrollment_query: {"get_my_second_class_enrollments", "get_my_second_class_records"},
    Intent.competition_query: {"search_competitions"},
    Intent.notice_query: {"search_notices"},
    Intent.notice_detail: {"get_notice_detail", "search_notices"},
    Intent.school_info_query: {"get_campus_services", "get_my_academic_information", "search_notices"},
    Intent.campus_link_query: {"get_campus_services"},
    Intent.training_plan_query: {"get_academic_plan", "get_plan_course_detail", "find_plan_course_requirements"},
    Intent.exam_query: {"get_exam_schedule"},
    Intent.semester_query: {"get_semesters"},
    Intent.semester_lessons_query: {"get_unscheduled_lessons"},
    Intent.grade_query: {"get_academic_grades"},
    Intent.gpa_query: {"get_academic_grades"},
}


def allowed_tools(result: IntentResult) -> set[str]:
    """Return the union of independently approved capability names, excluding every write confirmation."""
    return set().union(*(ALLOWED.get(task.intent, set()) for task in result.tasks or [result]))
