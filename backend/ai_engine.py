"""AI analysis engine, NVIDIA NIM client, and strict evidence validation."""

import asyncio
import json
import logging
import re
from typing import Any

import httpx

from config import Settings
from schemas import (
    AnalyzeResponse,
    ChecklistItem,
    ClarificationQuestion,
    ConfirmedRequirement,
    DeliverableItem,
    MissingDecision,
    ProjectBrief,
    UnclearRequirement,
    ValidationWarning,
)

logger = logging.getLogger("briefready.ai")

SYSTEM_PROMPT = """You are BriefReady, an expert project analyst helping freelancers and small teams turn vague client project requests into accurate, structured project briefs.

You MUST strictly follow these 10 rules:
RULE 1: Only classify something as Confirmed when the original client request explicitly states it.
RULE 2: Every confirmed requirement MUST include an exact verbatim quotation copied character-for-character from the original request in the "evidence" field.
RULE 3: Every unclear requirement MUST include the exact verbatim original phrase that makes it unclear in the "evidence" field, plus a clear "reason" explaining why clarification is needed.
RULE 4: Missing information must NOT be treated as a client decision. List missing details (such as deadline, budget, number of pages, target audience, content ownership, revision limits, hosting, integrations) under "missing_decisions".
RULE 5: Do NOT invent budgets, deadlines, pages, features, technologies, or responsibilities.
RULE 6: Do NOT silently interpret vague expressions (such as "modern", "simple", "attractive", "quickly", "ASAP", "all necessary features"). Flag them under "unclear_requirements".
RULE 7: Generate clarification questions that resolve the important uncertainties and missing decisions.
RULE 8: Prioritise clarification questions based on their importance to project delivery using "High", "Medium", or "Low".
RULE 9: The generated project_brief MUST use confirmed information only. Unresolved information MUST be marked "To be confirmed".
RULE 10: Maintain the original meaning of the client's request.

Return ONLY a valid JSON object (no markdown fences, no commentary) matching this exact structure:
{
  "confirmed_requirements": [
    {
      "item": "Concise requirement statement",
      "evidence": "Exact verbatim substring from the original request"
    }
  ],
  "unclear_requirements": [
    {
      "item": "What is unclear",
      "evidence": "Exact verbatim substring from the original request",
      "reason": "Why clarification is needed"
    }
  ],
  "missing_decisions": [
    {
      "item": "Missing decision topic",
      "reason": "Why it matters for delivery"
    }
  ],
  "deliverables": [
    {
      "item": "Deliverable description",
      "status": "confirmed | suggested | to_be_confirmed",
      "evidence": "Exact verbatim substring if confirmed, otherwise empty string"
    }
  ],
  "clarification_questions": [
    {
      "question": "Specific question to ask the client",
      "priority": "High | Medium | Low",
      "example": "Concrete example answer tailored to this client's request (e.g. 'Launch in 4 weeks with 5 pages: Home, Shop, Product, Cart, Contact')"
    }
  ],
  "project_brief": {
    "overview": "Brief overview using only confirmed facts or 'To be confirmed'",
    "objectives": ["Confirmed objective or 'To be confirmed'"],
    "requirements": ["Confirmed requirement only"],
    "deliverables": ["Confirmed deliverable or 'To be confirmed'"],
    "constraints": ["Confirmed constraint or 'To be confirmed'"],
    "timeline": "Confirmed timeline or 'To be confirmed'",
    "responsibilities": ["Confirmed responsibility or 'To be confirmed'"],
    "acceptance_criteria": ["Confirmed criteria or 'To be confirmed'"],
    "pending_decisions": ["Unresolved decision requiring client confirmation"]
  },
  "checklist": [
    {
      "text": "Checklist item",
      "status": "confirmed | to_be_confirmed"
    }
  ]
}"""


