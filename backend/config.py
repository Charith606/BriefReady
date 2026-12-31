"""Configuration settings for the BriefReady backend."""

from dataclasses import dataclass
import os
from pathlib import Path
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
ENV_PATH = BACKEND_DIR / ".env"

# Load backend/.env if present without overriding existing process env vars.
load_dotenv(dotenv_path=ENV_PATH, override=False)


@dataclass(frozen=True)
class Settings:
    """Application settings loaded from environment variables."""

    nvidia_api_key: str
    nvidia_base_url: str
    nvidia_model: str
    cors_origins: list[str]
    max_request_length: int
    min_request_length: int
    nvidia_timeout_seconds: float

    @property
    def is_ai_configured(self) -> bool:
        """Return True when required NVIDIA NIM settings are present and non-placeholder."""
        placeholders = {
            "",
            "your_nvidia_api_key_here",
            "your_nim_model_id_here",
            "https://your-nim-endpoint.example/v1",
        }
        return (
            self.nvidia_api_key.strip() not in placeholders
            and self.nvidia_base_url.strip() not in placeholders
            and self.nvidia_model.strip() not in placeholders
        )


def get_settings() -> Settings:
    """Read current environment settings safely."""
    raw_origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
    )
    cors_origins = [
        origin.strip().rstrip("/")
        for origin in raw_origins.split(",")
        if origin.strip()
    ]

    return Settings(
        nvidia_api_key=os.getenv("NVIDIA_API_KEY", "").strip(),
        nvidia_base_url=os.getenv("NVIDIA_BASE_URL", "").strip(),
        nvidia_model=os.getenv("NVIDIA_MODEL", "").strip(),
        cors_origins=cors_origins,
        max_request_length=int(os.getenv("MAX_REQUEST_LENGTH", "10000")),
        min_request_length=int(os.getenv("MIN_REQUEST_LENGTH", "3")),
        nvidia_timeout_seconds=float(os.getenv("NVIDIA_TIMEOUT_SECONDS", "75.0")),
    )
