import json
import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path


SKILL_DIR = Path(__file__).resolve().parents[1]
SCRIPT = SKILL_DIR / "scripts" / "messaging_workflow.py"


def evidence(ref_id: str, claim: str) -> dict:
    return {
        "id": ref_id,
        "tenant_id": "11111111-1111-4111-8111-111111111111",
        "source_type": "public_web",
        "source_id": f"source-{ref_id}",
        "claim": claim,
        "captured_at": "2026-09-01T10:00:00Z",
        "confidence": 0.9,
    }


def base_case() -> dict:
    return {
        "context": {
            "tenant_id": "11111111-1111-4111-8111-111111111111",
            "actor_id": "22222222-2222-4222-8222-222222222222",
            "agent_id": "zhibi",
            "workflow_run_id": "33333333-3333-4333-8333-333333333333",
            "skill_run_id": "44444444-4444-4444-8444-444444444444",
            "product_profile_version": "profile/1",
            "product_profile_fingerprint": "a" * 64,
            "idempotency_key": "sales-message-0001",
            "as_of": "2026-09-01T18:00:00+08:00",
        },
        "data": {
            "schema_version": "manufacturing-export-sales-message-input/v1",
            "trigger_type": "human_request",
            "trigger_ref": "human-request-1",
            "trigger_binding": {
                "kind": "human_request",
                "request_ref": "human-request-1",
                "actor_id": "22222222-2222-4222-8222-222222222222",
            },
            "intent": "cold",
            "conversation_state": "COLD",
            "channel_format": "email",
            "language": "en",
            "objective": "ask for one non-confidential drawing",
            "seller_context": {
                "sector": "manufacturing_export",
                "product_profile_ref": "product-profile-1",
                "approved_claim_refs": ["ev-cert"],
                "protected_tokens": ["IATF 16949"],
                "approved_commercial_term_refs": [],
            },
            "target_context": {
                "company_id": "company-1",
                "contact_id": "contact-1",
                "verified_role": "procurement_manager",
                "adaptation_evidence": [
                    {
                        "dimension": "formality",
                        "value": "formal",
                        "evidence_layer": "company",
                        "evidence_ref": "ev-site",
                        "confidence": 0.7,
                    }
                ],
            },
            "conversation_context": {
                "buyer_message": None,
                "buyer_question_ids": [],
                "previous_message_refs": [],
                "previous_message_bodies": [],
                "followup_value_delta": None,
                "followup_value_delta_ref": None,
                "contact_state": "ACTIVE",
            },
            "commercial_context": {"terms": []},
        },
        "evidence_refs": [
            evidence("ev-site", "The company added an EV thermal-management line."),
            evidence("ev-cert", "The seller holds IATF 16949 certification."),
        ],
    }


def concise_message() -> dict:
    return {
        "subject": "EV thermal-management aluminum parts",
        "body": (
            "Hi Anna,\n\n"
            "I noticed your team recently added an EV thermal-management line.\n\n"
            "We hold IATF 16949.\n\n"
            "Would you be open to sharing one non-confidential drawing for an initial feasibility check?"
        ),
        "signature": "Best regards,\nMing",
        "cta": "Would you be open to sharing one non-confidential drawing for an initial feasibility check?",
        "information_units": ["premise", "relevance", "proof", "cta"],
        "claim_refs": ["ev-cert"],
        "answered_question_ids": [],
        "protected_tokens_used": ["IATF 16949"],
        "adaptations": [
            {
                "dimension": "formality",
                "value": "formal",
                "evidence_layer": "company",
                "evidence_ref": "ev-site",
            }
        ],
        "concessions": [],
        "assertions": [
            {
                "text_span": "I noticed your team recently added an EV thermal-management line.",
                "kind": "buyer_fact",
                "evidence_ref": "ev-site",
                "commercial_term_ref": None,
                "unresolved_unknown_id": None,
            },
            {
                "text_span": "We hold IATF 16949.",
                "kind": "product_claim",
                "evidence_ref": "ev-cert",
                "commercial_term_ref": None,
                "unresolved_unknown_id": None,
            },
        ],
        "commercial_term_refs_used": [],
        "followup_delta_ref": None,
        "followup_delta_span": None,
        "outbound_asks": [{
            "text_span": "Would you be open to sharing one non-confidential drawing for an initial feasibility check?",
            "kind": "primary_cta",
            "related_buyer_question_id": None,
        }],
        "answers": [],
        "language_review": {"mode": "deterministic_en_rules", "reviewer_ref": None},
        "unresolved_unknowns": [],
    }