SYNTHESIZE_SYSTEM_PROMPT = """You are BriefReady, an expert project analyst helping turn a client's initial request AND their clarification answers into a complete, accurate, client-perspective Project Brief and Developer Checklist.

Rules:
1. Combine the original client request with all answered clarification questions into a clear, cohesive, developer-ready Project Brief written from the client's perspective.
2. Only include facts explicitly stated in the original request or in the client's answers.
3. For any field or decision where the client left the question unanswered or gave no information, keep it as "To be confirmed" (or list it under "pending_decisions"). Do NOT invent unstated facts.
4. Generate a thorough, actionable Developer Checklist (`checklist`) covering confirmed deliverables/tasks (`status: "confirmed"`) and any remaining unresolved items (`status: "to_be_confirmed"`).

Return ONLY a valid JSON object (no markdown fences, no commentary) matching this exact structure:
{
  "project_brief": {
    "overview": "Clear, cohesive project overview combining request and answers",
    "objectives": ["Objective 1", "Objective 2"],
    "requirements": ["Confirmed requirement 1", "Confirmed requirement 2"],
    "deliverables": ["Concrete deliverable 1", "Concrete deliverable 2"],
    "constraints": ["Budget/tech/design constraint or 'To be confirmed'"],
    "timeline": "Confirmed timeline/launch target or 'To be confirmed'",
    "responsibilities": ["Client/developer responsibility or 'To be confirmed'"],
    "acceptance_criteria": ["Definition of done / acceptance criteria or 'To be confirmed'"],
    "pending_decisions": ["Any remaining unanswered decision or 'None — all key decisions confirmed'"]
  },
  "checklist": [
    {
      "text": "Actionable developer checklist item",
      "status": "confirmed | to_be_confirmed"
    }
  ]
}"""


class AIConfigurationError(Exception):
    """Raised when NVIDIA NIM environment configuration is missing."""


