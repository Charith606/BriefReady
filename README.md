# BriefReady

**AI-Powered Project Brief Generator for Freelancers and Small Teams**

*CodePulse Hackathon (Round 2 – The Build) · Team TRIFORGE*

---

## 1. Project Introduction & Problem Statement

Freelancers and small teams frequently receive incomplete or vague client project requests over chat and email—for example:

> *"Build a modern website for my clothing business quickly. It should have all necessary features and look attractive."*

These requests rarely define the number of pages, concrete features, target audience, content ownership, budget, deadline, revision limits, or acceptance criteria. When developers silently assume those details, misunderstandings, rework, scope disputes, and unpaid extra work follow.

**BriefReady** solves this initial project-understanding problem by separating **what the client explicitly stated** from **what is ambiguous** and **what is missing**—and **never presents an assumption as a confirmed requirement**.

---

## 2. Target Users & Solution

- **Target Users:** Independent freelancers, boutique agencies, and small product/web development teams.
- **Solution:** A stateless web application where users paste a raw client message and receive an evidence-backed analysis, a prioritised list of clarification questions, an editable project brief (defaulting unresolved fields to `"To be confirmed"`), and an editable deliverables checklist.

---

## 3. Core Features (Round 2 MVP)

- **Client Request Input:** Large textarea with character counter (`3`–`10,000` chars), sample request loader, and Clear/Reset controls.
- **Confirmed Requirements with Evidence:** Only explicitly stated facts, each paired with a verbatim quotation from the original request.
- **Unclear Requirements:** Flags vague or subjective phrases (e.g., *"modern"*, *"quickly"*, *"all necessary features"*) with the original phrase and why clarification is needed.
- **Missing Decisions:** Highlights omitted details (e.g., deadline, budget, page count, target audience, revision limits) as missing—never as confirmed.
- **Deliverables Extraction:** Distinguishes confirmed deliverables from suggested/unconfirmed items.
- **Prioritised Clarification Questions:** Ranked `High`, `Medium`, and `Low` by delivery impact, with one-click copy per question or for all questions.
- **Editable Project Brief:** Structured brief covering Overview, Objectives, Confirmed Requirements, Deliverables, Constraints, Timeline, Responsibilities, Acceptance Criteria, and Items Requiring Confirmation.
- **Editable Deliverables & Confirmation Checklist:** Toggle completion, edit text inline, remove items, or add custom items.
- **Direct PDF Export & Print:** Download a formatted `BriefReady-Project-Brief.pdf` directly via `jsPDF` (with page numbers, checklist, client answers, and verbatim quotes) or use Print view.
- **Session Persistence:** Auto-saves the current request, analysis, edits, checklist, and client answers in `localStorage` so refreshing the page never loses your work (cleared on **Clear / Reset**).
- **Sticky 4-Step Workflow Navigation:** Frozen top step bar (`Paste Client Request` → `Review Quotes & Gaps` → `Answer & Edit Brief` → `Copy or Save PDF`) with smooth scrolling to every section.
- **Copy Actions:** Copy entire brief (with verbatim original request), individual questions, all questions (with answers), checklist, or the full analysis, with clipboard fallback support.
- **Backend Evidence Verification & Reliability:** Verifies that every AI-cited quotation exists in the client's original request (downgrading/removing unsupported claims with warnings), uses JSON mode (`response_format: {"type": "json_object"}`), retries transient upstream/parse failures, and attaches standard security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

---

## 4. Technology Stack & Architecture

- **Frontend:** React 19, Vite 6, `jsPDF`, plain CSS (`frontend/src/index.css`)
- **Backend:** Python 3.12, FastAPI, Pydantic v2, HTTPX, `python-dotenv`
- **AI Provider:** NVIDIA NIM OpenAI-compatible Chat Completions API (`https://integrate.api.nvidia.com/v1/chat/completions`, verified with `nvidia/nemotron-3.5-lightning-30b-a3b`)

```text
React + Vite Frontend  ──POST /api/analyze──▶  FastAPI Backend
                                                    │
                                       1. Validate input (Pydantic)
                                       2. Call NVIDIA NIM API (HTTPX)
                                       3. Parse & validate JSON + quotes
                                                    │
React Results & Editor ◀──Structured JSON───────────┘
```

### Folder Structure

```text
BriefReady/
├── backend/
│   ├── .env.example          # Environment variable placeholders
│   ├── ai_engine.py          # System prompt, NVIDIA NIM client, quote verification
│   ├── config.py             # Environment settings loader
│   ├── main.py               # FastAPI app, CORS, /api/health, /api/analyze
│   ├── requirements.txt      # Python dependencies
│   ├── schemas.py            # Pydantic request/response models
│   └── tests/
│       └── test_briefready.py
├── frontend/
│   ├── .env.example          # Optional VITE_API_BASE_URL for cross-origin deploy
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js        # Dev proxy (/api -> http://127.0.0.1:8000)
│   ├── public/
│   │   └── triforge-logo.png
│   └── src/
│       ├── App.jsx
│       ├── index.css
│       ├── main.jsx
│       └── utils/
│           ├── formatters.js
│           ├── formatters.test.js
│           └── pdfExport.js
├── docs/
│   └── README.md
├── .gitignore
└── README.md
```

