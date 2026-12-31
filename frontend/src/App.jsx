import { useEffect, useRef, useState } from "react";
import {
  formatBriefForCopy,
  formatChecklistForCopy,
  formatQuestionsForCopy,
} from "./utils/formatters";
import { downloadBriefPdf } from "./utils/pdfExport";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const MAX_CHARS = 10000;
const STORAGE_KEY = "briefready_session_v2";
const THEME_KEY = "briefready_theme_v2";

const SAMPLE_REQUEST =
  "Build a modern website for my clothing business quickly. It should have all necessary features and look attractive.";

const SUGGESTIONS = [
  {
    title: "Purpose & Target Audience",
    hint: "Who will use the website/app and what is the main goal?",
    snippet: "Target audience: [describe users]. Main goal: [e.g., online sales / bookings / showcase].",
  },
  {
    title: "Pages & Core Features",
    hint: "List specific pages (Home, Shop, Cart, Contact) and actions.",
    snippet: "Required pages & features: [e.g., Home, Catalog, Product details, Cart, Contact form].",
  },
  {
    title: "Design Style & References",
    hint: "Share 1-2 reference links, brand colors, or layout style.",
    snippet: "Design style: [minimalist / bold], brand colors: [#...], reference site: [URL].",
  },
  {
    title: "Content & Asset Ownership",
    hint: "Who provides text, product photos, logo, and domain?",
    snippet: "Content ownership: [Client will provide logo, text, and product photos].",
  },
  {
    title: "Timeline & Launch Date",
    hint: "Specify exact launch date or milestone deadlines.",
    snippet: "Target launch date: [e.g., within 4 weeks / by DD Month].",
  },
  {
    title: "Budget & Revision Limits",
    hint: "Mention budget range and expected number of design revisions.",
    snippet: "Budget range: [e.g., $1,500 - $2,500] with [2] rounds of revisions.",
  },
  {
    title: "Hosting & Integrations",
    hint: "Payments (Stripe/Razorpay), CMS, analytics, or hosting preference.",
    snippet: "Integrations & hosting: [e.g., Stripe checkout, Google Analytics, deploy on Vercel].",
  },
];