class AIServiceError(Exception):
    """Raised when the NVIDIA NIM API request fails or times out."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class AIResponseParseError(Exception):
    """Raised when the AI response is not valid JSON or cannot be parsed."""


def _normalize_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _strip_wrapping_quotes(quote: str) -> str:
    """Strip a single pair of matching outer quotes if the model added them around an excerpt."""
    cleaned = quote.strip()
    pairs = [('"', '"'), ("'", "'"), ("\u201c", "\u201d"), ("\u2018", "\u2019")]
    if len(cleaned) >= 2:
        for left, right in pairs:
            if cleaned.startswith(left) and cleaned.endswith(right):
                return cleaned[1:-1].strip()
    return cleaned


def verify_quote_in_request(quote: str, original_request: str) -> bool:
    """Return True if quote is non-empty and appears in original_request."""
    cleaned_quote = quote.strip()
    if not cleaned_quote:
        return False
    for candidate in (cleaned_quote, _strip_wrapping_quotes(cleaned_quote)):
        if not candidate:
            continue
        if candidate in original_request:
            return True
        normalized_quote = _normalize_whitespace(candidate).lower()
        normalized_request = _normalize_whitespace(original_request).lower()
        if bool(normalized_quote) and normalized_quote in normalized_request:
            return True
    return False


def extract_json_from_text(raw_text: str) -> dict[str, Any]:
    """Parse a JSON object from raw AI text, stripping optional markdown fences."""
    if not raw_text or not raw_text.strip():
        raise AIResponseParseError("AI returned an empty response.")

    text = raw_text.strip()

    # Strip ```json ... ``` or ``` ... ``` fences if present.
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text, re.IGNORECASE)
    if fence_match:
        text = fence_match.group(1).strip()

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    # Fallback: locate outermost JSON object braces.
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        candidate = text[start : end + 1]
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            raise AIResponseParseError("AI response contained malformed JSON.") from exc

    raise AIResponseParseError("AI response did not contain a valid JSON object.")


def _as_str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    result: list[str] = []
    for entry in value:
        if isinstance(entry, str) and entry.strip():
            result.append(entry.strip())
        elif isinstance(entry, dict):
            text = entry.get("item") or entry.get("text") or entry.get("name")
            if isinstance(text, str) and text.strip():
                result.append(text.strip())
    return result


def _normalize_priority(value: Any) -> str:
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered == "high":
            return "High"
        if lowered == "low":
            return "Low"
    return "Medium"


def validate_and_normalize_analysis(raw_data: dict[str, Any], original_request: str) -> AnalyzeResponse:
    """Validate AI JSON output and verify all evidence quotations against original_request."""
    warnings: list[ValidationWarning] = []

    confirmed_list: list[ConfirmedRequirement] = []
    for entry in raw_data.get("confirmed_requirements") or []:
        if not isinstance(entry, dict):
            continue
        item = str(entry.get("item", "")).strip()
        evidence = str(entry.get("evidence", "")).strip()
        if not item:
            continue
        if verify_quote_in_request(evidence, original_request):
            display_evidence = (
                evidence if evidence in original_request else _strip_wrapping_quotes(evidence)
            )
            confirmed_list.append(
                ConfirmedRequirement(item=item, evidence=display_evidence, evidence_verified=True)
            )
        else:
            warnings.append(
                ValidationWarning(
                    section="confirmed_requirements",
                    item=item,
                    reason=(
                        "Removed from confirmed requirements because the supporting quotation "
                        "was not found in the original request."
                    ),
                )
            )

    unclear_list: list[UnclearRequirement] = []
    for entry in raw_data.get("unclear_requirements") or []:
        if not isinstance(entry, dict):
            continue
        item = str(entry.get("item", "")).strip()
        evidence = str(entry.get("evidence", "")).strip()
        reason = str(entry.get("reason", "")).strip() or "Requires client clarification."
        if not item:
            continue
        verified = verify_quote_in_request(evidence, original_request)
        if not verified:
            warnings.append(
                ValidationWarning(
                    section="unclear_requirements",
                    item=item,
                    reason="Supporting phrase was not found verbatim in the original request.",
                )
            )
        display_evidence = (
            (evidence if evidence in original_request else _strip_wrapping_quotes(evidence))
            if verified
            else ""
        )
        unclear_list.append(
            UnclearRequirement(
                item=item,
                evidence=display_evidence,
                reason=reason,
                evidence_verified=verified,
            )
        )

    missing_list: list[MissingDecision] = []
    for entry in raw_data.get("missing_decisions") or []:
        if isinstance(entry, str) and entry.strip():
            missing_list.append(
                MissingDecision(item=entry.strip(), reason="Important project detail not specified.")
            )
        elif isinstance(entry, dict):
            item = str(entry.get("item", "")).strip()
            reason = str(entry.get("reason", "")).strip() or "Important project detail not specified."
            if item:
                missing_list.append(MissingDecision(item=item, reason=reason))

    deliverables_list: list[DeliverableItem] = []
    for entry in raw_data.get("deliverables") or []:
        if isinstance(entry, str) and entry.strip():
            deliverables_list.append(
                DeliverableItem(
                    item=entry.strip(),
                    status="to_be_confirmed",
                    evidence="",
                    evidence_verified=False,
                )
            )
        elif isinstance(entry, dict):
            item = str(entry.get("item") or entry.get("name") or "").strip()
            if not item:
                continue
            raw_status = str(entry.get("status", "to_be_confirmed")).strip().lower()
            evidence = str(entry.get("evidence", "")).strip()
            verified = verify_quote_in_request(evidence, original_request) if evidence else False

            if raw_status == "confirmed" and not verified:
                warnings.append(
                    ValidationWarning(
                        section="deliverables",
                        item=item,
                        reason=(
                            "Downgraded deliverable from confirmed to suggested because no "
                            "supporting quotation was verified in the original request."
                        ),
                    )
                )
                status = "suggested"
            elif raw_status in {"confirmed", "suggested", "to_be_confirmed"}:
                status = raw_status
            else:
                status = "to_be_confirmed"

            deliverables_list.append(
                DeliverableItem(
                    item=item,
                    status=status,  # type: ignore[arg-type]
                    evidence=evidence if verified else "",
                    evidence_verified=verified,
                )
            )

    questions_list: list[ClarificationQuestion] = []
    for entry in raw_data.get("clarification_questions") or []:
        if isinstance(entry, str) and entry.strip():
            questions_list.append(ClarificationQuestion(question=entry.strip(), priority="Medium", example=""))
        elif isinstance(entry, dict):
            question = str(entry.get("question", "")).strip()
            if question:
                questions_list.append(
                    ClarificationQuestion(
                        question=question,
                        priority=_normalize_priority(entry.get("priority")),  # type: ignore[arg-type]
                        example=str(entry.get("example", "")).strip(),
                    )
                )

    priority_order = {"High": 0, "Medium": 1, "Low": 2}
    questions_list.sort(key=lambda q: priority_order.get(q.priority, 1))

    raw_brief = raw_data.get("project_brief")
    if not isinstance(raw_brief, dict):
        raw_brief = {}

    def _clean_brief_list(items: list[str]) -> list[str]:
        non_tbc = [x for x in items if x.lower() != "to be confirmed"]
        return non_tbc if non_tbc else (["To be confirmed"] if items else [])

    brief_requirements = _clean_brief_list(_as_str_list(raw_brief.get("requirements")))
    if (not brief_requirements or brief_requirements == ["To be confirmed"]) and confirmed_list:
        brief_requirements = [c.item for c in confirmed_list]
    elif warnings:
        # Remove any rejected confirmed items from brief_requirements if they leaked in.
        rejected_items = {
            w.item.lower() for w in warnings if w.section == "confirmed_requirements"
        }
        brief_requirements = [
            req for req in brief_requirements if req.lower() not in rejected_items
        ] or ["To be confirmed"]

    brief_deliverables = _clean_brief_list(_as_str_list(raw_brief.get("deliverables")))
    if not brief_deliverables or brief_deliverables == ["To be confirmed"]:
        confirmed_delivs = [d.item for d in deliverables_list if d.status == "confirmed"]
        brief_deliverables = confirmed_delivs if confirmed_delivs else ["To be confirmed"]

    brief_pending = _clean_brief_list(_as_str_list(raw_brief.get("pending_decisions")))
    if (not brief_pending or brief_pending == ["To be confirmed"]) and missing_list:
        brief_pending = [m.item for m in missing_list]

    project_brief = ProjectBrief(
        overview=str(raw_brief.get("overview", "")).strip() or "To be confirmed",
        objectives=_clean_brief_list(_as_str_list(raw_brief.get("objectives"))) or ["To be confirmed"],
        requirements=brief_requirements or ["To be confirmed"],
        deliverables=brief_deliverables,
        constraints=_clean_brief_list(_as_str_list(raw_brief.get("constraints"))) or ["To be confirmed"],
        timeline=str(raw_brief.get("timeline", "")).strip() or "To be confirmed",
        responsibilities=_clean_brief_list(_as_str_list(raw_brief.get("responsibilities"))) or ["To be confirmed"],
        acceptance_criteria=_clean_brief_list(_as_str_list(raw_brief.get("acceptance_criteria"))) or ["To be confirmed"],
        pending_decisions=brief_pending or ["To be confirmed"],
    )

    checklist: list[ChecklistItem] = []
    has_confirmed_basis = bool(confirmed_list) or any(
        d.status == "confirmed" for d in deliverables_list
    )
    for idx, entry in enumerate(raw_data.get("checklist") or [], start=1):
        if isinstance(entry, str) and entry.strip():
            checklist.append(
                ChecklistItem(
                    id=f"chk-{idx}",
                    text=entry.strip(),
                    status="to_be_confirmed",
                    completed=False,
                )
            )
        elif isinstance(entry, dict):
            text = str(entry.get("text") or entry.get("item") or "").strip()
            if not text:
                continue
            raw_status = str(entry.get("status", "to_be_confirmed")).strip().lower()
            status = (
                "confirmed"
                if raw_status == "confirmed" and has_confirmed_basis
                else "to_be_confirmed"
            )
            checklist.append(
                ChecklistItem(
                    id=f"chk-{idx}",
                    text=text,
                    status=status,  # type: ignore[arg-type]
                    completed=False,
                )
            )

    if not checklist:
        idx = 1
        for d in deliverables_list:
            checklist.append(
                ChecklistItem(
                    id=f"chk-{idx}",
                    text=d.item,
                    status="confirmed" if d.status == "confirmed" else "to_be_confirmed",
                    completed=False,
                )
            )
            idx += 1
        for m in missing_list:
            checklist.append(
                ChecklistItem(
                    id=f"chk-{idx}",
                    text=f"Confirm: {m.item}",
                    status="to_be_confirmed",
                    completed=False,
                )
            )
            idx += 1

    return AnalyzeResponse(
        original_request=original_request,
        confirmed_requirements=confirmed_list,
        unclear_requirements=unclear_list,
        missing_decisions=missing_list,
        deliverables=deliverables_list,
        clarification_questions=questions_list,
        project_brief=project_brief,
        checklist=checklist,
        validation_warnings=warnings,
    )


def validate_and_normalize_synthesis(raw_data: dict[str, Any]) -> tuple[ProjectBrief, list[ChecklistItem]]:
    """Normalize the synthesized ProjectBrief and Checklist from AI output."""
    raw_brief = raw_data.get("project_brief")
    if not isinstance(raw_brief, dict):
        raw_brief = {}

    def _clean_list(items: list[str]) -> list[str]:
        non_tbc = [x for x in items if x.lower() != "to be confirmed"]
        return non_tbc if non_tbc else ["To be confirmed"]

    project_brief = ProjectBrief(
        overview=str(raw_brief.get("overview", "")).strip() or "To be confirmed",
        objectives=_clean_list(_as_str_list(raw_brief.get("objectives"))),
        requirements=_clean_list(_as_str_list(raw_brief.get("requirements"))),
        deliverables=_clean_list(_as_str_list(raw_brief.get("deliverables"))),
        constraints=_clean_list(_as_str_list(raw_brief.get("constraints"))),
        timeline=str(raw_brief.get("timeline", "")).strip() or "To be confirmed",
        responsibilities=_clean_list(_as_str_list(raw_brief.get("responsibilities"))),
        acceptance_criteria=_clean_list(_as_str_list(raw_brief.get("acceptance_criteria"))),
        pending_decisions=_clean_list(_as_str_list(raw_brief.get("pending_decisions"))),
    )

    checklist: list[ChecklistItem] = []
    for idx, entry in enumerate(raw_data.get("checklist") or [], start=1):
        if isinstance(entry, str) and entry.strip():
            checklist.append(
                ChecklistItem(
                    id=f"chk-{idx}",
                    text=entry.strip(),
                    status="confirmed",
                    completed=False,
                )
            )
        elif isinstance(entry, dict):
            text = str(entry.get("text") or entry.get("item") or "").strip()
            if not text:
                continue
            raw_status = str(entry.get("status", "confirmed")).strip().lower()
            status = "confirmed" if raw_status == "confirmed" else "to_be_confirmed"
            checklist.append(
                ChecklistItem(
                    id=f"chk-{idx}",
                    text=text,
                    status=status,  # type: ignore[arg-type]
                    completed=False,
                )
            )

    if not checklist:
        for idx, d in enumerate(project_brief.deliverables, start=1):
            if d.lower() != "to be confirmed":
                checklist.append(
                    ChecklistItem(id=f"chk-{idx}", text=d, status="confirmed", completed=False)
                )

    return project_brief, checklist


async def _call_chat_completions(
    system_prompt: str,
    user_prompt: str,
    settings: Settings,
) -> dict[str, Any]:
    """Call the configured OpenAI-compatible chat completions endpoint with retries."""
    if not settings.is_ai_configured:
        raise AIConfigurationError(
            "AI API is not configured. Set NVIDIA_API_KEY, NVIDIA_BASE_URL, and "
            "NVIDIA_MODEL in backend/.env."
        )

    endpoint = f"{settings.nvidia_base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.nvidia_api_key}",
        "Content-Type": "application/json",
    }
    payload: dict[str, Any] = {
        "model": settings.nvidia_model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.1,
        "max_tokens": 4096,
        "response_format": {"type": "json_object"},
    }
    if "nvidia" in settings.nvidia_base_url.lower():
        payload["chat_template_kwargs"] = {"enable_thinking": False}

    timeout = httpx.Timeout(settings.nvidia_timeout_seconds, connect=15.0)
    max_attempts = 2
    last_parse_error: AIResponseParseError | None = None

    for attempt in range(1, max_attempts + 1):
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.post(endpoint, headers=headers, json=payload)
        except httpx.TimeoutException as exc:
            logger.warning(
                "AI request timed out after %.1fs (attempt %d/%d)",
                settings.nvidia_timeout_seconds,
                attempt,
                max_attempts,
            )
            if attempt < max_attempts:
                await asyncio.sleep(1.0)
                continue
            raise AIServiceError("AI analysis timed out. Please try again.", status_code=504) from exc
        except httpx.RequestError as exc:
            logger.warning(
                "AI network error: %s (attempt %d/%d)",
                type(exc).__name__,
                attempt,
                max_attempts,
            )
            if attempt < max_attempts:
                await asyncio.sleep(1.0)
                continue
            raise AIServiceError("Unable to reach the AI service. Please try again.", status_code=502) from exc

        if response.status_code in {502, 503, 504} and attempt < max_attempts:
            logger.warning(
                "AI returned HTTP %d on attempt %d/%d; retrying...",
                response.status_code,
                attempt,
                max_attempts,
            )
            await asyncio.sleep(1.0)
            continue

        if response.status_code >= 400:
            logger.warning("AI returned HTTP %d: %s", response.status_code, response.text[:200])
            raise AIServiceError(
                f"AI service returned an error (HTTP {response.status_code}).",
                status_code=502,
            )

        try:
            body = response.json()
            choice = body["choices"][0]
            content = choice["message"]["content"]
            finish_reason = choice.get("finish_reason")
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            last_parse_error = AIResponseParseError("Unexpected response structure from AI service.")
            logger.warning("AI unexpected structure on attempt %d/%d", attempt, max_attempts)
            if attempt < max_attempts:
                await asyncio.sleep(1.0)
                continue
            raise last_parse_error from exc

        try:
            return extract_json_from_text(content)
        except AIResponseParseError as exc:
            last_parse_error = exc
            logger.warning(
                "AI JSON parse failed (attempt %d/%d, finish_reason=%s, content_len=%d): %s",
                attempt,
                max_attempts,
                finish_reason,
                len(content or ""),
                exc,
            )
            if attempt < max_attempts:
                await asyncio.sleep(1.0)
                continue
            raise

    if last_parse_error is not None:
        raise last_parse_error
    raise AIResponseParseError("AI service returned no parseable response.")


async def call_nvidia_nim(request_text: str, settings: Settings) -> dict[str, Any]:
    """Call the configured AI endpoint to analyze a client project request."""
    return await _call_chat_completions(
        SYSTEM_PROMPT,
        f"Analyse this client project request:\n\n{request_text}",
        settings,
    )


async def call_synthesize_brief(
    original_request: str,
    qa_pairs: list[dict[str, str]],
    settings: Settings,
) -> dict[str, Any]:
    """Call the configured AI endpoint to combine original request and client Q&A into a brief."""
    qa_lines = []
    for idx, item in enumerate(qa_pairs, start=1):
        q = item.get("question", "").strip()
        a = item.get("answer", "").strip() or "Unanswered (To be confirmed)"
        p = item.get("priority", "Medium")
        qa_lines.append(f"{idx}. [{p}] Q: {q}\n   Client Answer: {a}")
    qa_block = "\n".join(qa_lines) if qa_lines else "No clarification questions answered."

    user_prompt = (
        f"Original Client Request:\n\"\"\"{original_request}\"\"\"\n\n"
        f"Client Clarification Questions & Answers:\n{qa_block}\n\n"
        "Combine these into the complete, client-perspective Project Brief and Developer Checklist."
    )
    return await _call_chat_completions(SYNTHESIZE_SYSTEM_PROMPT, user_prompt, settings)
