"""Pydantic request and response schemas for BriefReady."""

from typing import Literal
from pydantic import BaseModel, Field, field_validator


class AnalyzeRequest(BaseModel):
    """Incoming client project request payload."""

    request_text: str = Field(
        ...,
        description="Raw client project request pasted by the user.",
    )

    @field_validator("request_text")
    @classmethod
    def validate_request_text(cls, value: str) -> str:
        """Ensure request text is non-empty and within reasonable bounds."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Project request cannot be empty.")
        if len(cleaned) < 3:
            raise ValueError("Project request is too short. Please provide at least 3 characters.")
        if len(cleaned) > 10000:
            raise ValueError("Project request exceeds the maximum length of 10,000 characters.")
        return cleaned


class ConfirmedRequirement(BaseModel):
    """An explicitly stated requirement backed by an exact quote."""

    item: str
    evidence: str
    evidence_verified: bool = True


class UnclearRequirement(BaseModel):
    """An ambiguous or vague statement that requires clarification."""

    item: str
    evidence: str
    reason: str
    evidence_verified: bool = True


class MissingDecision(BaseModel):
    """Important project information omitted from the client request."""

    item: str
    reason: str


class DeliverableItem(BaseModel):
    """A deliverable extracted or flagged from the client request."""

    item: str
    status: Literal["confirmed", "suggested", "to_be_confirmed"] = "to_be_confirmed"
    evidence: str = ""
    evidence_verified: bool = False


class ClarificationQuestion(BaseModel):
    """Prioritised question to ask the client."""

    question: str
    priority: Literal["High", "Medium", "Low"] = "Medium"
    example: str = ""


class QuestionAnswerPair(BaseModel):
    """A clarification question paired with the client's answer."""

    question: str
    priority: Literal["High", "Medium", "Low"] = "Medium"
    answer: str = ""


class SynthesizeRequest(BaseModel):
    """Payload to combine original request and client Q&A into a full project brief."""

    original_request: str
    qa_pairs: list[QuestionAnswerPair] = Field(default_factory=list)

    @field_validator("original_request")
    @classmethod
    def validate_original_request(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Original request is too short.")
        if len(cleaned) > 10000:
            raise ValueError("Original request exceeds maximum length.")
        return cleaned


class ProjectBrief(BaseModel):
    """Structured editable project brief."""

    overview: str = "To be confirmed"
    objectives: list[str] = Field(default_factory=list)
    requirements: list[str] = Field(default_factory=list)
    deliverables: list[str] = Field(default_factory=list)
    constraints: list[str] = Field(default_factory=list)
    timeline: str = "To be confirmed"
    responsibilities: list[str] = Field(default_factory=list)
    acceptance_criteria: list[str] = Field(default_factory=list)
    pending_decisions: list[str] = Field(default_factory=list)


class ChecklistItem(BaseModel):
    """Deliverables checklist item distinguishing confirmed vs unresolved items."""

    id: str
    text: str
    status: Literal["confirmed", "to_be_confirmed"] = "to_be_confirmed"
    completed: bool = False


class ValidationWarning(BaseModel):
    """Backend evidence verification warning when AI output lacks valid quotes."""

    section: str
    item: str
    reason: str


class AnalyzeResponse(BaseModel):
    """Complete structured analysis returned to the frontend."""

    original_request: str
    confirmed_requirements: list[ConfirmedRequirement] = Field(default_factory=list)
    unclear_requirements: list[UnclearRequirement] = Field(default_factory=list)
    missing_decisions: list[MissingDecision] = Field(default_factory=list)
    deliverables: list[DeliverableItem] = Field(default_factory=list)
    clarification_questions: list[ClarificationQuestion] = Field(default_factory=list)
    project_brief: ProjectBrief = Field(default_factory=ProjectBrief)
    checklist: list[ChecklistItem] = Field(default_factory=list)
    validation_warnings: list[ValidationWarning] = Field(default_factory=list)


class SynthesizeResponse(BaseModel):
    """Combined project brief and developer checklist generated from request + Q&A."""

    project_brief: ProjectBrief = Field(default_factory=ProjectBrief)
    checklist: list[ChecklistItem] = Field(default_factory=list)
