import { useEffect, useState } from "react";
import {
  formatBriefForCopy,
  formatChecklistForCopy,
  formatFullAnalysisForCopy,
  formatQuestionsForCopy,
} from "./utils/formatters";
import { downloadBriefPdf } from "./utils/pdfExport";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const MAX_CHARS = 10000;
const STORAGE_KEY = "briefready_session_v1";
const SAMPLE_REQUEST =
  "Build a modern website for my clothing business quickly. It should have all necessary features and look attractive.";

function isValidAnalysisShape(data) {
  return Boolean(
    data &&
      typeof data === "object" &&
      typeof data.original_request === "string" &&
      Array.isArray(data.confirmed_requirements) &&
      Array.isArray(data.unclear_requirements) &&
      Array.isArray(data.missing_decisions) &&
      Array.isArray(data.deliverables) &&
      Array.isArray(data.clarification_questions) &&
      data.project_brief &&
      typeof data.project_brief === "object"
  );
}

function loadSavedSession() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const validAnalysis = isValidAnalysisShape(parsed.analysis) ? parsed.analysis : null;
    return {
      requestText: typeof parsed.requestText === "string" ? parsed.requestText : "",
      analysis: validAnalysis,
      editableBrief:
        validAnalysis && parsed.editableBrief && typeof parsed.editableBrief === "object"
          ? parsed.editableBrief
          : validAnalysis
            ? validAnalysis.project_brief
            : null,
      checklist:
        validAnalysis && Array.isArray(parsed.checklist)
          ? parsed.checklist.filter(
              (item) => item && typeof item === "object" && typeof item.text === "string"
            )
          : [],
      questionAnswers:
        parsed.questionAnswers && typeof parsed.questionAnswers === "object"
          ? parsed.questionAnswers
          : {},
    };
  } catch {
    return null;
  }
}

function toLines(arr) {
  return Array.isArray(arr) ? arr.join("\n") : "";
}

function fromLines(text) {
  return text.split("\n");
}

