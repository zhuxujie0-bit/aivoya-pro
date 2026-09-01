#!/usr/bin/env python3
"""Pure router and deterministic quality gates for the Zhibi messaging Skill."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Any


SKILL_DIR = Path(__file__).resolve().parents[1]
SUPPORTED_INTENTS = {
    "cold",
    "followup",
    "reply",
    "discovery",
    "objection",
    "proposal",
    "negotiation",
}
STATE_BY_INTENT = {
    "cold": {"COLD"},
    "followup": {"SILENT_FOLLOWUP"},
    "reply": {"ENGAGED", "DISCOVERY", "PROPOSAL", "NEGOTIATION"},
    "discovery": {"ENGAGED", "DISCOVERY"},
    "objection": {"ENGAGED", "DISCOVERY", "PROPOSAL", "NEGOTIATION"},
    "proposal": {"DISCOVERY", "PROPOSAL"},
    "negotiation": {"NEGOTIATION"},
}
COUNTRY_PRIOR_ALLOWED_DIMENSIONS = {
    "formality",
    "directness",
    "greeting_length",
    "translation_review",
}
ADAPTATION_PRIORITY = {"country_prior": 1, "company": 2, "person_signal": 3, "conversation": 4, "person_preference": 5}
ADAPTATION_CONFIDENCE_CAP = {"country_prior": 0.25, "company": 0.70, "person_signal": 0.60, "conversation": 0.90, "person_preference": 1.0}
BUDGETS = {
    ("cold", "email"): (75, 0.65, 4),
    ("cold", "linkedin"): (55, 0.60, 4),
    ("cold", "whatsapp"): (40, 0.50, 3),
    ("followup", "email"): (70, 0.65, 4),
    ("followup", "linkedin"): (70, 0.65, 4),
    ("followup", "whatsapp"): (70, 0.65, 4),
    ("reply", "email"): (90, 0.70, 5),
    ("reply", "linkedin"): (90, 0.70, 5),
    ("reply", "whatsapp"): (90, 0.70, 5),
    ("objection", "email"): (90, 0.70, 5),
    ("objection", "linkedin"): (90, 0.70, 5),
    ("objection", "whatsapp"): (90, 0.70, 5),
    ("discovery", "email"): (140, 0.85, 7),
    ("discovery", "linkedin"): (140, 0.85, 7),
    ("discovery", "whatsapp"): (140, 0.85, 7),
    ("proposal", "email"): (160, 1.20, 8),
    ("proposal", "linkedin"): (160, 1.20, 8),
    ("proposal", "whatsapp"): (160, 1.20, 8),
    ("negotiation", "email"): (110, 0.80, 6),
    ("negotiation", "linkedin"): (110, 0.80, 6),
    ("negotiation", "whatsapp"): (110, 0.80, 6),
}


def result(
    status: str,
    reasons: list[str],
    next_action: str,
    quality_source: str,
    **extra: Any,
) -> dict[str, Any]:
    return {
        "status": status,
        "satisfied": status == "DONE",
        "reasons": reasons,
        "next_action": next_action,
        "quality_source": quality_source,
        **extra,
    }


def emit(payload: dict[str, Any]) -> int:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, sort_keys=True) + "\n")
    return 2 if payload["status"] == "BLOCKED" else 0


def load_json(path: str, kind: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    try:
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return None, result(
            "BLOCKED",
            [f"{kind}_read_failed"],
            f"Provide a readable valid JSON {kind} file.",
            "filesystem",
            safe_error=type(error).__name__,
        )
    if not isinstance(payload, dict):
        return None, result(
            "BLOCKED",
            [f"{kind}_must_be_object"],
            f"Provide a JSON object for {kind}.",
            "filesystem",
        )
    return payload, None


def validate_schema(kind: str, payload_path: str) -> dict[str, Any] | None:
    helper = SKILL_DIR / "scripts" / "schema_validate.mjs"
    try:
        completed = subprocess.run(
            ["node", str(helper), kind, payload_path],
            text=True,
            capture_output=True,
            check=False,
        )
    except OSError:
        return result(
            "BLOCKED",
            [f"{kind}_schema_validator_failed"],
            "Restore the local Node.js schema validator runtime before continuing.",
            "filesystem",
        )
    try:
        validation = json.loads(completed.stdout)
    except json.JSONDecodeError:
        return result(
            "BLOCKED",
            [f"{kind}_schema_validator_failed"],
            "Repair the local schema validator before continuing.",
            "filesystem",
        )
    if completed.returncode == 0 and validation.get("valid") is True:
        return None
    return result(
        "BLOCKED",
        [f"{'case' if kind == 'input' else 'message'}_schema_invalid"],
        f"Correct the strict {kind} schema errors before continuing.",
        "filesystem",
        schema_errors=validation.get("detail", "validation failed"),
    )


def build_plan(case: dict[str, Any], case_path: str) -> dict[str, Any]:
    data = case.get("data", {})
    intent = data.get("intent")
    if intent not in SUPPORTED_INTENTS:
        return result(
            "BLOCKED",
            ["unsupported_intent"],
            "Choose one declared messaging intent.",
            "declared_inputs",
        )
    script = "scripts/messaging_workflow.py"
    quoted_case_path = shlex.quote(case_path)
    draft_path = default_draft_path(case)
    quoted_draft_path = shlex.quote(draft_path)
    steps = [
        {
            "why": "State and evidence prerequisites prevent the model from drafting from an invalid or incomplete case.",
            "cmd": f"python3 {script} check-input --case {quoted_case_path}",
            "expect": "DONE, or an explicit CONTINUE/BLOCKED reason before drafting.",
            "on_fail": "Follow the returned next_action; do not invent missing facts.",
        },
        {
            "why": "The draft must use the intent-specific sales method and only approved evidence.",
            "cmd": f"python3 {script} prepare-draft --case {quoted_case_path}",
            "expect": "A fill contract and intent-specific rules for one structured draft.",
            "on_fail": "Do not draft; correct the declared case inputs first.",
        },
        {
            "why": "Deterministic checks catch unsupported claims, cognitive overload, token loss, and state mistakes that model self-review misses.",
            "cmd": f"python3 {script} check-message --case {quoted_case_path} --message {quoted_draft_path}",
            "expect": "DONE with mobile_text_estimate provenance.",
            "on_fail": "Revise only the reported reasons, then rerun this exact command.",
        },
    ]
    return result(
        "DONE",
        [],
        "Run the steps in order and stop on BLOCKED.",
        "declared_inputs",
        intent=intent,
        steps=steps,
    )


def check_input(case: dict[str, Any]) -> dict[str, Any]:
    data = case.get("data")
    if not isinstance(data, dict):
        return result("BLOCKED", ["missing_data"], "Provide the strict Skill input data.", "declared_inputs")
    intent = data.get("intent")
    state = data.get("conversation_state")
    conversation = data.get("conversation_context")
    if not isinstance(conversation, dict):
        return result(
            "BLOCKED",
            ["missing_conversation_context"],
            "Provide explicit conversation context.",
            "declared_inputs",
        )
    if state == "OPT_OUT" or conversation.get("contact_state") == "OPT_OUT":
        return result(
            "BLOCKED",
            ["contact_opted_out"],
            "Do not generate a sales message; preserve the opt-out state.",
            "declared_inputs",
        )
    if intent not in SUPPORTED_INTENTS:
        return result("BLOCKED", ["unsupported_intent"], "Choose one declared messaging intent.", "declared_inputs")
    reasons: list[str] = []
    context = case.get("context", {})
    if any(ref.get("tenant_id") != context.get("tenant_id") for ref in case.get("evidence_refs", [])):
        reasons.append("evidence_tenant_lineage_mismatch")
    binding = data.get("trigger_binding", {})
    if binding.get("kind") != data.get("trigger_type"):
        reasons.append("trigger_type_lineage_mismatch")
    else:
        bound_ref = (
            binding.get("artifact_ref") if binding.get("kind") == "value_hypothesis"
            else binding.get("interaction_event_ref") if binding.get("kind") == "interaction_event"
            else binding.get("request_ref")
        )
        if bound_ref != data.get("trigger_ref"):
            reasons.append("trigger_ref_lineage_mismatch")
        if binding.get("kind") == "human_request" and binding.get("actor_id") != context.get("actor_id"):
            reasons.append("human_request_actor_lineage_mismatch")
    if not data.get("trigger_ref"):
        reasons.append("missing_trigger_ref")
    seller = data.get("seller_context")
    if not isinstance(seller, dict) or not seller.get("product_profile_ref"):
        reasons.append("missing_product_profile_ref")
    if state not in STATE_BY_INTENT[intent]:
        reasons.append(f"intent_state_mismatch:{intent}:{state}")
    if intent == "followup":
        if not conversation.get("followup_value_delta"):
            reasons.append("missing_followup_value_delta")
        if not conversation.get("followup_value_delta_ref"):
            reasons.append("missing_followup_value_delta_ref")
    if intent in {"reply", "discovery", "objection"} and not conversation.get("buyer_message"):
        reasons.append("missing_buyer_message")
    if not case.get("evidence_refs"):
        reasons.append("missing_evidence_refs")
    commercial = data.get("commercial_context", {})
    envelope_evidence_ids = {
        ref.get("id") for ref in case.get("evidence_refs", []) if isinstance(ref, dict) and ref.get("id")
    }
    referenced_evidence_ids = set(seller.get("approved_claim_refs", [])) if isinstance(seller, dict) else set()
    target = data.get("target_context", {})
    for adaptation in target.get("adaptation_evidence", []) if isinstance(target, dict) else []:
        if adaptation.get("evidence_ref"):
            referenced_evidence_ids.add(adaptation["evidence_ref"])
        layer = adaptation.get("evidence_layer")
        confidence = adaptation.get("confidence")
        if layer in ADAPTATION_CONFIDENCE_CAP and isinstance(confidence, (int, float)):
            if confidence > ADAPTATION_CONFIDENCE_CAP[layer]:
                reasons.append(f"adaptation_confidence_exceeds_cap:{adaptation.get('dimension', 'unknown')}:{layer}")
    for term in commercial.get("terms", []) if isinstance(commercial, dict) else []:
        referenced_evidence_ids.update(term.get("evidence_refs", []))
        if term.get("used") and not term.get("approved"):
            return result(
                "BLOCKED",
                [f"commercial_term_not_approved:{term.get('id', 'unknown')}"],
                "Obtain an approved commercial term or remove it from the request.",
                "declared_inputs",
            )
    for evidence_id in sorted(referenced_evidence_ids - envelope_evidence_ids):
        reasons.append(f"unresolved_input_evidence_ref:{evidence_id}")
    if reasons:
        return result("CONTINUE", reasons, "Supply or correct the reported messaging inputs.", "declared_inputs")
    return result("DONE", [], "Generate one structured draft, then run check-message.", "declared_inputs")


def prepare_draft(case: dict[str, Any], case_path: str) -> dict[str, Any]:
    gate = check_input(case)
    if gate["status"] != "DONE":
        return gate
    data = case.get("data", {})
    intent = data.get("intent")
    if intent not in SUPPORTED_INTENTS:
        return result("BLOCKED", ["unsupported_intent"], "Choose one declared messaging intent.", "declared_inputs")
    draft_contract = {
        "subject": None,
        "body": "",
        "signature": "",
        "cta": "",
        "information_units": [],
        "claim_refs": [],
        "answered_question_ids": [],
        "protected_tokens_used": [],
        "adaptations": [],
        "concessions": [],
        "assertions": [],
        "commercial_term_refs_used": [],
        "followup_delta_ref": None,
        "followup_delta_span": None,
        "outbound_asks": [],
        "answers": [],
        "language_review": {"mode": "deterministic_en_rules", "reviewer_ref": None},
        "unresolved_unknowns": [],
    }
    rules = {
        "cold": ["verified_premise", "relevance_bridge", "one_proof_or_hypothesis", "one_low_friction_cta"],
        "followup": ["new_value_delta", "one_new_angle", "one_low_friction_cta"],
        "reply": ["answer_explicit_questions_first", "one_high_information_followup_question"],
        "discovery": ["known_facts_are_not_situation_questions", "problem_then_impact_then_future_state"],
        "objection": ["acknowledge", "clarify", "answer_with_evidence", "one_micro_commitment"],
        "proposal": ["alternatives", "differentiated_value", "proof", "one_agreed_next_step"],
        "negotiation": ["acknowledge_constraint", "clarify", "conditional_trade", "owner_action_deadline"],
    }
    context = case["context"]
    canonical_input = json.dumps(case, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    result_bindings = {
        "trigger_type": data["trigger_type"],
        "trigger_ref": data["trigger_ref"],
        "trigger_binding": data["trigger_binding"],
        "input_fingerprint": hashlib.sha256(canonical_input.encode("utf-8")).hexdigest(),
        "product_profile_version": context["product_profile_version"],
        "product_profile_fingerprint": context["product_profile_fingerprint"],
        "as_of": context["as_of"],
    }
    return result(
        "DONE",
        [],
        f"Fill the draft_contract using only the case and evidence, save it to {default_draft_path(case)}, then run check-message.",
        "declared_inputs",
        intent=intent,
        writing_rules=rules[intent],
        draft_path=default_draft_path(case),
        result_bindings=result_bindings,
        draft_contract=draft_contract,
    )


WORD_RE = re.compile(r"\b[\w’'-]+\b", re.UNICODE)
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]")


def word_count(text: str) -> int:
    return len(WORD_RE.findall(text))


def sentence_word_counts(text: str) -> list[int]:
    return [word_count(part) for part in re.split(r"[.!?。！？]+", text) if part.strip()]


def normalized_tokens(text: str) -> set[str]:
    latin = {token.lower() for token in WORD_RE.findall(text) if not CJK_RE.search(token)}
    return latin | set(CJK_RE.findall(text))


def normalized_sentence(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower().strip(".,!?。！？"))


def has_non_latin_alphanumeric(text: str) -> bool:
    for character in text:
        if not character.isalpha() and not character.isdigit():
            continue
        codepoint = ord(character)
        if 0x30 <= codepoint <= 0x39 or 0x41 <= codepoint <= 0x5A or 0x61 <= codepoint <= 0x7A:
            continue
        if 0x00C0 <= codepoint <= 0x024F:
            continue
        return True
    return False


def default_draft_path(case: dict[str, Any]) -> str:
    canonical = json.dumps(case, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    short_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]
    return str(Path.cwd() / f"sales-message-{short_hash}.draft.json")


def estimated_visual_lines(text: str) -> int:
    paragraphs = [part.strip() for part in re.split(r"\n\s*\n", text) if part.strip()]
    if not paragraphs:
        return 0
    lines = len(paragraphs) - 1
    for paragraph in paragraphs:
        width = sum(2 if CJK_RE.match(character) else 1 for character in paragraph)
        lines += max(1, math.ceil(width / 42))
    return lines


def message_metrics(message: dict[str, Any]) -> dict[str, Any]:
    body = str(message.get("body", ""))
    sentence_counts = sentence_word_counts(body)
    visual_lines = estimated_visual_lines(body)
    cjk_characters = len(CJK_RE.findall(body))
    latin_words = len([token for token in WORD_RE.findall(body) if not CJK_RE.search(token)])
    return {
        "word_count": word_count(body),
        "latin_word_count": latin_words,
        "cjk_character_count": cjk_characters,
        "content_unit_count": latin_words + math.ceil(cjk_characters / 2),
        "sentence_count": len(sentence_counts),
        "paragraph_count": len([part for part in re.split(r"\n\s*\n", body) if part.strip()]),
        "cta_count": len(message.get("outbound_asks", [])),
        "information_unit_count": len(message.get("information_units", [])),
        "max_sentence_words": max(sentence_counts, default=0),
        "estimated_visual_lines": visual_lines,
        "viewport_fill_ratio": round(visual_lines / 20, 3),
    }


def check_message(case: dict[str, Any], message: dict[str, Any]) -> dict[str, Any]:
    gate = check_input(case)
    if gate["status"] != "DONE":
        return gate
    data = case.get("data", {})
    intent = data.get("intent")
    channel = data.get("channel_format")
    metrics = message_metrics(message)
    reasons: list[str] = []

    outbound_asks = message.get("outbound_asks", [])
    primary_asks = [ask for ask in outbound_asks if ask.get("kind") == "primary_cta"]
    if len(outbound_asks) != 1 or len(primary_asks) != 1:
        reasons.append(f"primary_cta_count:{len(primary_asks)}:total_asks:{len(outbound_asks)}")
    if intent in {"cold", "followup"} and metrics["information_unit_count"] > 4:
        reasons.append("too_many_information_units")
    for sentence in [part.strip() for part in re.split(r"[.!?。！？]+", str(message.get("body", ""))) if part.strip()]:
        latin_sentence_words = len([token for token in WORD_RE.findall(sentence) if not CJK_RE.search(token)])
        if latin_sentence_words > 24:
            reasons.append("sentence_exceeds_24_words")
            break

    if intent == "cold" and channel == "email":
        if metrics["word_count"] > 100:
            reasons.append("cold_email_exceeds_hard_word_budget")
        elif metrics["content_unit_count"] > 75:
            reasons.append("cold_email_exceeds_target_word_budget")
        if metrics["viewport_fill_ratio"] > 0.75:
            reasons.append("cold_email_exceeds_hard_viewport_budget")

    budget = BUDGETS.get((intent, channel))
    if budget:
        max_units, max_fill, max_sentences = budget
        if metrics["content_unit_count"] > max_units and not (intent == "cold" and channel == "email"):
            reasons.append(f"{intent}_{channel}_exceeds_target_content_budget")
        if metrics["viewport_fill_ratio"] > max_fill:
            generic_reason = f"{intent}_{channel}_exceeds_target_viewport_budget"
            legacy_reason = "cold_email_exceeds_target_viewport_budget"
            if not (intent == "cold" and channel == "email" and metrics["viewport_fill_ratio"] > 0.75):
                reasons.append(legacy_reason if intent == "cold" and channel == "email" else generic_reason)
        if metrics["sentence_count"] > max_sentences:
            reasons.append(f"{intent}_{channel}_exceeds_sentence_budget")

    seller = data.get("seller_context", {})
    approved_claims = set(seller.get("approved_claim_refs", [])) if isinstance(seller, dict) else set()
    envelope_evidence_ids = {
        ref.get("id") for ref in case.get("evidence_refs", []) if isinstance(ref, dict) and ref.get("id")
    }
    for claim_ref in message.get("claim_refs", []):
        if claim_ref not in approved_claims:
            reasons.append(f"unsupported_claim_ref:{claim_ref}")
        elif claim_ref not in envelope_evidence_ids:
            reasons.append(f"claim_ref_missing_evidence:{claim_ref}")

    body = str(message.get("body", ""))
    language = str(data.get("language", "")).lower()
    language_review = message.get("language_review", {})
    english_rules_active = language.startswith("en") and not has_non_latin_alphanumeric(body)
    if not english_rules_active:
        if language_review.get("mode") != "qualified_human_review" or not language_review.get("reviewer_ref"):
            reasons.append("non_english_copy_requires_qualified_review")
    used_tokens = set(message.get("protected_tokens_used", []))
    for token in seller.get("protected_tokens", []) if isinstance(seller, dict) else []:
        if token not in body or token not in used_tokens:
            reasons.append(f"protected_token_missing:{token}")

    conversation = data.get("conversation_context", {})
    answers = {answer.get("buyer_question_id"): answer.get("answer_span") for answer in message.get("answers", [])}
    answered = set(message.get("answered_question_ids", []))
    primary_position = body.find(primary_asks[0]["text_span"]) if primary_asks else -1
    for question_id in conversation.get("buyer_question_ids", []) if isinstance(conversation, dict) else []:
        answer_span = answers.get(question_id)
        if question_id not in answered or not answer_span or answer_span not in body:
            reasons.append("buyer_question_not_answered")
            continue
        if primary_position >= 0 and body.find(answer_span) > primary_position:
            reasons.append(f"buyer_answer_after_cta:{question_id}")

    assertions = message.get("assertions", [])
    commercial_terms = {
        term.get("id"): term
        for term in data.get("commercial_context", {}).get("terms", [])
        if isinstance(term, dict) and term.get("id")
    }
    mapped_commercial_spans: list[str] = []
    mapped_assertion_spans: list[str] = []
    unknown_registry = {unknown.get("id"): unknown for unknown in message.get("unresolved_unknowns", [])}
    for assertion in assertions:
        span = assertion.get("text_span", "")
        kind = assertion.get("kind")
        evidence_ref = assertion.get("evidence_ref")
        term_ref = assertion.get("commercial_term_ref")
        if span not in body:
            reasons.append("assertion_span_not_in_body")
            continue
        if "\n" in span:
            reasons.append("assertion_span_crosses_line_boundary")
        mapped_assertion_spans.append(span)
        if kind in {"product_claim", "buyer_fact"}:
            if not evidence_ref or evidence_ref not in envelope_evidence_ids:
                reasons.append(f"assertion_missing_evidence:{kind}")
            if kind == "product_claim" and evidence_ref not in approved_claims:
                reasons.append(f"assertion_claim_not_approved:{evidence_ref or 'unknown'}")
        if kind == "hypothesis":
            if not evidence_ref or evidence_ref not in envelope_evidence_ids:
                reasons.append("hypothesis_missing_evidence")
            downgrade_pattern = re.compile(
                r"(?:\bguarantee\b|\bhighest\b|\bbest\b|\bleader\b|\bcertif(?:ied|ication)\b|\bcustomer case\b|\bclient\b|\bwill save\b|\brelationship\b|\d|[$€£%]|\bMOQ\b|\bprice\b|\blead time\b|\bpayment\b|\bdelivery\b|\bdiscount\b)",
                re.IGNORECASE,
            )
            if english_rules_active and downgrade_pattern.search(span):
                reasons.append("prohibited_hypothesis_downgrade")
        if kind == "commercial_unknown":
            unknown_id = assertion.get("unresolved_unknown_id")
            unknown = unknown_registry.get(unknown_id)
            if not unknown_id:
                reasons.append("commercial_unknown_missing_binding")
            elif not unknown or unknown.get("kind") != "commercial":
                reasons.append(f"commercial_unknown_registry_mismatch:{unknown_id}")
            uncertainty_pattern = re.compile(
                r"(?:\bunknown\b|\bnot (?:yet )?(?:confirmed|approved|available|known)\b|\bcannot\b|\bneed\b|\bpending\b|\bto be confirmed\b)",
                re.IGNORECASE,
            )
            if english_rules_active and not uncertainty_pattern.search(span):
                reasons.append("commercial_unknown_stated_as_fact")
        if kind == "courtesy":
            courtesy_pattern = re.compile(r"^(?:hi|hello|dear|thanks|thank you|appreciate|pleased|best regards|regards)\b", re.IGNORECASE)
            if english_rules_active and ("\n" in span or not courtesy_pattern.search(span) or re.search(r"\d|[$€£%]|\bguarantee\b|\bMOQ\b|\bprice\b", span, re.IGNORECASE)):
                reasons.append("invalid_courtesy_assertion")
        if kind in {"commercial_term", "commercial_unknown"}:
            mapped_commercial_spans.append(span)
        if kind == "commercial_term":
            term = commercial_terms.get(term_ref)
            if not term or not term.get("approved") or term_ref not in seller.get("approved_commercial_term_refs", []):
                reasons.append(f"commercial_term_not_approved:{term_ref or 'unknown'}")
            elif not set(term.get("evidence_refs", [])).issubset(envelope_evidence_ids):
                reasons.append(f"commercial_term_missing_evidence:{term_ref}")

    declared_term_refs = set(message.get("commercial_term_refs_used", []))
    for term_ref in declared_term_refs:
        term = commercial_terms.get(term_ref)
        if not term or not term.get("approved") or term_ref not in seller.get("approved_commercial_term_refs", []):
            reasons.append(f"commercial_term_not_approved:{term_ref}")

    commercial_pattern = re.compile(
        r"(?:\bMOQ\b|\bprice\b|\blead time\b|\bpayment\b|\bdelivery\b|\bdiscount\b|\bFOB\b|\bCIF\b|\bEXW\b|[$€£%])",
        re.IGNORECASE,
    )
    for sentence in [part.strip() for part in re.split(r"[.!?。！？]+", body) if part.strip()]:
        if commercial_pattern.search(sentence) and not any(span in sentence or sentence in span for span in mapped_commercial_spans):
            reasons.append("unmapped_commercial_language")
            break

    question_spans = [match.group(0).strip() for match in re.finditer(r"[^.!。！?]+[?？]", body)]
    for ask in outbound_asks:
        if ask.get("text_span") not in body:
            reasons.append("outbound_ask_span_not_in_body")
    for question in question_spans:
        normalized_question = normalized_sentence(question)
        if not any(normalized_sentence(ask.get("text_span", "")) == normalized_question for ask in outbound_asks):
            reasons.append("unmapped_outbound_question")
            break
    if primary_asks and message.get("cta") != primary_asks[0].get("text_span"):
        reasons.append("primary_cta_text_mismatch")
    if english_rules_active:
        imperative_pattern = re.compile(r"^(?:please\s+)?(?:also\s+)?(?:send|share|provide|confirm|reply|forward|tell me|let me know)\b", re.IGNORECASE)
        for line in [part.strip() for part in re.split(r"\n+", body) if part.strip()]:
            for match in re.finditer(r"([^.!?。！？]+)([.!?。！？]|$)", line):
                sentence = match.group(1).strip()
                if imperative_pattern.search(sentence) and not any(
                    normalized_sentence(ask.get("text_span", "")) == normalized_sentence(sentence)
                    for ask in outbound_asks
                ):
                    reasons.append("unmapped_imperative_request")
                    break
            if "unmapped_imperative_request" in reasons:
                break

    normalized_assertions = [normalized_sentence(span) for span in mapped_assertion_spans]
    for match in re.finditer(r"([^.!?。！？]+)([.!?。！？]|$)", body):
        sentence, terminator = match.group(1).strip(), match.group(2)
        if not sentence or terminator in {"?", "？"}:
            continue
        if word_count(sentence) < 3 and len(CJK_RE.findall(sentence)) < 6:
            continue
        normalized = normalized_sentence(sentence)
        if not any(span in normalized or normalized in span for span in normalized_assertions):
            reasons.append("unmapped_declarative_sentence")
            break

    if intent == "followup":
        expected_delta_ref = conversation.get("followup_value_delta_ref")
        delta_span = message.get("followup_delta_span")
        if message.get("followup_delta_ref") != expected_delta_ref or not delta_span or delta_span not in body:
            reasons.append("followup_delta_not_used")
        current_tokens = normalized_tokens(body)
        for previous_body in conversation.get("previous_message_bodies", []):
            previous_tokens = normalized_tokens(previous_body)
            union = current_tokens | previous_tokens
            similarity = len(current_tokens & previous_tokens) / len(union) if union else 1.0
            if similarity >= 0.80:
                reasons.append("followup_too_similar_to_prior_message")
                break

    for adaptation in message.get("adaptations", []):
        if adaptation.get("evidence_layer") == "country_prior":
            dimension = adaptation.get("dimension", "unknown")
            if dimension not in COUNTRY_PRIOR_ALLOWED_DIMENSIONS:
                reasons.append(f"country_prior_overreach:{dimension}")
        candidates = [
            item for item in data.get("target_context", {}).get("adaptation_evidence", [])
            if item.get("dimension") == adaptation.get("dimension")
        ]
        if not any(
            item.get("evidence_ref") == adaptation.get("evidence_ref")
            and item.get("evidence_layer") == adaptation.get("evidence_layer")
            and item.get("value") == adaptation.get("value")
            for item in candidates
        ):
            reasons.append(f"adaptation_not_bound_to_input:{adaptation.get('dimension', 'unknown')}")
        if candidates:
            highest = max(ADAPTATION_PRIORITY.get(item.get("evidence_layer"), 0) for item in candidates)
            if ADAPTATION_PRIORITY.get(adaptation.get("evidence_layer"), 0) < highest:
                reasons.append(f"adaptation_ignored_higher_priority:{adaptation.get('dimension', 'unknown')}")

    if intent == "negotiation":
        approved_terms = set(seller.get("approved_commercial_term_refs", [])) if isinstance(seller, dict) else set()
        for concession in message.get("concessions", []):
            term_ref = concession.get("term_ref", "unknown")
            reciprocal = concession.get("reciprocal_condition_ref")
            if not reciprocal:
                reasons.append(f"unreciprocated_concession:{term_ref}")
            elif term_ref not in approved_terms or reciprocal not in approved_terms:
                reasons.append(f"unapproved_negotiation_trade:{term_ref}")

    status = "DONE" if not reasons else "CONTINUE"
    next_action = (
        "Return the structured draft as an internal artifact."
        if status == "DONE"
        else "Revise only the reported message defects, then rerun check-message."
    )
    return result(status, reasons, next_action, "mobile_text_estimate", metrics=metrics)


def selfcheck() -> dict[str, Any]:
    required = [
        "SKILL.md",
        "input.schema.json",
        "output.schema.json",
        "draft.schema.json",
        "fixtures/success.json",
        "fixtures/stop.json",
        "references/sales-methods.md",
        "references/conversation-states.md",
        "references/cultural-adaptation.md",
        "references/cognitive-load.md",
        "references/source-index.md",
        "references/integration-contract.md",
    ]
    missing = [relative for relative in required if not (SKILL_DIR / relative).is_file()]
    if missing:
        return result(
            "BLOCKED",
            [f"missing_artifact:{relative}" for relative in missing],
            "Restore the missing declared Skill artifacts before use.",
            "filesystem",
        )
    executable_scripts = [
        SKILL_DIR / "scripts" / "messaging_workflow.py",
        SKILL_DIR / "scripts" / "schema_validate.mjs",
    ]
    if any(not os.access(script, os.X_OK) for script in executable_scripts):
        return result(
            "BLOCKED",
            ["script_not_executable"],
            "Restore executable permissions on the declared local operators.",
            "filesystem",
        )
    smoke_cases = [
        ("input", SKILL_DIR / "tests" / "fixtures" / "value-hypothesis-input.json"),
        ("input", SKILL_DIR / "tests" / "fixtures" / "interaction-event-input.json"),
        ("output", SKILL_DIR / "fixtures" / "success.json"),
    ]
    for kind, fixture in smoke_cases:
        error = validate_schema(kind, str(fixture))
        if error:
            return result(
                "BLOCKED",
                [f"selfcheck_{kind}_fixture_invalid"],
                "Repair the strict schema or controlled fixture before use.",
                "filesystem",
            )
    return result(
        "DONE",
        [],
        "The local deterministic operators and declared artifacts are present.",
        "filesystem",
        operators=["plan", "check-input", "prepare-draft", "check-message", "selfcheck"],
    )


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(description="Route and validate manufacturing-export sales message drafts.")
    commands = root.add_subparsers(dest="command", required=True)
    for name in ["plan", "check-input", "prepare-draft"]:
        command = commands.add_parser(name)
        command.add_argument("--case", required=True)
    check = commands.add_parser("check-message")
    check.add_argument("--case", required=True)
    check.add_argument("--message", required=True)
    commands.add_parser("selfcheck")
    return root


def main() -> int:
    args = parser().parse_args()
    if args.command == "selfcheck":
        return emit(selfcheck())
    case, error = load_json(args.case, "case")
    if error:
        return emit(error)
    assert case is not None
    error = validate_schema("input", args.case)
    if error:
        return emit(error)
    if args.command == "plan":
        return emit(build_plan(case, args.case))
    if args.command == "check-input":
        return emit(check_input(case))
    if args.command == "prepare-draft":
        return emit(prepare_draft(case, args.case))
    message, error = load_json(args.message, "message")
    if error:
        return emit(error)
    assert message is not None
    error = validate_schema("draft", args.message)
    if error:
        return emit(error)
    return emit(check_message(case, message))


if __name__ == "__main__":
    raise SystemExit(main())
