"""Environment and mounted-secret configuration for the Agent service."""
import os
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import AnyHttpUrl, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


DEEPSEEK_FLASH = "deepseek-flash"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AUST_AGENT_", env_file=Path(__file__).resolve().parents[1] / ".env", extra="ignore",
                                      env_ignore_empty=True, hide_input_in_errors=True)
    environment: Literal["development", "production"] = "development"
    java_base_url: AnyHttpUrl
    java_timeout: float = Field(default=2.0, gt=0, le=10)
    java_attempts: int = Field(default=2, ge=1, le=3)
    chat_timeout: float = Field(default=35.0, gt=0, le=60)
    llm_timeout: float = Field(default=15.0, gt=0, le=30)
    llm_provider: Literal["disabled", "dashscope", "openai", "deepseek"] = "disabled"
    llm_model: str | None = None
    llm_routing_model: str | None = Field(default=None, pattern=r"^\S+$", max_length=160)
    llm_base_url: AnyHttpUrl | None = None
    llm_api_key: SecretStr | None = None
    deepseek_key: SecretStr | None = Field(default=None, validation_alias="DEEPSEEK_API_KEY")
    deepseek_model: str = Field(default=DEEPSEEK_FLASH, validation_alias="DEEPSEEK_MODEL")
    deepseek_url: AnyHttpUrl | None = Field(default=None, validation_alias="DEEPSEEK_BASE_URL")
    llm_max_output_tokens: int = Field(default=1024, ge=32, le=2048)
    llm_max_input_chars: int = Field(default=24000, ge=4000, le=100000)
    llm_concurrency: int = Field(default=2, ge=1, le=12)
    llm_daily_calls: int = Field(default=200, ge=1, le=10000)
    llm_turn_calls: int = Field(default=2, ge=1, le=16)
    timezone: str = "Asia/Shanghai"
    redis_url: SecretStr | None = None
    vision_provider: Literal["auto", "disabled", "compatible"] = "auto"
    vision_base_url: AnyHttpUrl | None = None
    vision_model: str | None = None
    vision_api_key: SecretStr | None = None
    vision_timeout: float = Field(default=20, gt=0, le=45)
    conversation_ttl: int = Field(default=900, ge=60, le=86400)
    course_task_ttl: int = Field(default=86400, ge=60, le=604800)
    leave_task_ttl: int = Field(default=1800, ge=60, le=604800)
    public_tools_enabled: bool = True
    web_search_api_key: SecretStr | None = None

    @model_validator(mode="after")
    def validate_endpoints(self):
        """Validate trusted HTTP base URLs, the zone, and active model configuration."""
        if self.llm_provider == "deepseek" or (self.deepseek_key and "llm_provider" not in self.model_fields_set):
            self.llm_provider = "deepseek"
            self.llm_model = self.llm_model or self.deepseek_model
            self.llm_base_url = self.llm_base_url or self.deepseek_url
        ZoneInfo(self.timezone)
        for url in (self.java_base_url, self.llm_base_url, self.vision_base_url):
            if url and (url.username is not None or url.password is not None or url.query or url.fragment):
                raise ValueError("Base URLs must not contain credentials, query or fragment")
        if self.llm_base_url and self.llm_base_url.scheme != "https":
            raise ValueError("Model endpoint requires HTTPS")
        vision = (self.vision_base_url, self.vision_model, self.vision_api_key)
        if (self.vision_provider == "compatible" or any(vision) and self.vision_provider != "disabled") and (
                not all(vision) or self.vision_base_url.scheme != "https"):
            raise ValueError("Vision requires a model, API key and HTTPS base URL")
        if self.environment == "production" and self.llm_provider == "disabled":
            raise ValueError("Production requires an explicit model provider")
        if self.llm_provider != "disabled":
            key = self.model_key()
            if not self.llm_model or not self.llm_model.strip() or not key or any(not 33 <= ord(c) <= 126 for c in key):
                raise ValueError("Set the model name and a single valid API key in the server environment or secret file")
        return self

    def model_key(self) -> str:
        """Resolve the Agent key or the configured provider's existing environment variable."""
        if self.llm_provider == "deepseek" and self.deepseek_key:
            return self.deepseek_key.get_secret_value().strip()
        if self.llm_api_key:
            return self.llm_api_key.get_secret_value().strip()
        if self.llm_provider == "deepseek":
            return ""
        var = "DASHSCOPE_API_KEY" if self.llm_provider == "dashscope" else "OPENAI_API_KEY"
        return os.environ.get(var, "").strip()
