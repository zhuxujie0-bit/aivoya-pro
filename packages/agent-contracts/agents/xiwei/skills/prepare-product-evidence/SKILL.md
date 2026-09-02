---
schema_version: 1
name: prepare-product-evidence
description: Submit an upload's deterministic hard-evidence baseline and, only when explicitly requested, an allowlisted OCR or vision secondary profile.
agent_id: xiwei
version: 1.0.0
stage: 1
risk_level: medium
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - product.read-evidence
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - xiwei/extract-product-evidence
---

# Prepare Product Evidence

## Purpose

Submit one tenant-owned upload for the `product.prepare-evidence.v2` workflow. The worker creates
the deterministic baseline from native text, table, and metadata extractor output before Xiwei
performs any semantic evidence work.

## Procedure

1. Submit the upload with the baseline profiles `TEXT`, `TABLE`, and `METADATA` as applicable.
2. Let the worker persist its source-linked hard-evidence blocks and truthful baseline outcome.
3. Request only the explicitly allowlisted secondary profile `OCR` or `VISION` when the baseline
   outcome says more source material is needed; retain the parser, preprocessing, model, and prompt
   versions in the request.
4. Hand the persisted hard evidence to `xiwei/extract-product-evidence` for semantic extraction.

## Boundary

This skill submits a versioned workflow request. It does not parse bytes, call a provider, create
OCR or visual observations, infer product facts, assign confidence, or write a qualification profile.
Do not accept arbitrary provider, model, prompt, or profile identifiers.

## Stop or Review

Stop on an unowned upload, unstable source identity, unsupported profile, or a request that combines
baseline and secondary work without an explicit allowlisted profile.
