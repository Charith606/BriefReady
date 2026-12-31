/**
 * Format an editable project brief into clean Markdown/text for clipboard copying.
 */
export function formatBriefForCopy(brief, originalRequest = "") {
  const formatList = (items) => {
    const cleaned = Array.isArray(items)
      ? items.map((item) => String(item).trim()).filter(Boolean)
      : [];
    return cleaned.length > 0
      ? cleaned.map((item) => `- ${item}`).join("\n")
      : "- To be confirmed";
  };

  const sections = [
    "# PROJECT BRIEF",
    "",
    "## Project Overview",
    brief.overview || "To be confirmed",
    "",
    "## Project Objectives",
    formatList(brief.objectives),
    "",
    "## Confirmed Requirements",
    formatList(brief.requirements),
    "",
    "## Deliverables",
    formatList(brief.deliverables),
    "",
    "## Constraints",
    formatList(brief.constraints),
    "",
    "## Timeline",
    brief.timeline || "To be confirmed",
    "",
    "## Responsibilities",
    formatList(brief.responsibilities),
    "",
    "## Acceptance Criteria",
    formatList(brief.acceptance_criteria),
    "",
    "## Items Requiring Confirmation",
    formatList(brief.pending_decisions),
  ];

  if (originalRequest && originalRequest.trim()) {
    sections.push(
      "",
      "## Client's Original Request (Direct Quotes)",
      `> ${originalRequest.trim()}`
    );
  }

  return sections.join("\n");
}

/**
 * Format the deliverables checklist for clipboard copying.
 */
export function formatChecklistForCopy(checklist) {
  if (!checklist || checklist.length === 0) {
    return "No checklist items.";
  }
  return checklist
    .map((item) => {
      const box = item.completed ? "[x]" : "[ ]";
      const label = item.status === "confirmed" ? "Confirmed" : "To be confirmed";
      return `${box} ${item.text} (${label})`;
    })
    .join("\n");
}

/**
 * Format all clarification questions for clipboard copying.
 */
export function formatQuestionsForCopy(questions, questionAnswers = null) {
  if (!questions || questions.length === 0) {
    return "No clarification questions.";
  }
  return questions
    .map((q, idx) => {
      const answer = questionAnswers?.[idx] ? String(questionAnswers[idx]).trim() : "";
      const base = `${idx + 1}. [${q.priority}] ${q.question}`;
      return answer ? `${base}\n   Answer: ${answer}` : base;
    })
    .join("\n");
}

/**
 * Format the entire analysis (requirements, gaps, deliverables, questions, brief, checklist).
 */
export function formatFullAnalysisForCopy(
  analysis,
  editableBrief,
  checklist,
  questionAnswers = null
) {
  if (!analysis) return "";

  const confirmed =
    analysis.confirmed_requirements?.length > 0
      ? analysis.confirmed_requirements
          .map((r) => `- ${r.item} (Quote: "${r.evidence}")`)
          .join("\n")
      : "- None";

  const unclear =
    analysis.unclear_requirements?.length > 0
      ? analysis.unclear_requirements
          .map((r) => `- ${r.item}${r.evidence ? ` (Quote: "${r.evidence}")` : ""}: ${r.reason}`)
          .join("\n")
      : "- None";

  const missing =
    analysis.missing_decisions?.length > 0
      ? analysis.missing_decisions.map((m) => `- ${m.item}: ${m.reason}`).join("\n")
      : "- None";

  const deliverables =
    analysis.deliverables?.length > 0
      ? analysis.deliverables
          .map((d) => `- [${d.status.replaceAll("_", " ")}] ${d.item}`)
          .join("\n")
      : "- None";

  return [
    "# BRIEFREADY FULL ANALYSIS",
    "",
    "## Original Request",
    analysis.original_request,
    "",
    "## Confirmed Requirements",
    confirmed,
    "",
    "## Unclear Requirements",
    unclear,
    "",
    "## Missing Decisions",
    missing,
    "",
    "## Deliverables",
    deliverables,
    "",
    "## Clarification Questions",
    formatQuestionsForCopy(analysis.clarification_questions, questionAnswers),
    "",
    formatBriefForCopy(editableBrief || analysis.project_brief),
    "",
    "## Checklist",
    formatChecklistForCopy(checklist),
  ].join("\n");
}
