"""FastAPI entrypoint for the BriefReady backend."""

import logging
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware

from ai_engine import (
    AIConfigurationError,
    AIResponseParseError,
    AIServiceError,
    call_nvidia_nim,
    call_synthesize_brief,
    validate_and_normalize_analysis,
    validate_and_normalize_synthesis,
)
from config import get_settings
from schemas import AnalyzeRequest, AnalyzeResponse, SynthesizeRequest, SynthesizeResponse

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("briefready.api")

settings = get_settings()

app = FastAPI(
    title="BriefReady API",
    description="Backend service for the BriefReady project brief generator.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def add_security_headers(request, call_next):
    """Attach standard security headers to every API response."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.get("/", response_model=None)
def read_root() -> dict[str, str]:
    """Return a welcome message for BriefReady."""
    return {"message": "Welcome to BriefReady!"}


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> Response:
    """Return empty 204 response to avoid noisy browser favicon 404 logs."""
    return Response(status_code=204)


@app.get("/api/health", response_model=None)
def read_health() -> dict[str, object]:
    """Report that the backend is running and whether AI configuration is present."""
    current_settings = get_settings()
    return {
        "status": "ok",
        "message": "BriefReady backend is running",
        "ai_configured": current_settings.is_ai_configured,
    }


@app.post("/api/analyze", response_model=AnalyzeResponse)
async def analyze_request(payload: AnalyzeRequest) -> AnalyzeResponse:
    """Analyse a client project request via NVIDIA NIM and validate all evidence."""
    current_settings = get_settings()
    logger.info("Received analysis request (length=%d chars)", len(payload.request_text))

    try:
        raw_analysis = await call_nvidia_nim(payload.request_text, current_settings)
        validated = validate_and_normalize_analysis(raw_analysis, payload.request_text)
    except AIConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except AIResponseParseError as exc:
        logger.warning("Returning 502 due to AI response parse error: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="The AI service returned an unreadable response. Please try again.",
        ) from exc

    logger.info(
        "Analysis complete: confirmed=%d unclear=%d missing=%d warnings=%d",
        len(validated.confirmed_requirements),
        len(validated.unclear_requirements),
        len(validated.missing_decisions),
        len(validated.validation_warnings),
    )
    return validated


@app.post("/api/synthesize", response_model=SynthesizeResponse)
async def synthesize_brief(payload: SynthesizeRequest) -> SynthesizeResponse:
    """Combine original client request and Q&A answers into a complete Project Brief."""
    current_settings = get_settings()
    qa_dicts = [pair.model_dump() for pair in payload.qa_pairs]
    logger.info("Synthesizing brief with %d Q&A pairs", len(qa_dicts))

    try:
        raw_synthesis = await call_synthesize_brief(
            payload.original_request, qa_dicts, current_settings
        )
        brief, checklist = validate_and_normalize_synthesis(raw_synthesis)
    except AIConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except AIResponseParseError as exc:
        logger.warning("Returning 502 due to AI synthesis parse error: %s", exc)
        raise HTTPException(
            status_code=502,
            detail="The AI service returned an unreadable response. Please try again.",
        ) from exc

    return SynthesizeResponse(project_brief=brief, checklist=checklist)