---

## 5. Prerequisites & Local Installation

- **Python:** 3.12+
- **Node.js:** 18+ (tested on Node v26.3.1 / npm 11.16.0)
- **NVIDIA NIM Credentials:** API key, base URL, and model ID configured in `backend/.env`

### Backend Setup

```powershell
cd D:\BriefReady\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Create `backend/.env` (never commit this file) based on `backend/.env.example`:

```env
NVIDIA_API_KEY=your_nvidia_api_key_here
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_MODEL=your_nim_model_id_here
```

> **Note:** `NVIDIA_API_KEY`, `NVIDIA_BASE_URL`, and `NVIDIA_MODEL` are read exclusively by the backend. When `backend/.env` is empty or contains placeholder values, `/api/health` reports `"ai_configured": false` and `/api/analyze` returns HTTP `503` without fabricating results.

### Frontend Setup

```powershell
cd D:\BriefReady\frontend
npm install
```

---

## 6. Running the Application Locally

Start the **Backend** (from `D:\BriefReady`):

```powershell
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Start the **Frontend** (in a second terminal, from `D:\BriefReady`):

```powershell
npm --prefix frontend run dev
```

Open `http://localhost:5173` in your browser. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.

---

## 7. API Endpoints

- `GET /` — Returns welcome status JSON.
- `GET /api/health` — Returns `{ "status": "ok", "message": "BriefReady backend is running", "ai_configured": <bool> }`.
- `POST /api/analyze` — Accepts `{ "request_text": "..." }` (`3`–`10,000` chars). Calls NVIDIA NIM, validates JSON with Pydantic, verifies verbatim evidence quotes against `request_text`, and returns structured analysis JSON.
  - `422`: Empty, too-short, or over-length input.
  - `503`: NVIDIA NIM credentials/model not configured.
  - `504`: NVIDIA NIM request timeout.
  - `502`: Upstream AI error or malformed AI JSON.

---

## 8. Testing

Run **Backend tests** (13 unit & API tests covering validation, 5 client request scenarios, unsupported evidence rejection, malformed JSON, and timeouts):

```powershell
.\backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
```

Run **Frontend tests & production build**:

```powershell
npm --prefix frontend test
npm --prefix frontend run build
```

---

## 9. Security & Privacy

- `NVIDIA_API_KEY` is stored only in `backend/.env` (excluded via `.gitignore`) and is never logged, exposed to the frontend, or returned in API responses.
- User requests are processed statelessly in memory without persistent tracking or databases.
- CORS is restricted via `CORS_ORIGINS` (defaults to local Vite dev/preview origins).

---

## 10. Known Limitations

- Live AI analysis requires valid `NVIDIA_API_KEY`, `NVIDIA_BASE_URL`, and `NVIDIA_MODEL` values in `backend/.env`.
- Stateless MVP: refreshing the browser clears the current brief and checklist (no user accounts or database persistence).
- Single-message analysis per request.

---

## 11. Deployment Instructions

1. **Backend (Render / Railway / Fly.io):**
   - Root directory: `backend`
   - Build command: `pip install -r requirements.txt`
   - Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - Environment variables: `NVIDIA_API_KEY`, `NVIDIA_BASE_URL`, `NVIDIA_MODEL`, `CORS_ORIGINS=https://<your-frontend-domain>`
2. **Frontend (Vercel / Netlify):**
   - Root directory: `frontend`
   - Build command: `npm run build`
   - Output directory: `dist`
   - Environment variable: `VITE_API_BASE_URL=https://<your-backend-domain>`
3. **Verification:** Open the deployed URL in an incognito window, confirm the header badge shows `Backend & AI Ready`, and run an end-to-end analysis, edit, and copy check.

---

## 12. Planned Round 3 Improvements

1. **Multi-Message Conversation Consolidation:** Analyse a thread of client emails/chats together and reconcile evolving requirements.
2. **Exportable PDF / DOCX Briefs:** Generate client-ready downloadable project briefs and sign-off checklists.
3. **Scope Comparison (Diff) Mode:** Compare an approved baseline brief against a new client message to highlight scope creep.

---

## 13. Team – TRIFORGE

- **Team Leader & Project Manager:** Problem research, planning, coordination, documentation, and presentation.
- **Koushik (Backend & AI Integration Lead):** FastAPI backend, NVIDIA NIM integration, prompt engineering, Pydantic validation, evidence verification, and API security.
- **Siva Rao / Bobby (Frontend, Product Development & QA Lead):** React + Vite UI, editable brief and checklist, copy workflows, responsive layout, and QA testing.