class WorkflowCliTests(unittest.TestCase):
    def run_cli(self, *args: str, case=None, message=None):
        with tempfile.TemporaryDirectory() as temp_dir:
            temp = Path(temp_dir)
            command = [sys.executable, str(SCRIPT), *args]
            if case is not None:
                case_path = temp / "case.json"
                case_path.write_text(json.dumps(case), encoding="utf-8")
                command.extend(["--case", str(case_path)])
            if message is not None:
                message_path = temp / "message.json"
                message_path.write_text(json.dumps(message), encoding="utf-8")
                command.extend(["--message", str(message_path)])
            completed = subprocess.run(command, text=True, capture_output=True, check=False)
            try:
                payload = json.loads(completed.stdout)
            except json.JSONDecodeError:
                payload = {"raw_stdout": completed.stdout, "raw_stderr": completed.stderr}
            return completed.returncode, payload

    def test_plan_routes_cold_generation_without_send_steps(self):
        code, result = self.run_cli("plan", case=base_case())
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "DONE")
        self.assertTrue(result["steps"])
        for step in result["steps"]:
            self.assertEqual(set(step), {"why", "cmd", "expect", "on_fail"})
            self.assertNotIn("outreach.send", step["cmd"])
            self.assertNotIn("send-message", step["cmd"])
            self.assertNotIn("schedule", step["cmd"])
            self.assertNotIn("<", step["cmd"])

    def test_prepare_draft_returns_the_agent_fill_contract(self):
        code, result = self.run_cli("prepare-draft", case=base_case())
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "DONE")
        self.assertEqual(
            set(result["draft_contract"]),
            {
                "subject",
                "body",
                "signature",
                "cta",
                "information_units",
                "claim_refs",
                "answered_question_ids",
                "protected_tokens_used",
                "adaptations",
                "concessions",
                "assertions",
                "commercial_term_refs_used",
                "followup_delta_ref",
                "followup_delta_span",
                "outbound_asks",
                "answers",
                "language_review",
                "unresolved_unknowns",
            },
        )
        bindings = result.get("result_bindings", {})
        self.assertEqual(len(bindings.get("input_fingerprint", "")), 64)
        self.assertEqual(bindings.get("product_profile_fingerprint"), "a" * 64)
        self.assertEqual(bindings.get("trigger_binding", {}).get("kind"), "human_request")
        serialized = json.dumps(result).lower()
        self.assertNotIn("outreach.send", serialized)
        self.assertNotIn("send_job_id", serialized)
        self.assertNotIn("provider_payload", serialized)

    def test_prepare_draft_cannot_bypass_input_gates(self):
        case = base_case()
        case["data"]["intent"] = "followup"
        case["data"]["conversation_state"] = "SILENT_FOLLOWUP"
        code, result = self.run_cli("prepare-draft", case=case)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("missing_followup_value_delta", result["reasons"])

    def test_plan_shell_quotes_case_paths_with_spaces(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            case_path = Path(temp_dir) / "case with spaces.json"
            case_path.write_text(json.dumps(base_case()), encoding="utf-8")
            completed = subprocess.run(
                [sys.executable, str(SCRIPT), "plan", "--case", str(case_path)],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(completed.returncode, 0)
            result = json.loads(completed.stdout)
            for step in result["steps"]:
                self.assertIn(f"'{case_path}'", step["cmd"])

    def test_followup_without_new_value_must_continue(self):
        case = base_case()
        case["data"]["intent"] = "followup"
        case["data"]["conversation_state"] = "SILENT_FOLLOWUP"
        code, result = self.run_cli("check-input", case=case)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("missing_followup_value_delta", result["reasons"])

    def test_missing_upstream_trigger_binding_must_continue(self):
        case = base_case()
        del case["data"]["trigger_ref"]
        code, result = self.run_cli("check-input", case=case)
        self.assertNotEqual(code, 0)
        self.assertEqual(result["status"], "BLOCKED")
        self.assertIn("case_schema_invalid", result["reasons"])

    def test_input_evidence_references_must_close_against_envelope(self):
        case = base_case()
        case["evidence_refs"] = [ref for ref in case["evidence_refs"] if ref["id"] != "ev-site"]
        code, result = self.run_cli("check-input", case=case)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unresolved_input_evidence_ref:ev-site", result["reasons"])

    def test_cli_rejects_cross_tenant_and_trigger_lineage_mismatch(self):
        case = base_case()
        case["evidence_refs"][0]["tenant_id"] = "foreign-tenant"
        case["data"]["trigger_binding"]["request_ref"] = "other-request"
        code, result = self.run_cli("check-input", case=case)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("evidence_tenant_lineage_mismatch", result["reasons"])
        self.assertIn("trigger_ref_lineage_mismatch", result["reasons"])

    def test_opt_out_blocks_sales_message_generation(self):
        case = base_case()
        case["data"]["conversation_state"] = "OPT_OUT"
        case["data"]["conversation_context"]["contact_state"] = "OPT_OUT"
        code, result = self.run_cli("check-input", case=case)
        self.assertNotEqual(code, 0)
        self.assertEqual(result.get("status"), "BLOCKED")

    def test_check_message_cannot_bypass_opt_out_gate(self):
        case = base_case()
        case["data"]["conversation_state"] = "OPT_OUT"
        case["data"]["conversation_context"]["contact_state"] = "OPT_OUT"
        code, result = self.run_cli("check-message", case=case, message=concise_message())
        self.assertNotEqual(code, 0)
        self.assertEqual(result.get("status"), "BLOCKED")

    def test_failed_case_read_is_blocked_not_absent(self):
        completed = subprocess.run(
            [sys.executable, str(SCRIPT), "check-input", "--case", "/definitely/missing/case.json"],
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertNotEqual(completed.returncode, 0)
        try:
            result = json.loads(completed.stdout)
        except json.JSONDecodeError:
            result = {}
        self.assertEqual(result.get("status"), "BLOCKED")
        self.assertIn("case_read_failed", result.get("reasons", []))

    def test_malformed_nested_input_returns_blocked_json(self):
        case = base_case()
        case["data"]["commercial_context"]["terms"] = ["not-an-object"]
        code, result = self.run_cli("check-input", case=case)
        self.assertNotEqual(code, 0)
        self.assertEqual(result.get("status"), "BLOCKED")
        self.assertIn("case_schema_invalid", result.get("reasons", []))

    def test_unknown_input_fields_and_wrong_agent_are_blocked(self):
        case = base_case()
        case["data"]["send_job_id"] = "forbidden"
        case["context"]["agent_id"] = "feishu"
        code, result = self.run_cli("plan", case=case)
        self.assertNotEqual(code, 0)
        self.assertEqual(result.get("status"), "BLOCKED")
        self.assertIn("case_schema_invalid", result.get("reasons", []))

    def test_missing_schema_validator_runtime_returns_blocked_json(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            case_path = Path(temp_dir) / "case.json"
            case_path.write_text(json.dumps(base_case()), encoding="utf-8")
            completed = subprocess.run(
                [sys.executable, str(SCRIPT), "check-input", "--case", str(case_path)],
                text=True,
                capture_output=True,
                check=False,
                env={"PATH": "/usr/bin:/bin"},
            )
            self.assertNotEqual(completed.returncode, 0)
            try:
                result = json.loads(completed.stdout)
            except json.JSONDecodeError:
                result = {}
            self.assertEqual(result.get("status"), "BLOCKED")
            self.assertIn("input_schema_validator_failed", result.get("reasons", []))

    def test_concise_grounded_cold_email_is_done(self):
        code, result = self.run_cli("check-message", case=base_case(), message=concise_message())
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "DONE")
        self.assertEqual(result["quality_source"], "mobile_text_estimate")
        self.assertLessEqual(result["metrics"]["viewport_fill_ratio"], 0.65)

    def test_101_word_cold_email_cannot_self_declare_mobile_friendly(self):
        message = concise_message()
        message["body"] = " ".join(["word"] * 100) + " IATF 16949?"
        message["cta"] = "IATF 16949?"
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("cold_email_exceeds_hard_word_budget", result["reasons"])

    def test_buyer_question_must_be_answered_first(self):
        case = base_case()
        case["data"]["intent"] = "reply"
        case["data"]["conversation_state"] = "ENGAGED"
        case["data"]["conversation_context"]["buyer_message"] = "What is your MOQ?"
        case["data"]["conversation_context"]["buyer_question_ids"] = ["q-moq"]
        message = concise_message()
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("buyer_question_not_answered", result["reasons"])

    def test_protected_trade_tokens_must_survive_exactly(self):
        message = concise_message()
        message["body"] = message["body"].replace("IATF 16949", "our automotive quality certificate")
        message["protected_tokens_used"] = []
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("protected_token_missing:IATF 16949", result["reasons"])

    def test_approved_claim_still_requires_envelope_evidence(self):
        case = base_case()
        case["data"]["seller_context"]["approved_claim_refs"].append("ev-ghost")
        message = concise_message()
        message["claim_refs"].append("ev-ghost")
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unresolved_input_evidence_ref:ev-ghost", result["reasons"])

    def test_commercial_language_requires_an_explicit_term_or_unknown_mapping(self):
        message = concise_message()
        message["body"] += "\n\nOur MOQ is 1,000 units."
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unmapped_commercial_language", result["reasons"])

    def test_every_declarative_sales_sentence_requires_an_assertion_mapping(self):
        message = concise_message()
        message["body"] += "\n\nWe are the market leader."
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unmapped_declarative_sentence", result["reasons"])

    def test_assertion_kinds_cannot_downgrade_guarantees_or_commercial_facts(self):
        message = concise_message()
        guarantee = "We guarantee the highest quality in the market."
        message["body"] += f"\n\n{guarantee}"
        message["assertions"].append({
            "text_span": guarantee,
            "kind": "hypothesis",
            "evidence_ref": "ev-cert",
            "commercial_term_ref": None,
            "unresolved_unknown_id": None,
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("prohibited_hypothesis_downgrade", result["reasons"])

        message = concise_message()
        moq = "Our MOQ is 1,000 units."
        message["body"] += f"\n\n{moq}"
        message["assertions"].append({
            "text_span": moq,
            "kind": "commercial_unknown",
            "evidence_ref": None,
            "commercial_term_ref": None,
            "unresolved_unknown_id": "unknown-moq",
        })
        message["unresolved_unknowns"].append({
            "id": "unknown-moq", "kind": "commercial",
            "description": "MOQ has not been approved.", "review_required": True,
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("commercial_unknown_stated_as_fact", result["reasons"])

    def test_commercial_unknown_id_must_exist_in_the_registry(self):
        message = concise_message()
        unknown = "The MOQ is not yet approved."
        message["body"] += f"\n\n{unknown}"
        message["assertions"].append({
            "text_span": unknown, "kind": "commercial_unknown", "evidence_ref": None,
            "commercial_term_ref": None, "unresolved_unknown_id": "does-not-exist",
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("commercial_unknown_registry_mismatch:does-not-exist", result["reasons"])

    def test_followup_must_use_its_delta_and_differ_from_the_prior_body(self):
        case = base_case()
        case["data"]["intent"] = "followup"
        case["data"]["conversation_state"] = "SILENT_FOLLOWUP"
        case["data"]["conversation_context"]["followup_value_delta"] = "A new tolerance audit is available."
        case["data"]["conversation_context"]["followup_value_delta_ref"] = "ev-delta"
        case["data"]["conversation_context"]["previous_message_bodies"] = [concise_message()["body"]]
        case["evidence_refs"].append(evidence("ev-delta", "A new tolerance audit is available."))
        message = concise_message()
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("followup_delta_not_used", result["reasons"])
        self.assertIn("followup_too_similar_to_prior_message", result["reasons"])

    def test_followup_budget_is_enforced_beyond_cold_email(self):
        case = base_case()
        case["data"]["intent"] = "followup"
        case["data"]["conversation_state"] = "SILENT_FOLLOWUP"
        case["data"]["conversation_context"]["followup_value_delta"] = "A new tolerance audit is available."
        case["data"]["conversation_context"]["followup_value_delta_ref"] = "ev-delta"
        case["evidence_refs"].append(evidence("ev-delta", "A new tolerance audit is available."))
        message = concise_message()
        message["body"] += "\n\nA new tolerance audit is available. " + "relevant update " * 30
        message["assertions"].append({
            "text_span": "A new tolerance audit is available.",
            "kind": "buyer_fact",
            "evidence_ref": "ev-delta",
            "commercial_term_ref": None,
            "unresolved_unknown_id": None,
        })
        message["followup_delta_ref"] = "ev-delta"
        message["followup_delta_span"] = "A new tolerance audit is available."
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("followup_email_exceeds_target_content_budget", result["reasons"])

    def test_cjk_copy_reports_character_units_and_enforces_the_budget(self):
        case = base_case()
        case["data"]["seller_context"]["approved_claim_refs"] = []
        case["data"]["seller_context"]["protected_tokens"] = []
        message = concise_message()
        core = "制造业采购沟通" * 30
        cta = "是否愿意进一步交流？"
        message["body"] = f"{core}\n\n{cta}"
        message["cta"] = cta
        message["claim_refs"] = []
        message["protected_tokens_used"] = []
        message["assertions"] = [{
            "text_span": core,
            "kind": "hypothesis",
            "evidence_ref": None,
            "commercial_term_ref": None,
            "unresolved_unknown_id": None,
        }]
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertGreater(result["metrics"]["cjk_character_count"], 100)
        self.assertGreater(result["metrics"]["content_unit_count"], 75)
        self.assertIn("cold_email_exceeds_target_word_budget", result["reasons"])

    def test_country_prior_cannot_assert_person_preference(self):
        message = concise_message()
        message["adaptations"] = [
            {
                "dimension": "person_price_sensitivity",
                "value": "high",
                "evidence_layer": "country_prior",
                "evidence_ref": "ev-site",
            }
        ]
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("country_prior_overreach:person_price_sensitivity", result["reasons"])

    def test_conversation_evidence_beats_public_person_signal(self):
        case = base_case()
        case["data"]["target_context"]["adaptation_evidence"].extend([
            {
                "dimension": "formality", "value": "neutral", "evidence_layer": "person_signal",
                "evidence_ref": "ev-person-signal", "confidence": 0.6,
            },
            {
                "dimension": "formality", "value": "informal", "evidence_layer": "conversation",
                "evidence_ref": "ev-conversation", "confidence": 0.9,
            },
        ])
        case["evidence_refs"].extend([
            evidence("ev-person-signal", "The public profile uses neutral language."),
            evidence("ev-conversation", "The person used informal language in this conversation."),
        ])
        message = concise_message()
        message["adaptations"] = [{
            "dimension": "formality", "value": "neutral", "evidence_layer": "person_signal",
            "evidence_ref": "ev-person-signal",
        }]
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("adaptation_ignored_higher_priority:formality", result["reasons"])

    def test_all_questions_are_mapped_and_answers_precede_the_cta(self):
        message = concise_message()
        message["body"] += "\n\nCan you also share your annual budget?"
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unmapped_outbound_question", result["reasons"])

        case = base_case()
        case["data"]["intent"] = "reply"
        case["data"]["conversation_state"] = "ENGAGED"
        case["data"]["conversation_context"]["buyer_message"] = "What is your MOQ?"
        case["data"]["conversation_context"]["buyer_question_ids"] = ["q-moq"]
        message = concise_message()
        answer = "The MOQ is not yet approved."
        message["body"] += f"\n\n{answer}"
        message["assertions"].append({
            "text_span": answer, "kind": "commercial_unknown", "evidence_ref": None,
            "commercial_term_ref": None, "unresolved_unknown_id": "unknown-moq",
        })
        message["answered_question_ids"] = ["q-moq"]
        message["answers"] = [{"buyer_question_id": "q-moq", "answer_span": answer}]
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("buyer_answer_after_cta:q-moq", result["reasons"])

    def test_extra_imperative_request_is_treated_as_an_unmapped_ask(self):
        message = concise_message()
        request = "Please also share your annual forecast."
        message["body"] += f"\n\n{request}"
        message["assertions"].append({
            "text_span": request, "kind": "hypothesis", "evidence_ref": "ev-site",
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unmapped_imperative_request", result["reasons"])

    def test_non_english_claims_require_qualified_language_review(self):
        case = base_case()
        case["data"]["language"] = "zh-CN"
        message = concise_message()
        claim = "我们保证行业最高品质。"
        cta = "是否愿意进一步交流？"
        message["body"] = f"{claim}\n\n{cta}"
        message["cta"] = cta
        message["outbound_asks"] = [{"text_span": cta, "kind": "primary_cta", "related_buyer_question_id": None}]
        message["assertions"] = [{
            "text_span": claim, "kind": "hypothesis", "evidence_ref": "ev-site",
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        }]
        message["claim_refs"] = []
        message["protected_tokens_used"] = []
        case["data"]["seller_context"]["protected_tokens"] = []
        message["language_review"] = {"mode": "deterministic_en_rules", "reviewer_ref": None}
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("non_english_copy_requires_qualified_review", result["reasons"])

    def test_english_locale_rejects_non_latin_script_without_review(self):
        message = concise_message()
        claim = "Мы гарантируем самое высокое качество."
        message["body"] = f"{claim}\n\n{message['cta']}"
        message["assertions"] = [{
            "text_span": claim, "kind": "hypothesis", "evidence_ref": "ev-site",
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        }]
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("non_english_copy_requires_qualified_review", result["reasons"])

        message = concise_message()
        armenian = "Մենք երաշխավորում ենք ամենաբարձր որակը։"
        message["body"] = f"{armenian}\n\n{message['cta']}"
        message["assertions"] = [{
            "text_span": armenian, "kind": "hypothesis", "evidence_ref": "ev-site",
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        }]
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("non_english_copy_requires_qualified_review", result["reasons"])

    def test_greeting_cannot_hide_an_imperative_request(self):
        message = concise_message()
        hidden_request = "Hi Anna\n\nPlease also share your annual forecast."
        message["body"] += f"\n\n{hidden_request}"
        message["assertions"].append({
            "text_span": hidden_request, "kind": "courtesy", "evidence_ref": None,
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unmapped_imperative_request", result["reasons"])
        self.assertIn("invalid_courtesy_assertion", result["reasons"])

        message = concise_message()
        hidden_request = "Hi Anna,\nPlease also share your annual forecast."
        message["body"] += f"\n\n{hidden_request}"
        message["assertions"].append({
            "text_span": hidden_request, "kind": "hypothesis", "evidence_ref": "ev-site",
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unmapped_imperative_request", result["reasons"])
        self.assertIn("assertion_span_crosses_line_boundary", result["reasons"])

    def test_sentence_budget_and_mixed_language_long_sentence_are_enforced(self):
        message = concise_message()
        message["body"] += "\n\nOne. Two. Three. Four. Five."
        for word in ["One.", "Two.", "Three.", "Four.", "Five."]:
            message["assertions"].append({
                "text_span": word, "kind": "courtesy", "evidence_ref": None,
                "commercial_term_ref": None, "unresolved_unknown_id": None,
            })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("cold_email_exceeds_sentence_budget", result["reasons"])

        message = concise_message()
        long_sentence = "This English sentence contains far too many separate words for a mobile reader and should still fail even when one Chinese character 中 appears elsewhere in the message body today."
        message["body"] += f"\n\n{long_sentence}"
        message["assertions"].append({
            "text_span": long_sentence, "kind": "hypothesis", "evidence_ref": "ev-site",
            "commercial_term_ref": None, "unresolved_unknown_id": None,
        })
        code, result = self.run_cli("check-message", case=base_case(), message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("sentence_exceeds_24_words", result["reasons"])

    def test_cultural_confidence_caps_and_priority_are_enforced(self):
        case = base_case()
        case["data"]["target_context"]["adaptation_evidence"].append({
            "dimension": "formality",
            "value": "neutral",
            "evidence_layer": "country_prior",
            "evidence_ref": "ev-country",
            "confidence": 1.0,
        })
        case["evidence_refs"].append(evidence("ev-country", "A country guide suggests neutral formality."))
        code, result = self.run_cli("check-input", case=case)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("adaptation_confidence_exceeds_cap:formality:country_prior", result["reasons"])

        case["data"]["target_context"]["adaptation_evidence"][-1]["confidence"] = 0.25
        case["data"]["target_context"]["adaptation_evidence"].append({
            "dimension": "formality",
            "value": "informal",
            "evidence_layer": "person_preference",
            "evidence_ref": "ev-person",
            "confidence": 1.0,
        })
        case["evidence_refs"].append(evidence("ev-person", "The person explicitly requested informal language."))
        message = concise_message()
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("adaptation_ignored_higher_priority:formality", result["reasons"])

    def test_negotiation_concession_requires_approved_reciprocal_condition(self):
        case = base_case()
        case["data"]["intent"] = "negotiation"
        case["data"]["conversation_state"] = "NEGOTIATION"
        message = concise_message()
        message["concessions"] = [{"term_ref": "discount-5", "reciprocal_condition_ref": None}]
        code, result = self.run_cli("check-message", case=case, message=message)
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "CONTINUE")
        self.assertIn("unreciprocated_concession:discount-5", result["reasons"])

    def test_selfcheck_reports_required_artifacts(self):
        code, result = self.run_cli("selfcheck")
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "DONE")


if __name__ == "__main__":
    unittest.main()