export default function App() {
  const [savedSession] = useState(() => loadSavedSession());
  const [requestText, setRequestText] = useState(() => savedSession?.requestText || "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [health, setHealth] = useState({ status: "checking", aiConfigured: null });
  const [analysis, setAnalysis] = useState(() => savedSession?.analysis || null);
  const [editableBrief, setEditableBrief] = useState(() => savedSession?.editableBrief || null);
  const [checklist, setChecklist] = useState(() =>
    Array.isArray(savedSession?.checklist) ? savedSession.checklist : []
  );
  const [questionAnswers, setQuestionAnswers] = useState(
    () => savedSession?.questionAnswers || {}
  );
  const [answersAppliedMsg, setAnswersAppliedMsg] = useState("");
  const [newChecklistText, setNewChecklistText] = useState("");
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          requestText,
          analysis,
          editableBrief,
          checklist,
          questionAnswers,
        })
      );
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [requestText, analysis, editableBrief, checklist, questionAnswers]);

  useEffect(() => {
    let active = true;
    let retryTimer = null;

    const checkHealth = (attempt = 1) => {
      fetch(`${API_BASE}/api/health`)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Health check failed"))))
        .then((data) => {
          if (active) {
            setHealth({
              status: data.status === "ok" ? "online" : "degraded",
              aiConfigured: Boolean(data.ai_configured),
            });
          }
        })
        .catch(() => {
          if (!active) return;
          if (attempt < 3) {
            retryTimer = setTimeout(() => checkHealth(attempt + 1), 3000);
          } else {
            setHealth({ status: "offline", aiConfigured: false });
          }
        });
    };

    checkHealth(1);
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  const scrollToSection = (sectionId) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const showCopiedFeedback = (key) => {
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((current) => (current === key ? "" : current));
    }, 1800);
  };

  const handleCopy = async (text, key) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        showCopiedFeedback(key);
        return;
      }
      throw new Error("Clipboard API unavailable");
    } catch {
      try {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.setAttribute("readonly", "");
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(helper);
        if (ok) {
          showCopiedFeedback(key);
          return;
        }
      } catch {
        // Fall through to manual copy notice
      }
      setError("Clipboard copy failed. Please copy the text manually.");
    }
  };

  const handleAnalyze = async (e) => {
    e.preventDefault();
    if (loading) return;

    const trimmed = requestText.trim();
    if (!trimmed) {
      setError("Please paste a client project request before analysing.");
      return;
    }
    if (trimmed.length > MAX_CHARS) {
      setError(`Request exceeds maximum length of ${MAX_CHARS.toLocaleString()} characters.`);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API_BASE}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_text: trimmed }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message =
          typeof data.detail === "string"
            ? data.detail
            : Array.isArray(data.detail) && data.detail[0]?.msg
              ? data.detail[0].msg
              : "Failed to analyse project request.";
        throw new Error(message);
      }

      setHealth({ status: "online", aiConfigured: true });
      setAnalysis(data);
      setEditableBrief(data.project_brief);
      setChecklist(data.checklist || []);
      setQuestionAnswers({});
      setAnswersAppliedMsg("");
    } catch (err) {
      const msg =
        err instanceof TypeError && /fetch/i.test(err.message)
          ? "Cannot reach the BriefReady backend right now. If it is waking up, please wait a few seconds and try again."
          : err.message || "An unexpected error occurred while analysing the request.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setRequestText("");
    setAnalysis(null);
    setEditableBrief(null);
    setChecklist([]);
    setQuestionAnswers({});
    setAnswersAppliedMsg("");
    setNewChecklistText("");
    setError("");
    setCopiedKey("");
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const handleAnalyzeAnother = () => {
    setAnalysis(null);
    setEditableBrief(null);
    setChecklist([]);
    setQuestionAnswers({});
    setAnswersAppliedMsg("");
    setNewChecklistText("");
    setError("");
    setCopiedKey("");
    scrollToSection("section-input");
  };

  const handleApplyAnswersToBrief = () => {
    if (!analysis || !editableBrief) return;
    const entries = analysis.clarification_questions
      .map((q, idx) => ({
        question: q.question,
        answer: (questionAnswers[idx] || "").trim(),
      }))
      .filter((entry) => entry.answer.length > 0);

    if (entries.length === 0) return;

    const clarifiedLines = entries.map(
      (entry) => `[Client Clarified] ${entry.question} -> ${entry.answer}`
    );

    setEditableBrief((prev) => {
      if (!prev) return prev;
      const existing = (prev.requirements || []).filter(
        (r) => r.toLowerCase() !== "to be confirmed" && !r.startsWith("[Client Clarified]")
      );
      return {
        ...prev,
        requirements: [...existing, ...clarifiedLines],
      };
    });
    setAnswersAppliedMsg(`Applied ${entries.length} client answer(s) to the Editable Project Brief.`);
  };

  const updateBriefField = (field, value) => {
    setEditableBrief((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const toggleChecklistItem = (id) => {
    setChecklist((prev) =>
      prev.map((item) => (item.id === id ? { ...item, completed: !item.completed } : item))
    );
  };

  const updateChecklistText = (id, text) => {
    setChecklist((prev) => prev.map((item) => (item.id === id ? { ...item, text } : item)));
  };

  const removeChecklistItem = (id) => {
    setChecklist((prev) => prev.filter((item) => item.id !== id));
  };

  const addChecklistItem = (e) => {
    e.preventDefault();
    const cleaned = newChecklistText.trim();
    if (!cleaned) return;
    setChecklist((prev) => [
      ...prev,
      {
        id: `chk-${Date.now()}`,
        text: cleaned,
        status: "to_be_confirmed",
        completed: false,
      },
    ]);
    setNewChecklistText("");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img
              src="/triforge-logo.png"
              alt="TRIFORGE Logo"
              className="brand-logo"
            />
            <div>
              <h1 className="brand-title">BriefReady <span className="badge badge-neutral">by TRIFORGE</span></h1>
              <p className="brand-subtitle">
                Turn vague client requests into evidence-backed project briefs
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            <span
              className={`status-pill ${
                health.status === "online" && health.aiConfigured
                  ? "ok"
                  : health.status === "checking"
                    ? ""
                    : "warn"
              }`}
            >
              <span className="status-dot" />
              {health.status === "checking" && "Checking backend..."}
              {health.status === "online" &&
                health.aiConfigured &&
                "Backend & AI Ready"}
              {health.status === "online" &&
                !health.aiConfigured &&
                "Backend Online (AI Key Missing)"}
              {health.status === "offline" && "Backend Offline"}
            </span>
            {analysis && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    handleCopy(
                      formatFullAnalysisForCopy(
                        analysis,
                        editableBrief,
                        checklist,
                        questionAnswers
                      ),
                      "full-analysis"
                    )
                  }
                >
                  {copiedKey === "full-analysis" ? "Copied Analysis!" : "Copy Full Analysis"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleAnalyzeAnother}
                >
                  Analyse Another
                </button>
              </>
            )}
          </div>
        </div>

        <div className="workflow-bar no-print">
          <nav className="workflow-strip" aria-label="BriefReady workflow steps">
            <button
              type="button"
              className={`workflow-pill ${!analysis ? "active" : ""}`}
              onClick={() => scrollToSection("section-input")}
            >
              <span className="workflow-step-num">1</span>
              <span>Paste Client Request</span>
            </button>
            <button
              type="button"
              className={`workflow-pill ${analysis ? "active" : ""}`}
              onClick={() => scrollToSection("section-analysis")}
              disabled={!analysis}
            >
              <span className="workflow-step-num">2</span>
              <span>Review Quotes &amp; Gaps</span>
            </button>
            <button
              type="button"
              className={`workflow-pill ${analysis ? "active" : ""}`}
              onClick={() => scrollToSection("section-questions")}
              disabled={!analysis}
            >
              <span className="workflow-step-num">3</span>
              <span>Answer &amp; Edit Brief</span>
            </button>
            <button
              type="button"
              className={`workflow-pill ${analysis ? "active" : ""}`}
              onClick={() => scrollToSection("section-brief")}
              disabled={!analysis}
            >
              <span className="workflow-step-num">4</span>
              <span>Copy or Save PDF</span>
            </button>
          </nav>
        </div>
      </header>

      <main className="main-container">
        <section id="section-input" className="card no-print scroll-target" aria-labelledby="input-heading">
          <div className="card-header">
            <div>
              <h2 id="input-heading" className="card-title">
                Client Project Request
              </h2>
              <p className="card-desc">
                Paste the original email, chat message, or brief. BriefReady never treats
                assumptions as confirmed requirements.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setRequestText(SAMPLE_REQUEST);
                setError("");
              }}
              disabled={loading}
            >
              Load Sample Request
            </button>
          </div>

          <form onSubmit={handleAnalyze}>
            <textarea
              className="request-textarea"
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
              placeholder='Paste a vague client request here... e.g., "Build a modern website for my clothing business quickly. It should have all necessary features and look attractive."'
              maxLength={MAX_CHARS + 500}
              aria-label="Client project request"
              disabled={loading}
            />

            <div className="input-footer">
              <span
                className={`char-counter ${
                  requestText.length > MAX_CHARS ? "limit" : ""
                }`}
              >
                {requestText.length.toLocaleString()} / {MAX_CHARS.toLocaleString()} characters
              </span>

              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleReset}
                  disabled={loading || (!requestText && !analysis)}
                >
                  Clear / Reset
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={loading || !requestText.trim()}
                >
                  {loading ? "Analysing Request..." : "Analyse Request"}
                </button>
              </div>
            </div>
          </form>
        </section>

        {error && (
          <div className="alert alert-error" role="alert">
            <div>
              <strong>Analysis Error:</strong> {error}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setError("")}
            >
              Dismiss
            </button>
          </div>
        )}

        {loading && (
          <section className="card loading-box" aria-live="polite">
            <div className="spinner" />
            <div>
              <strong>Analysing client request...</strong>
              <p className="card-desc">
                Extracting confirmed quotes, flagging ambiguous wording, and identifying missing
                decisions.
              </p>
            </div>
          </section>
        )}

        {!loading && !analysis && (
          <section className="empty-state">
            <h2 className="card-title" style={{ justifyContent: "center" }}>
              Ready to audit a client request
            </h2>
            <p className="card-desc">
              Paste a message above or click <strong>Load Sample Request</strong> to see how
              BriefReady separates facts from assumptions.
            </p>
            <div className="empty-steps">
              <div className="step-box">
                <div className="step-num">Step 1</div>
                <h4>Evidence-Backed Facts</h4>
                <p>Every confirmed requirement is tied to an exact quote from the client.</p>
              </div>
              <div className="step-box">
                <div className="step-num">Step 2</div>
                <h4>Spot Vague & Missing Info</h4>
                <p>Ambiguous words and omitted decisions (budget, deadline) are flagged.</p>
              </div>
              <div className="step-box">
                <div className="step-num">Step 3</div>
                <h4>Edit & Copy Brief</h4>
                <p>Refine the structured brief, checklist, and client questions in seconds.</p>
              </div>
            </div>
          </section>
        )}

        {!loading && analysis && (
          <>
            {analysis.validation_warnings?.length > 0 && (
              <div className="alert alert-warn" role="status">
                <div>
                  <strong>Evidence Verification Notice:</strong>{" "}
                  {analysis.validation_warnings.length} AI claim(s) lacked a matching verbatim
                  quotation in the original request and were automatically downgraded or removed.
                </div>
              </div>
            )}

            <section id="section-analysis" className="analysis-grid scroll-target" aria-label="Analysis results">
              {/* 1. CONFIRMED REQUIREMENTS */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">
                      Confirmed Requirements
                      <span className="badge badge-confirmed">
                        {analysis.confirmed_requirements.length}
                      </span>
                    </h3>
                    <p className="card-desc">
                      Explicitly stated facts backed by exact client quotes.
                    </p>
                  </div>
                </div>
                {analysis.confirmed_requirements.length === 0 ? (
                  <p className="card-desc">
                    No explicitly confirmed requirements were found with verifiable quotes.
                  </p>
                ) : (
                  <ul className="item-list">
                    {analysis.confirmed_requirements.map((req, idx) => (
                      <li key={idx} className="item-card">
                        <p className="item-title">{req.item}</p>
                        <blockquote className="item-quote">"{req.evidence}"</blockquote>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 2. UNCLEAR REQUIREMENTS */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">
                      Unclear Requirements
                      <span className="badge badge-unclear">
                        {analysis.unclear_requirements.length}
                      </span>
                    </h3>
                    <p className="card-desc">
                      Vague or subjective terms that require clarification.
                    </p>
                  </div>
                </div>
                {analysis.unclear_requirements.length === 0 ? (
                  <p className="card-desc">No unclear wording detected.</p>
                ) : (
                  <ul className="item-list">
                    {analysis.unclear_requirements.map((item, idx) => (
                      <li key={idx} className="item-card">
                        <p className="item-title">{item.item}</p>
                        {item.evidence && (
                          <blockquote className="item-quote">"{item.evidence}"</blockquote>
                        )}
                        <p className="item-reason">{item.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 3. MISSING DECISIONS */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">
                      Missing Decisions
                      <span className="badge badge-missing">
                        {analysis.missing_decisions.length}
                      </span>
                    </h3>
                    <p className="card-desc">
                      Important project details not provided (marked as missing, not confirmed).
                    </p>
                  </div>
                </div>
                {analysis.missing_decisions.length === 0 ? (
                  <p className="card-desc">No missing decisions identified.</p>
                ) : (
                  <ul className="item-list">
                    {analysis.missing_decisions.map((item, idx) => (
                      <li key={idx} className="item-card">
                        <div className="question-row">
                          <p className="item-title">{item.item}</p>
                          <span className="badge badge-missing">Missing</span>
                        </div>
                        <p className="item-reason">{item.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 4. DELIVERABLES */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">
                      Deliverables
                      <span className="badge badge-deliverable">
                        {analysis.deliverables.length}
                      </span>
                    </h3>
                    <p className="card-desc">
                      Explicitly stated deliverables vs. suggested items needing confirmation.
                    </p>
                  </div>
                </div>
                {analysis.deliverables.length === 0 ? (
                  <p className="card-desc">No explicit deliverables stated.</p>
                ) : (
                  <ul className="item-list">
                    {analysis.deliverables.map((deliv, idx) => (
                      <li key={idx} className="item-card">
                        <div className="question-row">
                          <p className="item-title">{deliv.item}</p>
                          <span
                            className={`badge ${
                              deliv.status === "confirmed"
                                ? "badge-confirmed"
                                : "badge-unclear"
                            }`}
                          >
                            {deliv.status.replaceAll("_", " ")}
                          </span>
                        </div>
                        {deliv.evidence && (
                          <blockquote className="item-quote">"{deliv.evidence}"</blockquote>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 5. CLARIFICATION QUESTIONS */}
              <div id="section-questions" className="card span-2 scroll-target">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">
                      Clarification Questions for Client
                      <span className="badge badge-neutral">
                        {analysis.clarification_questions.length}
                      </span>
                    </h3>
                    <p className="card-desc">
                      Prioritised by delivery impact. Copy individual questions or the full list.
                    </p>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        handleCopy(
                          formatQuestionsForCopy(
                            analysis.clarification_questions,
                            questionAnswers
                          ),
                          "all-questions"
                        )
                      }
                    >
                      {copiedKey === "all-questions" ? "Copied!" : "Copy All Questions"}
                    </button>
                    {Object.values(questionAnswers).some((v) => v && v.trim()) && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleApplyAnswersToBrief}
                      >
                        Apply Answers to Brief
                      </button>
                    )}
                  </div>
                </div>

                {answersAppliedMsg && (
                  <p className="card-desc" style={{ color: "var(--emerald)", marginBottom: "10px" }}>
                    {answersAppliedMsg}
                  </p>
                )}

                {analysis.clarification_questions.length === 0 ? (
                  <p className="card-desc">No clarification questions generated.</p>
                ) : (
                  <ul className="item-list">
                    {analysis.clarification_questions.map((q, idx) => (
                      <li key={idx} className="item-card">
                        <div className="question-row">
                          <div>
                            <span
                              className={`badge ${
                                q.priority === "High"
                                  ? "badge-missing"
                                  : q.priority === "Medium"
                                    ? "badge-unclear"
                                    : "badge-neutral"
                              }`}
                              style={{ marginRight: "8px" }}
                            >
                              {q.priority}
                            </span>
                            <span style={{ fontSize: "14px", fontWeight: 500 }}>
                              {q.question}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleCopy(q.question, `q-${idx}`)}
                          >
                            {copiedKey === `q-${idx}` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <input
                          type="text"
                          className="answer-input no-print"
                          maxLength={1000}
                          placeholder="Optional: type client answer here to merge into brief..."
                          value={questionAnswers[idx] || ""}
                          onChange={(e) =>
                            setQuestionAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                          }
                          aria-label={`Answer for question ${idx + 1}`}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* D. EDITABLE PROJECT BRIEF */}
            {editableBrief && (
              <section id="section-brief" className="card scroll-target" aria-labelledby="brief-heading">
                <div className="card-header">
                  <div>
                    <h2 id="brief-heading" className="card-title">
                      Editable Project Brief
                    </h2>
                    <p className="card-desc">
                      Unresolved details remain marked as "To be confirmed" until the client
                      responds. Edit any field below before copying.
                    </p>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => window.print()}
                    >
                      Print
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        try {
                          downloadBriefPdf({
                            brief: editableBrief,
                            checklist,
                            analysis,
                            questionAnswers,
                          });
                          showCopiedFeedback("pdf");
                        } catch {
                          setError("PDF download failed. You can still use Print or Copy Entire Brief.");
                        }
                      }}
                    >
                      {copiedKey === "pdf" ? "PDF Downloaded!" : "Download PDF"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        handleCopy(
                          formatBriefForCopy(editableBrief, analysis.original_request),
                          "brief"
                        )
                      }
                    >
                      {copiedKey === "brief" ? "Copied Brief!" : "Copy Entire Brief"}
                    </button>
                  </div>
                </div>

                <div className="brief-grid">
                  <div className="field-group full">
                    <label className="field-label" htmlFor="brief-overview">
                      Project Overview
                    </label>
                    <textarea
                      id="brief-overview"
                      className="field-textarea"
                      value={editableBrief.overview}
                      onChange={(e) => updateBriefField("overview", e.target.value)}
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-objectives">
                      Project Objectives (one per line)
                    </label>
                    <textarea
                      id="brief-objectives"
                      className="field-textarea"
                      value={toLines(editableBrief.objectives)}
                      onChange={(e) => updateBriefField("objectives", fromLines(e.target.value))}
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-requirements">
                      Confirmed Requirements (one per line)
                    </label>
                    <textarea
                      id="brief-requirements"
                      className="field-textarea"
                      value={toLines(editableBrief.requirements)}
                      onChange={(e) => updateBriefField("requirements", fromLines(e.target.value))}
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-deliverables">
                      Deliverables (one per line)
                    </label>
                    <textarea
                      id="brief-deliverables"
                      className="field-textarea"
                      value={toLines(editableBrief.deliverables)}
                      onChange={(e) => updateBriefField("deliverables", fromLines(e.target.value))}
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-constraints">
                      Constraints (one per line)
                    </label>
                    <textarea
                      id="brief-constraints"
                      className="field-textarea"
                      value={toLines(editableBrief.constraints)}
                      onChange={(e) => updateBriefField("constraints", fromLines(e.target.value))}
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-timeline">
                      Timeline
                    </label>
                    <input
                      id="brief-timeline"
                      className="field-input"
                      value={editableBrief.timeline}
                      onChange={(e) => updateBriefField("timeline", e.target.value)}
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-responsibilities">
                      Responsibilities (one per line)
                    </label>
                    <textarea
                      id="brief-responsibilities"
                      className="field-textarea"
                      value={toLines(editableBrief.responsibilities)}
                      onChange={(e) =>
                        updateBriefField("responsibilities", fromLines(e.target.value))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-acceptance">
                      Acceptance Criteria (one per line)
                    </label>
                    <textarea
                      id="brief-acceptance"
                      className="field-textarea"
                      value={toLines(editableBrief.acceptance_criteria)}
                      onChange={(e) =>
                        updateBriefField("acceptance_criteria", fromLines(e.target.value))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="brief-pending">
                      Items Requiring Confirmation (one per line)
                    </label>
                    <textarea
                      id="brief-pending"
                      className="field-textarea"
                      value={toLines(editableBrief.pending_decisions)}
                      onChange={(e) =>
                        updateBriefField("pending_decisions", fromLines(e.target.value))
                      }
                    />
                  </div>
                </div>
              </section>
            )}

            {/* E. DELIVERABLES CHECKLIST */}
            <section className="card" aria-labelledby="checklist-heading">
              <div className="card-header">
                <div>
                  <h2 id="checklist-heading" className="card-title">
                    Deliverables & Confirmation Checklist
                  </h2>
                  <p className="card-desc">
                    Track confirmed deliverables separately from unresolved items.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleCopy(formatChecklistForCopy(checklist), "checklist")}
                >
                  {copiedKey === "checklist" ? "Copied Checklist!" : "Copy Checklist"}
                </button>
              </div>

              <div className="item-list">
                {checklist.length === 0 ? (
                  <p className="card-desc">No checklist items yet. Add one below.</p>
                ) : (
                  checklist.map((item) => (
                    <div key={item.id} className="checklist-row">
                      <input
                        type="checkbox"
                        checked={item.completed}
                        onChange={() => toggleChecklistItem(item.id)}
                        aria-label={`Mark "${item.text}" completed`}
                      />
                      <input
                        type="text"
                        className={`checklist-text ${item.completed ? "done" : ""}`}
                        value={item.text}
                        onChange={(e) => updateChecklistText(item.id, e.target.value)}
                        aria-label="Checklist item text"
                      />
                      <span
                        className={`badge ${
                          item.status === "confirmed" ? "badge-confirmed" : "badge-unclear"
                        }`}
                      >
                        {item.status === "confirmed" ? "Confirmed" : "To be confirmed"}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => removeChecklistItem(item.id)}
                      >
                        Remove
                      </button>
                    </div>
                  ))
                )}
              </div>

              <form className="add-checklist-form" onSubmit={addChecklistItem}>
                <input
                  type="text"
                  className="field-input"
                  maxLength={300}
                  placeholder="Add a custom checklist item..."
                  value={newChecklistText}
                  onChange={(e) => setNewChecklistText(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary">
                  Add Item
                </button>
              </form>
            </section>

            <section className="card" aria-labelledby="verbatim-heading">
              <div className="card-header">
                <div>
                  <h2 id="verbatim-heading" className="card-title">
                    Client's Original Request (Direct Quotes)
                  </h2>
                  <p className="card-desc">
                    Preserved verbatim for 100% traceability and zero loss of original intent.
                  </p>
                </div>
              </div>
              <blockquote className="verbatim-box">{analysis.original_request}</blockquote>
            </section>
          </>
        )}
      </main>

      <footer className="footer">
        BriefReady MVP · CodePulse Hackathon (Team TRIFORGE) · Assumptions are never presented as
        confirmed requirements.
      </footer>
    </div>
  );
}