const THEMES = [
  { id: "daylight", label: "Clean Daylight" },
  { id: "midnight", label: "Midnight Indigo" },
  { id: "emerald", label: "Emerald Studio" },
  { id: "violet", label: "Cyber Violet" },
];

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
      page: typeof parsed.page === "number" && parsed.page >= 1 && parsed.page <= 4 ? parsed.page : 1,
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
  const [page, setPage] = useState(() => savedSession?.page || 1);
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem(THEME_KEY) || "daylight";
    } catch {
      return "daylight";
    }
  });

  const [requestText, setRequestText] = useState(() => savedSession?.requestText || "");
  const [loadingAnalyze, setLoadingAnalyze] = useState(false);
  const [loadingSynthesize, setLoadingSynthesize] = useState(false);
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
  const [newChecklistText, setNewChecklistText] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const wheelLockRef = useRef(false);

  // Apply theme to root document
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Persist session state
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          page,
          requestText,
          analysis,
          editableBrief,
          checklist,
          questionAnswers,
        })
      );
    } catch {
      // ignore
    }
  }, [page, requestText, analysis, editableBrief, checklist, questionAnswers]);

  // Backend health check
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

  // Scroll-up/down gesture on Intro page (Page 1 -> Page 2)
  useEffect(() => {
    if (page !== 1) return undefined;

    const handleWheel = (e) => {
      if (wheelLockRef.current) return;
      if (Math.abs(e.deltaY) > 25) {
        wheelLockRef.current = true;
        setPage(2);
        window.scrollTo({ top: 0, behavior: "smooth" });
        setTimeout(() => {
          wheelLockRef.current = false;
        }, 650);
      }
    };

    window.addEventListener("wheel", handleWheel, { passive: true });
    return () => window.removeEventListener("wheel", handleWheel);
  }, [page]);

  const goToPage = (targetPage) => {
    setError("");
    setPage(targetPage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const showCopiedFeedback = (key) => {
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((current) => (current === key ? "" : current));
    }, 1800);
  };

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      showCopiedFeedback(key);
    } catch {
      const el = document.createElement("textarea");
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
      showCopiedFeedback(key);
    }
  };

  const handleAppendSuggestion = (snippet) => {
    setRequestText((prev) => {
      const trimmed = prev.trim();
      const next = trimmed ? `${trimmed}\n${snippet}` : snippet;
      return next.slice(0, MAX_CHARS);
    });
  };

  const handleClearReset = () => {
    setRequestText("");
    setAnalysis(null);
    setEditableBrief(null);
    setChecklist([]);
    setQuestionAnswers({});
    setError("");
    setNewChecklistText("");
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  // Step 2 -> Step 3: Analyse client request
  const handleAnalyzeRequest = async () => {
    const cleaned = requestText.trim();
    if (cleaned.length < 3) {
      setError("Please enter at least 3 characters describing the client's project request.");
      return;
    }

    setLoadingAnalyze(true);
    setError("");

    try {
      const res = await fetch(`${API_BASE}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_text: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Failed to analyse request.");
      }

      setAnalysis(data);
      setEditableBrief(data.project_brief);
      setChecklist(Array.isArray(data.checklist) ? data.checklist : []);
      setQuestionAnswers({});
      goToPage(3);
    } catch (err) {
      setError(err.message || "Something went wrong while analysing the request.");
    } finally {
      setLoadingAnalyze(false);
    }
  };

  // Step 3 -> Step 4: Combine original prompt + client Q&A into full Project Brief
  const handleAnalyzeQuestions = async () => {
    if (!analysis) return;

    setLoadingSynthesize(true);
    setError("");

    const qaPairs = (analysis.clarification_questions || []).map((q, idx) => ({
      question: q.question,
      priority: q.priority || "Medium",
      answer: (questionAnswers[idx] || "").trim(),
    }));

    try {
      const res = await fetch(`${API_BASE}/api/synthesize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          original_request: analysis.original_request,
          qa_pairs: qaPairs,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Failed to generate combined project brief.");
      }

      setEditableBrief(data.project_brief);
      setChecklist(Array.isArray(data.checklist) ? data.checklist : []);
      goToPage(4);
    } catch (err) {
      setError(err.message || "Something went wrong while combining your answers.");
    } finally {
      setLoadingSynthesize(false);
    }
  };

  const updateBriefField = (field, value) => {
    setEditableBrief((prev) => ({
      ...(prev || {}),
      [field]: value,
    }));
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

  const addChecklistItem = () => {
    const trimmed = newChecklistText.trim();
    if (!trimmed) return;
    setChecklist((prev) => [
      ...prev,
      {
        id: `chk-${Date.now()}`,
        text: trimmed,
        status: "confirmed",
        completed: false,
      },
    ]);
    setNewChecklistText("");
  };

  const handleDownloadPdf = async () => {
    await downloadBriefPdf({
      brief: editableBrief,
      checklist,
      analysis,
      questionAnswers,
    });
  };

  return (
    <div className="app-shell">
      {/* Top Navigation */}
      <header className="top-nav">
        <div className="top-nav-inner">
          <button type="button" className="brand" onClick={() => goToPage(1)}>
            <img src="/briefready-logo.jpg" alt="Brief Ready Logo" className="brand-logo" />
            <div className="brand-text">
              <span className="brand-name">Brief Ready</span>
              <span className="brand-sub">by Team TRIFORGE</span>
            </div>
          </button>

          <nav className="step-pills" aria-label="Workflow Steps">
            <button
              type="button"
              className={`step-pill ${page === 1 ? "active" : "done"}`}
              onClick={() => goToPage(1)}
            >
              1. Intro
            </button>
            <button
              type="button"
              className={`step-pill ${page === 2 ? "active" : analysis ? "done" : ""}`}
              onClick={() => goToPage(2)}
            >
              2. Client Request
            </button>
            <button
              type="button"
              className={`step-pill ${page === 3 ? "active" : editableBrief && page > 3 ? "done" : ""}`}
              disabled={!analysis}
              onClick={() => analysis && goToPage(3)}
            >
              3. Questions & Examples
            </button>
            <button
              type="button"
              className={`step-pill ${page === 4 ? "active" : ""}`}
              disabled={!editableBrief}
              onClick={() => editableBrief && goToPage(4)}
            >
              4. Project Brief & PDF
            </button>
          </nav>

          <div className="nav-controls">
            <select
              aria-label="Select Theme"
              className="theme-select"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  Theme: {t.label}
                </option>
              ))}
            </select>

            <span className="status-dot" title="Backend AI status">
              <span
                className={`dot ${
                  health.status === "online" && health.aiConfigured
                    ? "online"
                    : health.status === "offline"
                      ? "offline"
                      : ""
                }`}
              />
              {health.status === "online" && health.aiConfigured
                ? "AI Ready"
                : health.status === "offline"
                  ? "Backend Offline"
                  : "Checking AI"}
            </span>
          </div>
        </div>
      </header>

      {/* PAGE 1: FULL-SCREEN INTRO */}
      {page === 1 && (
        <main key="page-1" className="page-container hero-page">
          <div className="hero-grid">
            <div>
              <div className="hero-badge">Client-to-Developer Alignment Engine</div>
              <h1 className="hero-title">
                Turn Vague Client Ideas into <span>Brief Ready</span> Specs.
              </h1>
              <p className="hero-desc">
                Brief Ready sits right between the client and the freelancer or development
                organization. Paste any raw client message, let AI separate confirmed facts from
                ambiguous wording, answer smart guided questions with tailored examples, and export a
                crystal-clear Project Brief &amp; Developer Checklist PDF—without guesswork.
              </p>
              <div className="hero-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setRequestText(SAMPLE_REQUEST);
                    goToPage(2);
                  }}
                >
                  Try With Sample Request
                </button>
              </div>
            </div>

            <div className="hero-visual-card" aria-label="Brief Ready Workflow Visual">
              <div className="flow-node">
                <div className="flow-node-title">1. Raw Client Message</div>
                <div className="flow-node-body">
                  &ldquo;Build a modern website for my clothing business quickly with all necessary
                  features.&rdquo;
                </div>
              </div>
              <div className="flow-arrow">&darr; Brief Ready AI Enhancer &darr;</div>
              <div className="flow-node highlight">
                <div className="flow-node-title">2. Evidence + Smart Questions</div>
                <div className="flow-node-body">
                  Quotes confirmed facts, flags vague words (&ldquo;modern&rdquo;, &ldquo;quickly&rdquo;),
                  and asks missing developer questions with tailored examples.
                </div>
              </div>
              <div className="flow-arrow">&darr;</div>
              <div className="flow-node">
                <div className="flow-node-title">3. Developer-Ready Brief &amp; PDF</div>
                <div className="flow-node-body">
                  Editable Project Brief + tickable Developer Checklist + verbatim client Q&amp;A
                  exported cleanly to PDF.
                </div>
              </div>
            </div>
          </div>

          <div className="hero-bottom-bar">
            <button type="button" className="scroll-hint" onClick={() => goToPage(2)}>
              Scroll down/up or click Get Started to continue &darr;
            </button>
            <button type="button" className="btn btn-blue" onClick={() => goToPage(2)}>
              Get Started &rarr;
            </button>
          </div>
        </main>
      )}

      {/* PAGE 2: CLIENT PROJECT REQUEST */}
      {page === 2 && (
        <main key="page-2" className="page-container request-page">
          <div className="section-header">
            <h2 className="section-title">Client Project Request</h2>
            <p className="section-sub">
              Brief Ready acts as the bridge between client and developer. Paste the client&apos;s
              request below—or click any suggestion on the left to include key details.
            </p>
          </div>

          <div className="request-layout">
            {/* Left Side: Compact 2-Column Suggestions List Box */}
            <aside className="glass-card anim-card" style={{ padding: "1.1rem" }}>
              <h3 style={{ margin: 0, fontSize: "1rem" }}>Include These Details</h3>
              <p style={{ margin: "0.25rem 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
                Click any item to add a prompt template:
              </p>
              <ul className="suggestions-list">
                {SUGGESTIONS.map((s) => (
                  <li key={s.title}>
                    <button
                      type="button"
                      className="suggestion-item"
                      onClick={() => handleAppendSuggestion(s.snippet)}
                    >
                      <span className="suggestion-title">+ {s.title}</span>
                      <span className="suggestion-hint">{s.hint}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>

            {/* Right Side: Paragraph Input Box */}
            <section className="glass-card anim-card-delay" style={{ display: "flex", flexDirection: "column" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "0.75rem",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                }}
              >
                <label htmlFor="client-request-input" style={{ fontWeight: 700, fontSize: "1rem" }}>
                  Paste Client Message / Brief Data
                </label>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setRequestText(SAMPLE_REQUEST)}
                  >
                    Load Sample Request
                  </button>
                  <button type="button" className="btn btn-sm" onClick={handleClearReset}>
                    Clear / Reset
                  </button>
                </div>
              </div>

              <textarea
                id="client-request-input"
                rows={9}
                style={{ flex: 1, minHeight: "200px" }}
                maxLength={MAX_CHARS}
                placeholder="Example: Build a modern website for my clothing business quickly. It should have all necessary features and look attractive..."
                value={requestText}
                onChange={(e) => setRequestText(e.target.value)}
              />

              <div className="request-footer">
                <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                  {requestText.length.toLocaleString()} / {MAX_CHARS.toLocaleString()} characters
                </span>

                <div style={{ display: "flex", gap: "0.75rem" }}>
                  <button type="button" className="btn" onClick={() => goToPage(1)}>
                    &larr; Back
                  </button>
                  <button
                    type="button"
                    className="btn btn-blue"
                    disabled={loadingAnalyze || requestText.trim().length < 3}
                    onClick={handleAnalyzeRequest}
                  >
                    {loadingAnalyze ? "Analysing with AI..." : "Analyse Request"}
                  </button>
                </div>
              </div>

              {error && <div className="error-banner">{error}</div>}
            </section>
          </div>
        </main>
      )}

      {/* PAGE 3: AI ANALYSIS & CLARIFICATION QUESTIONS WITH EXAMPLES */}
      {page === 3 && analysis && (
        <main key="page-3" className="page-container">
          <div className="section-header">
            <h2 className="section-title">AI Analysis &amp; Clarification Questions</h2>
            <p className="section-sub">
              Review what was confirmed vs. unclear or missing, then answer the questions below using
              the AI-tailored examples as a guide.
            </p>
          </div>

          {/* Original Client Request in Cement Box */}
          <div
            className="anim-card"
            style={{
              background: "#cbd5e1",
              color: "#0f172a",
              border: "1px solid #94a3b8",
              borderRadius: "14px",
              padding: "0.85rem 1.1rem",
              marginBottom: "1.25rem",
              fontSize: "0.92rem",
              lineHeight: 1.55,
            }}
          >
            <strong style={{ display: "block", marginBottom: "0.25rem", fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Client&apos;s Original Request (Verbatim)
            </strong>
            <span style={{ fontStyle: "italic" }}>&ldquo;{analysis.original_request}&rdquo;</span>
          </div>

          {/* Evidence Summary Grid */}
          <div className="summary-grid anim-card">
            <div className="summary-box">
              <h4>
                Confirmed Requirements
                <span className="badge badge-low">{analysis.confirmed_requirements.length}</span>
              </h4>
              {analysis.confirmed_requirements.length === 0 ? (
                <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>
                  No explicit requirements confirmed yet.
                </p>
              ) : (
                <ul style={{ paddingLeft: "1.1rem", margin: 0, fontSize: "0.86rem" }}>
                  {analysis.confirmed_requirements.map((c, idx) => (
                    <li key={idx} style={{ marginBottom: "0.45rem" }}>
                      <div>{c.item}</div>
                      {c.evidence && <span className="quote-chip">&ldquo;{c.evidence}&rdquo;</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="summary-box">
              <h4>
                Unclear Wording
                <span className="badge badge-medium">{analysis.unclear_requirements.length}</span>
              </h4>
              {analysis.unclear_requirements.length === 0 ? (
                <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>
                  No ambiguous phrases flagged.
                </p>
              ) : (
                <ul style={{ paddingLeft: "1.1rem", margin: 0, fontSize: "0.86rem" }}>
                  {analysis.unclear_requirements.map((u, idx) => (
                    <li key={idx} style={{ marginBottom: "0.45rem" }}>
                      <div>
                        <strong>{u.item}</strong>: {u.reason}
                      </div>
                      {u.evidence && <span className="quote-chip">&ldquo;{u.evidence}&rdquo;</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="summary-box">
              <h4>
                Missing Decisions
                <span className="badge badge-high">{analysis.missing_decisions.length}</span>
              </h4>
              {analysis.missing_decisions.length === 0 ? (
                <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>
                  No missing decisions detected.
                </p>
              ) : (
                <ul style={{ paddingLeft: "1.1rem", margin: 0, fontSize: "0.86rem" }}>
                  {analysis.missing_decisions.map((m, idx) => (
                    <li key={idx} style={{ marginBottom: "0.45rem" }}>
                      <strong>{m.item}</strong> — {m.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Clarification Questions with AI Examples */}
          <section className="glass-card anim-card-delay">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "1rem",
                flexWrap: "wrap",
                gap: "0.5rem",
              }}
            >
              <h3 style={{ margin: 0 }}>
                Questions for the Client ({analysis.clarification_questions.length})
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  copyText(
                    formatQuestionsForCopy(analysis.clarification_questions, questionAnswers),
                    "questions"
                  )
                }
              >
                {copiedKey === "questions" ? "Copied Questions!" : "Copy All Questions"}
              </button>
            </div>

            {analysis.clarification_questions.map((q, idx) => {
              const priorityClass =
                q.priority === "High"
                  ? "badge-high"
                  : q.priority === "Low"
                    ? "badge-low"
                    : "badge-medium";
              return (
                <div key={idx} className="question-card">
                  <div className="question-top">
                    <p className="question-title">
                      {idx + 1}. {q.question}
                    </p>
                    <span className={`badge ${priorityClass}`}>{q.priority}</span>
                  </div>

                  {q.example && (
                    <div className="example-box">
                      <span>
                        <strong>Example:</strong> {q.example}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setQuestionAnswers((prev) => ({
                            ...prev,
                            [idx]: q.example.replace(/^e\.g\.,?\s*/i, ""),
                          }))
                        }
                      >
                        Use Example
                      </button>
                    </div>
                  )}

                  <textarea
                    rows={2}
                    placeholder="Type client's answer here (leave blank to mark as 'To be confirmed')..."
                    value={questionAnswers[idx] || ""}
                    onChange={(e) =>
                      setQuestionAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                    }
                  />
                </div>
              );
            })}

            {error && <div className="error-banner">{error}</div>}

            <div className="action-row-right">
              <button type="button" className="btn" onClick={() => goToPage(2)}>
                &larr; Back
              </button>
              <button
                type="button"
                className="btn btn-blue"
                disabled={loadingSynthesize}
                onClick={handleAnalyzeQuestions}
              >
                {loadingSynthesize ? "Generating Project Brief..." : "Analyse Questions & Build Brief"}
              </button>
            </div>
          </section>
        </main>
      )}

      {/* PAGE 4: EDITABLE PROJECT BRIEF, DEVELOPER CHECKLIST & PDF EXPORT */}
      {page === 4 && editableBrief && analysis && (
        <main key="page-4" className="page-container">
          <div className="section-header">
            <h2 className="section-title">Final Project Brief &amp; Developer Checklist</h2>
            <p className="section-sub">
              AI has combined your original request and client answers from the client&apos;s
              perspective. Feel free to edit any section before downloading the PDF.
            </p>
          </div>

          {/* Editable Brief Sections */}
          <section className="glass-card anim-card" style={{ marginBottom: "1.5rem" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "1rem",
                flexWrap: "wrap",
                gap: "0.5rem",
              }}
            >
              <h3 style={{ margin: 0 }}>Editable Project Brief</h3>
              <button
                type="button"
                className="btn btn-sm no-print"
                onClick={() =>
                  copyText(formatBriefForCopy(editableBrief, analysis.original_request), "brief")
                }
              >
                {copiedKey === "brief" ? "Copied Brief!" : "Copy Brief"}
              </button>
            </div>

            <div className="brief-grid">
              <div className="brief-field full-span">
                <label htmlFor="brief-overview">1. Project Overview</label>
                <textarea
                  id="brief-overview"
                  rows={3}
                  value={editableBrief.overview || ""}
                  onChange={(e) => updateBriefField("overview", e.target.value)}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-objectives">2. Project Objectives (one per line)</label>
                <textarea
                  id="brief-objectives"
                  rows={4}
                  value={toLines(editableBrief.objectives)}
                  onChange={(e) => updateBriefField("objectives", fromLines(e.target.value))}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-requirements">3. Confirmed Requirements (one per line)</label>
                <textarea
                  id="brief-requirements"
                  rows={4}
                  value={toLines(editableBrief.requirements)}
                  onChange={(e) => updateBriefField("requirements", fromLines(e.target.value))}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-deliverables">4. Deliverables (one per line)</label>
                <textarea
                  id="brief-deliverables"
                  rows={4}
                  value={toLines(editableBrief.deliverables)}
                  onChange={(e) => updateBriefField("deliverables", fromLines(e.target.value))}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-constraints">5. Constraints (one per line)</label>
                <textarea
                  id="brief-constraints"
                  rows={4}
                  value={toLines(editableBrief.constraints)}
                  onChange={(e) => updateBriefField("constraints", fromLines(e.target.value))}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-timeline">6. Timeline</label>
                <input
                  id="brief-timeline"
                  type="text"
                  value={editableBrief.timeline || ""}
                  onChange={(e) => updateBriefField("timeline", e.target.value)}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-responsibilities">7. Responsibilities (one per line)</label>
                <textarea
                  id="brief-responsibilities"
                  rows={3}
                  value={toLines(editableBrief.responsibilities)}
                  onChange={(e) => updateBriefField("responsibilities", fromLines(e.target.value))}
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-acceptance">8. Acceptance Criteria (one per line)</label>
                <textarea
                  id="brief-acceptance"
                  rows={3}
                  value={toLines(editableBrief.acceptance_criteria)}
                  onChange={(e) =>
                    updateBriefField("acceptance_criteria", fromLines(e.target.value))
                  }
                />
              </div>

              <div className="brief-field">
                <label htmlFor="brief-pending">9. Items Requiring Confirmation (one per line)</label>
                <textarea
                  id="brief-pending"
                  rows={3}
                  value={toLines(editableBrief.pending_decisions)}
                  onChange={(e) =>
                    updateBriefField("pending_decisions", fromLines(e.target.value))
                  }
                />
              </div>
            </div>
          </section>

          {/* Developer Checklist */}
          <section className="glass-card anim-card-delay" style={{ marginBottom: "1.5rem" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "1rem",
                flexWrap: "wrap",
                gap: "0.5rem",
              }}
            >
              <h3 style={{ margin: 0 }}>Developer Checklist</h3>
              <button
                type="button"
                className="btn btn-sm no-print"
                onClick={() => copyText(formatChecklistForCopy(checklist), "checklist")}
              >
                {copiedKey === "checklist" ? "Copied Checklist!" : "Copy Checklist"}
              </button>
            </div>

            {checklist.map((item) => (
              <div key={item.id} className="checklist-row">
                <input
                  type="checkbox"
                  checked={Boolean(item.completed)}
                  onChange={() => toggleChecklistItem(item.id)}
                  aria-label={`Mark ${item.text} complete`}
                />
                <input
                  type="text"
                  value={item.text}
                  onChange={(e) => updateChecklistText(item.id, e.target.value)}
                  style={{
                    textDecoration: item.completed ? "line-through" : "none",
                    opacity: item.completed ? 0.7 : 1,
                  }}
                />
                <span className={`badge ${item.status === "confirmed" ? "badge-low" : "badge-medium"}`}>
                  {item.status === "confirmed" ? "Confirmed" : "To be confirmed"}
                </span>
                <button
                  type="button"
                  className="btn btn-sm no-print"
                  onClick={() => removeChecklistItem(item.id)}
                >
                  Remove
                </button>
              </div>
            ))}

            <div className="no-print" style={{ display: "flex", gap: "0.65rem", marginTop: "0.85rem" }}>
              <input
                type="text"
                placeholder="Add a custom developer checklist task..."
                value={newChecklistText}
                onChange={(e) => setNewChecklistText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addChecklistItem()}
              />
              <button type="button" className="btn" onClick={addChecklistItem}>
                + Add Task
              </button>
            </div>
          </section>

          {/* Original Request & Q&A Preview */}
          <section className="glass-card" style={{ marginBottom: "1.5rem" }}>
            <h3 style={{ marginTop: 0 }}>Original Client Request &amp; Q&amp;A Record</h3>
            <div
              style={{
                background: "#cbd5e1",
                color: "#0f172a",
                border: "1px solid #94a3b8",
                borderRadius: "12px",
                padding: "0.9rem 1.1rem",
                fontStyle: "italic",
                marginBottom: "1rem",
                lineHeight: 1.55,
              }}
            >
              &ldquo;{analysis.original_request}&rdquo;
            </div>
            {analysis.clarification_questions.map((q, idx) => (
              <div
                key={idx}
                style={{
                  padding: "0.6rem 0",
                  borderTop: "1px solid var(--border)",
                  fontSize: "0.9rem",
                }}
              >
                <div>
                  <strong>
                    Q{idx + 1} [{q.priority}]:
                  </strong>{" "}
                  {q.question}
                </div>
                <div style={{ color: "var(--text-muted)", marginTop: "0.2rem" }}>
                  <strong>Answer:</strong>{" "}
                  {(questionAnswers[idx] || "").trim() || "Not answered yet (To be confirmed)"}
                </div>
              </div>
            ))}
          </section>

          {/* Bottom PDF / Print / Back Actions */}
          <div className="action-row-right no-print">
            <button type="button" className="btn" onClick={() => goToPage(3)}>
              &larr; Back
            </button>
            <button type="button" className="btn" onClick={() => window.print()}>
              Print Brief
            </button>
            <button type="button" className="btn btn-blue" onClick={handleDownloadPdf}>
              Download AI Brief Ready PDF
            </button>
          </div>
        </main>
      )}
    </div>
  );
}
