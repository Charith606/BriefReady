"""Comprehensive automated tests for the BriefReady FastAPI backend."""

import json
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from ai_engine import extract_json_from_text, validate_and_normalize_analysis, verify_quote_in_request
from config import Settings
from main import app


def _configured_settings() -> Settings:
    return Settings(
        nvidia_api_key="nvapi-test-secret-do-not-leak",
        nvidia_base_url="https://integrate.api.nvidia.com/v1",
        nvidia_model="test/model-id",
        cors_origins=["http://localhost:5173"],
        max_request_length=10000,
        min_request_length=3,
        nvidia_timeout_seconds=10.0,
    )


def _unconfigured_settings() -> Settings:
    return Settings(
        nvidia_api_key="",
        nvidia_base_url="",
        nvidia_model="",
        cors_origins=["http://localhost:5173"],
        max_request_length=10000,
        min_request_length=3,
        nvidia_timeout_seconds=10.0,
    )


def _mock_nim_http_response(payload_dict: dict) -> httpx.Response:
    return httpx.Response(
        status_code=200,
        json={"choices": [{"message": {"content": json.dumps(payload_dict)}}]},
    )


class BriefReadyBackendTests(unittest.TestCase):
    """Test suite covering validation, AI parsing, evidence verification, and API endpoints."""

    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_health_endpoint(self) -> None:
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "ok")
        self.assertIn("ai_configured", data)

    def test_empty_and_short_and_long_input_validation(self) -> None:
        for bad_text in ["", "   ", "ab", "x" * 10001]:
            res = self.client.post("/api/analyze", json={"request_text": bad_text})
            self.assertEqual(res.status_code, 422, f"Expected 422 for {len(bad_text)} chars")

    def test_missing_api_key_returns_503_without_secrets(self) -> None:
        with patch("main.get_settings", return_value=_unconfigured_settings()):
            res = self.client.post(
                "/api/analyze",
                json={"request_text": "Build a modern website for my clothing business quickly."},
            )
        self.assertEqual(res.status_code, 503)
        self.assertIn("not configured", res.json()["detail"])

    def test_scenario_1_vague_clothing_website(self) -> None:
        req = "Build a modern website for my clothing business quickly."
        ai_payload = {
            "confirmed_requirements": [
                {"item": "Website for a clothing business", "evidence": "website for my clothing business"}
            ],
            "unclear_requirements": [
                {
                    "item": "Modern design",
                    "evidence": "modern",
                    "reason": "Subjective visual style; needs reference sites or brand guidelines.",
                },
                {
                    "item": "Quick delivery",
                    "evidence": "quickly",
                    "reason": "No concrete launch date or milestone timeline provided.",
                },
            ],
            "missing_decisions": [
                {"item": "Budget", "reason": "Determines scope and platform choice."},
                {"item": "Number of pages and e-commerce needs", "reason": "Catalog vs checkout changes effort."},
            ],
            "deliverables": [
                {"item": "Website for clothing business", "status": "confirmed", "evidence": "website for my clothing business"}
            ],
            "clarification_questions": [
                {"question": "What is your target launch date?", "priority": "High"},
                {"question": "Do you need online checkout or a showcase site?", "priority": "High"},
                {"question": "Can you share 2-3 reference websites you consider modern?", "priority": "Medium"},
            ],
            "project_brief": {
                "overview": "Website for a clothing business.",
                "objectives": ["Establish an online presence for the clothing business"],
                "requirements": ["Website for a clothing business"],
                "deliverables": ["Website for clothing business"],
                "constraints": ["To be confirmed"],
                "timeline": "To be confirmed",
                "responsibilities": ["To be confirmed"],
                "acceptance_criteria": ["To be confirmed"],
                "pending_decisions": ["Budget", "Number of pages and e-commerce needs"],
            },
        }
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_nim_http_response(ai_payload)),
        ):
            res = self.client.post("/api/analyze", json={"request_text": req})

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["confirmed_requirements"]), 1)
        self.assertEqual(data["confirmed_requirements"][0]["evidence"], "website for my clothing business")
        self.assertEqual(len(data["unclear_requirements"]), 2)
        self.assertEqual(data["project_brief"]["timeline"], "To be confirmed")
        self.assertTrue(len(data["checklist"]) >= 1)

    def test_scenario_2_react_portfolio_with_deadline(self) -> None:
        req = (
            "Create a five-page portfolio website using React. Include a contact page and an "
            "about page. Delivery is required by 15 January."
        )
        ai_payload = {
            "confirmed_requirements": [
                {"item": "Five-page portfolio website", "evidence": "five-page portfolio website"},
                {"item": "Built using React", "evidence": "using React"},
                {"item": "Include contact and about pages", "evidence": "Include a contact page and an about page"},
                {"item": "Deadline of 15 January", "evidence": "Delivery is required by 15 January"},
            ],
            "unclear_requirements": [
                {"item": "Remaining 3 pages", "evidence": "five-page portfolio website", "reason": "Only 2 of 5 pages are named."}
            ],
            "missing_decisions": [
                {"item": "Budget", "reason": "Not stated."},
                {"item": "Content and copy ownership", "reason": "Who provides text and portfolio assets."},
            ],
            "deliverables": [
                {"item": "Five-page React portfolio website", "status": "confirmed", "evidence": "five-page portfolio website using React"}
            ],
            "clarification_questions": [
                {"question": "What are the other three pages besides Contact and About?", "priority": "High"}
            ],
            "project_brief": {
                "overview": "Five-page React portfolio website due by 15 January.",
                "timeline": "15 January",
            },
        }
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_nim_http_response(ai_payload)),
        ):
            res = self.client.post("/api/analyze", json={"request_text": req})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["confirmed_requirements"]), 4)
        self.assertEqual(data["project_brief"]["timeline"], "15 January")

    def test_scenario_3_ecommerce_with_budget(self) -> None:
        req = (
            "Develop an e-commerce website with product listings, shopping cart and payment "
            "integration. The budget is 50,000 INR."
        )
        ai_payload = {
            "confirmed_requirements": [
                {"item": "E-commerce website with product listings and cart", "evidence": "e-commerce website with product listings, shopping cart"},
                {"item": "Payment integration", "evidence": "payment integration"},
                {"item": "Budget of 50,000 INR", "evidence": "budget is 50,000 INR"},
            ],
            "unclear_requirements": [],
            "missing_decisions": [{"item": "Deadline", "reason": "No delivery date specified."}],
            "deliverables": [{"item": "E-commerce website", "status": "confirmed", "evidence": "e-commerce website"}],
            "clarification_questions": [{"question": "Which payment gateway do you prefer?", "priority": "High"}],
            "project_brief": {"overview": "E-commerce website with 50,000 INR budget.", "timeline": "To be confirmed"},
        }
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_nim_http_response(ai_payload)),
        ):
            res = self.client.post("/api/analyze", json={"request_text": req})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.json()["confirmed_requirements"]), 3)

    def test_scenario_4_ambiguous_words(self) -> None:
        req = "Make a simple, attractive and user-friendly application with all necessary features."
        ai_payload = {
            "confirmed_requirements": [],
            "unclear_requirements": [
                {"item": "Simple", "evidence": "simple", "reason": "Unclear scope of simplicity."},
                {"item": "Attractive", "evidence": "attractive", "reason": "Subjective aesthetic term."},
                {"item": "User-friendly", "evidence": "user-friendly", "reason": "Lacks measurable UX criteria."},
                {"item": "All necessary features", "evidence": "all necessary features", "reason": "Open-ended scope."},
            ],
            "missing_decisions": [{"item": "Target platform", "reason": "Web, mobile, or desktop not specified."}],
            "deliverables": [],
            "clarification_questions": [{"question": "What core problem should the application solve?", "priority": "High"}],
            "project_brief": {"overview": "To be confirmed", "timeline": "To be confirmed"},
        }
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_nim_http_response(ai_payload)),
        ):
            res = self.client.post("/api/analyze", json={"request_text": req})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["confirmed_requirements"]), 0)
        self.assertEqual(len(data["unclear_requirements"]), 4)

    def test_scenario_5_detailed_request(self) -> None:
        req = (
            "Build a B2B SaaS marketing site in Next.js with 4 pages (Home, Pricing, Docs, Contact). "
            "Client will provide all copy and brand assets. Freelancer handles design, development, "
            "and Vercel deployment. Budget is $4,000 and launch is 1 March."
        )
        ai_payload = {
            "confirmed_requirements": [
                {"item": "B2B SaaS marketing site in Next.js", "evidence": "B2B SaaS marketing site in Next.js"},
                {"item": "4 pages: Home, Pricing, Docs, Contact", "evidence": "4 pages (Home, Pricing, Docs, Contact)"},
                {"item": "Budget is $4,000", "evidence": "Budget is $4,000"},
                {"item": "Launch on 1 March", "evidence": "launch is 1 March"},
            ],
            "unclear_requirements": [],
            "missing_decisions": [{"item": "Revision limits", "reason": "Number of feedback rounds not stated."}],
            "deliverables": [
                {"item": "4-page Next.js marketing site deployed on Vercel", "status": "confirmed", "evidence": "Vercel deployment"}
            ],
            "clarification_questions": [{"question": "How many rounds of revisions are included?", "priority": "Medium"}],
            "project_brief": {
                "overview": "4-page B2B SaaS marketing site in Next.js.",
                "timeline": "1 March",
                "responsibilities": ["Client: provide copy and brand assets", "Freelancer: design, dev, Vercel deploy"],
            },
        }
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_nim_http_response(ai_payload)),
        ):
            res = self.client.post("/api/analyze", json={"request_text": req})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.json()["confirmed_requirements"]), 4)

    def test_unsupported_evidence_is_rejected_and_flagged(self) -> None:
        req = "Build a website for my bakery."
        raw = {
            "confirmed_requirements": [
                {"item": "Bakery website", "evidence": "website for my bakery"},
                {"item": "Budget is $10,000", "evidence": "Client agreed to $10,000 budget"},
            ],
            "deliverables": [
                {"item": "Mobile app", "status": "confirmed", "evidence": "iOS and Android app"}
            ],
        }
        validated = validate_and_normalize_analysis(raw, req)
        self.assertEqual(len(validated.confirmed_requirements), 1)
        self.assertEqual(validated.confirmed_requirements[0].item, "Bakery website")
        self.assertEqual(validated.deliverables[0].status, "suggested")
        self.assertEqual(len(validated.validation_warnings), 2)

    def test_invalid_ai_json_returns_502(self) -> None:
        bad_resp = httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"content": "Not valid JSON at all"}}]},
        )
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(return_value=bad_resp),
        ):
            res = self.client.post("/api/analyze", json={"request_text": "Build a website."})
        self.assertEqual(res.status_code, 502)

    def test_nvidia_timeout_returns_504(self) -> None:
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "ai_engine.httpx.AsyncClient.post",
            new=AsyncMock(side_effect=httpx.ReadTimeout("timed out")),
        ):
            res = self.client.post("/api/analyze", json={"request_text": "Build a website."})
        self.assertEqual(res.status_code, 504)

    def test_extract_json_with_markdown_fences(self) -> None:
        fenced = '```json\n{"confirmed_requirements": []}\n```'
        parsed = extract_json_from_text(fenced)
        self.assertEqual(parsed, {"confirmed_requirements": []})

    def test_verify_quote_in_request(self) -> None:
        self.assertTrue(verify_quote_in_request("clothing business", "Build a website for my clothing business."))
        self.assertTrue(verify_quote_in_request('"modern"', "Build a modern website for my clothing business."))
        self.assertFalse(verify_quote_in_request("budget $5000", "Build a website for my clothing business."))

    def test_checklist_downgrades_confirmed_without_verified_basis(self) -> None:
        validated = validate_and_normalize_analysis(
            {
                "confirmed_requirements": [],
                "deliverables": [],
                "checklist": [{"text": "Launch payment gateway", "status": "confirmed"}],
            },
            "Build a website quickly.",
        )
        self.assertEqual(validated.checklist[0].status, "to_be_confirmed")

    def test_cors_origins_strip_trailing_slash(self) -> None:
        import os
        from config import get_settings

        with patch.dict(os.environ, {"CORS_ORIGINS": "https://example.vercel.app/, http://localhost:5173/"}):
            s = get_settings()
        self.assertEqual(s.cors_origins, ["https://example.vercel.app", "http://localhost:5173"])

    def test_clarification_question_example_and_synthesize_endpoint(self) -> None:
        validated = validate_and_normalize_analysis(
            {
                "clarification_questions": [
                    {
                        "question": "What is your target launch date?",
                        "priority": "High",
                        "example": "e.g., Launch MVP in 4 weeks",
                    }
                ]
            },
            "Build a website quickly.",
        )
        self.assertEqual(validated.clarification_questions[0].example, "e.g., Launch MVP in 4 weeks")

        synth_payload = {
            "project_brief": {
                "overview": "A 5-page clothing storefront launching in 4 weeks.",
                "objectives": ["Sell seasonal apparel online"],
                "requirements": ["Responsive storefront"],
                "deliverables": ["5-page website with checkout"],
                "constraints": ["Budget $2,000"],
                "timeline": "4 weeks",
                "responsibilities": ["Client provides product photos"],
                "acceptance_criteria": ["Mobile-friendly checkout passes test order"],
                "pending_decisions": ["None"],
            },
            "checklist": [
                {"text": "Build 5-page responsive storefront", "status": "confirmed"},
            ],
        }
        with patch("main.get_settings", return_value=_configured_settings()), patch(
            "httpx.AsyncClient.post",
            new=AsyncMock(return_value=_mock_nim_http_response(synth_payload)),
        ):
            res = self.client.post(
                "/api/synthesize",
                json={
                    "original_request": "Build a modern website for my clothing business quickly.",
                    "qa_pairs": [
                        {
                            "question": "What is your target launch date?",
                            "priority": "High",
                            "answer": "4 weeks",
                        }
                    ],
                },
            )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["project_brief"]["timeline"], "4 weeks")
        self.assertEqual(data["checklist"][0]["text"], "Build 5-page responsive storefront")


if __name__ == "__main__":
    unittest.main()
