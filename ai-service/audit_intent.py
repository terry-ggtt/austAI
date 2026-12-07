"""Run a bounded, read-only holdout against the configured model classifier. No campus tools execute."""
import asyncio
import json
from uuid import uuid4

import httpx

from app.agent.deepseek import TOOL_NAMES
from app.agent.intent import Intent, IntentResult, recognize
from app.clients.model import CompatibleComposer
from app.config import Settings
from app.main import PROVIDER_URLS


# Expected raw model intent(s), followed by a previously unused standalone phrasing.
CASES = (
    ("classroom_query", "后天第三节去百川楼自习，有空房间吗"),
    ("classroom_query", "求是楼三层现在有哪间没排课"),
    ("classroom_query", "只找明德楼明晚七点空着的教室"),
    ("activity_query second_class_query", "二课平台里查一查陶艺体验"),
    ("activity_query second_class_query", "给我看看围棋主题的第二课堂项目"),
    ("eligible_activity_query activity_recommend", "周末哪些第二课堂项目我有资格去"),
    ("enrollment_query activity_status", "之前我报名的第二课堂还在审核吗"),
    ("activity_credit_query", "我的第二课堂目前累积了多少学时"),
    ("notice_query", "校内最近登过数学建模组队的通知吗"),
    ("competition_query", "这学期还有什么大学生机器人竞赛值得关注"),
    ("general_chat", "能教我怎么做美赛的灵敏度分析吗"),
    ("general_chat", "用通俗的话解释竞赛论文里的稳健性"),
    ("schedule_query course_query", "礼拜三我下午排了哪几堂课"),
    ("schedule_query course_query", "看一下周末的个人课表"),
    ("grade_query", "上学期的各科分数给我看一下"),
    ("gpa_query", "教务系统显示的平均绩点是多少"),
    ("training_plan_query", "本专业培养方案里有信号处理这门课吗"),
    ("course_create course_batch_add", "帮我把周三晚的摄影实践加进我的课表"),
    ("course_delete course_remove", "请移除我自己用学伴加的陶艺实践"),
    ("course_restore", "把前天删掉的机器人实验课恢复到课表"),
)


async def main():
    """Emit only synthetic examples, expected/actual labels and safe error classes."""
    config = Settings()
    if config.llm_provider == "disabled":
        raise SystemExit("NOT_TESTED: model disabled")
    base = str(config.llm_base_url or PROVIDER_URLS[config.llm_provider]).rstrip("/") + "/"
    limit = asyncio.Semaphore(2)
    async with httpx.AsyncClient(base_url=base, timeout=config.llm_timeout, follow_redirects=False) as http:
        model = CompatibleComposer(http, config)

        async def classify(labels, phrase):
            async with limit:
                allowed = labels.split()
                try:
                    result = await recognize(model, phrase, {}, TOOL_NAMES, uuid4())
                    actual, domain = result.intent.value, result.domain
                except Exception as error:
                    actual, domain = type(error).__name__, None
                domains = {IntentResult(intent=Intent(label), confidence=1).domain for label in allowed}
                return dict(question=phrase, expected=allowed, actual=actual, domainOK=domain in domains, actionOK=actual in allowed)

        rows = await asyncio.gather(*(classify(labels, phrase) for labels, phrase in CASES))
    print(json.dumps(dict(count=len(rows), domain=sum(row["domainOK"] for row in rows),
                          action=sum(row["actionOK"] for row in rows), rows=rows), ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())
