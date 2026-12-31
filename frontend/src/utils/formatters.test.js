import test from "node:test";
import assert from "node:assert/strict";
import {
  formatBriefForCopy,
  formatChecklistForCopy,
  formatFullAnalysisForCopy,
  formatQuestionsForCopy,
} from "./formatters.js";

test("formatBriefForCopy preserves edited fields and defaults unresolved values", () => {
  const brief = {
    overview: "Custom edited overview",
    objectives: ["Launch online store"],
    requirements: ["Website for clothing business"],
    deliverables: ["To be confirmed"],
    constraints: [],
    timeline: "To be confirmed",
    responsibilities: ["To be confirmed"],
    acceptance_criteria: ["To be confirmed"],
    pending_decisions: ["Budget"],
  };

  const output = formatBriefForCopy(brief);
  assert.match(output, /Custom edited overview/);
  assert.match(output, /- Launch online store/);
  assert.match(output, /## Timeline\nTo be confirmed/);
  assert.match(output, /- Budget/);
});

test("formatChecklistForCopy distinguishes confirmed and unresolved items", () => {
  const checklist = [
    { id: "1", text: "Portfolio website", status: "confirmed", completed: true },
    { id: "2", text: "Confirm: Budget", status: "to_be_confirmed", completed: false },
  ];
  const output = formatChecklistForCopy(checklist);
  assert.equal(
    output,
    "[x] Portfolio website (Confirmed)\n[ ] Confirm: Budget (To be confirmed)"
  );
});

test("formatQuestionsForCopy numbers and includes priorities", () => {
  const questions = [
    { question: "What is your budget?", priority: "High" },
    { question: "Do you have brand colors?", priority: "Low" },
  ];
  const output = formatQuestionsForCopy(questions);
  assert.equal(
    output,
    "1. [High] What is your budget?\n2. [Low] Do you have brand colors?"
  );
});

test("formatFullAnalysisForCopy includes all sections", () => {
  const analysis = {
    original_request: "Build a website.",
    confirmed_requirements: [{ item: "Website", evidence: "website" }],
    unclear_requirements: [],
    missing_decisions: [{ item: "Budget", reason: "Not provided" }],
    deliverables: [{ item: "Website", status: "confirmed" }],
    clarification_questions: [{ question: "What is the budget?", priority: "High" }],
    project_brief: { overview: "Website", timeline: "To be confirmed" },
  };
  const output = formatFullAnalysisForCopy(
    analysis,
    analysis.project_brief,
    [],
    { 0: "50,000 INR" }
  );
  assert.match(output, /# BRIEFREADY FULL ANALYSIS/);
  assert.match(output, /Quote: "website"/);
  assert.match(output, /What is the budget\?/);
  assert.match(output, /Answer: 50,000 INR/);
});

test("formatQuestionsForCopy appends client answers when provided", () => {
  const questions = [
    { question: "What is your target launch date?", priority: "High" },
    { question: "Do you have brand colors?", priority: "Low" },
  ];
  const output = formatQuestionsForCopy(questions, { 0: "20 January" });
  assert.equal(
    output,
    "1. [High] What is your target launch date?\n   Answer: 20 January\n2. [Low] Do you have brand colors?"
  );
});
