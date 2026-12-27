"""Opt-in semantic check. Only the 12 synthetic questions are sent, never campus credentials or records."""
import argparse
import asyncio
from uuid import uuid4

import httpx

from app.agent.intent import Intent, recognize
from app.agent.tool_registry import TOOL_NAMES
from app.clients.model import CompatibleComposer, ModelError
from app.config import Settings
from routing_bench import IMPLICIT


async def check():
    settings = Settings()
    if settings.llm_provider != "deepseek" or not settings.model_key():
        raise SystemExit("DeepSeek is not configured")
    hits = completed = 0
    async with httpx.AsyncClient(base_url="https://api.deepseek.com/", timeout=settings.llm_timeout,
                                 follow_redirects=False) as client:
        model = CompatibleComposer(client, settings)
        for i,question in enumerate(IMPLICIT,1):
            try:
                result = await recognize(model,question,{},TOOL_NAMES,uuid4())
            except (ModelError,httpx.HTTPError) as error:
                print("INCOMPLETE",type(error).__name__,"completed",completed,"hits",hits)
                raise SystemExit(1) from None
            hit = (result.intent == Intent.schedule_query and result.filters.get("goal")=="availability"
                   and not result.clarification_required and not result.requires_confirmation
                   and set(result.required_tools) <= {"get_today_courses","get_courses_by_date"})
            hits += int(hit)
            completed += 1
            print(i, "hit" if hit else "miss")
    print("classifier",hits,"/",completed)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live",action="store_true",help="Make billable DeepSeek classification requests")
    if parser.parse_args().live:
        asyncio.run(check())
    else:
        parser.print_help()
