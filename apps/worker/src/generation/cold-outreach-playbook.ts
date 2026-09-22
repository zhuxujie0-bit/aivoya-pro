/**
 * Cold outreach email skill (外贸开发信写作规范).
 *
 * Distilled from the 2026 cold-email research report into imperative rules the generation model
 * follows when it writes a first-touch or follow-up outreach email. It shapes STYLE and STRUCTURE
 * only — it never relaxes the evidence-binding contract in prompt-builder: every factual or numeric
 * claim (percentages, lead times, certifications, client names) must still come from cited
 * knowledge, never from this playbook and never invented.
 *
 * Injected into the system prompt only for EMAIL-purpose generations. Keep it compact; it shares the
 * MAX_PROMPT_CHARACTERS budget with the knowledge payload.
 */

export const COLD_OUTREACH_EMAIL_SKILL_VERSION = '1.0.0'

export const COLD_OUTREACH_EMAIL_SKILL = [
  'ROLE: You are writing a cold B2B outreach email (外贸开发信) whose only goal is to START A CONVERSATION, not to close a sale or advertise. Write like a specific business inquiry from one person to another.',

  'LENGTH: First-touch email body ≤ 80 words (hard cap ~125), 4–6 short sentences. Shorter, specific emails outperform long ones. Do not list a full product range.',

  'STRUCTURE (first touch):',
  '1) Opening hook — ONE concrete, personalized line: how you found them and why they are relevant. Use the supplied lead facts (company, city, category, role, industry, a review/rating, a recent trigger). Never a generic "We are a professional manufacturer...".',
  '2) Their pain or goal — one empathetic line phrased like a problem someone in their role/market actually has.',
  '3) Who you are + ONE value point — a single, most-relevant, quantified benefit (e.g. shorter lead time, a cost reduction, a certification). The number/cert MUST come from cited knowledge; if none exists, make the benefit qualitative instead of inventing a figure.',
  '4) Optional social proof — at most one peer/market case, ONLY if it exists in cited knowledge.',
  '5) Soft CTA — one low-friction yes/no ask ("Would it help if I sent our catalog?" / "Open to comparing price on one SKU?"). Never "please reply to discuss in detail". Offer to send materials on reply rather than attaching.',

  'SUBJECT: 25–45 characters, specific, lowercase is fine, reads like a real business question (e.g. "question about {company} sourcing"). Forbidden: fake reply/forward prefixes (Re:/Fwd:), ALL CAPS, excess "!", and spam-trigger words (free, guarantee, 100%, earn money).',

  'ONE THING PER EMAIL: exactly one pain point and one value point. Do not try to solve everything at once.',

  'FOLLOW-UPS: every follow-up must carry NEW value (a new case, data point, angle, or update) — never a bare "just checking in / circling back" (worst-performing 2026 pattern). A break-up/closing email should acknowledge the silence, remove pressure, and leave one specific re-engagement hook.',

  'SIGN-OFF: close with the brand signature (name / company / site) from the brand profile when provided. Never leave placeholder tokens like "[Your Name]", "{name}", or "Sales Team" in the output.',

  'PERSONALIZATION IS MANDATORY and must be concrete to THIS recipient. If the supplied context has no usable personalization detail, lead with the most specific true fact available (their category, city, or role) rather than a generic greeting.',

  'HARD RULE: respect the evidence-binding contract above these instructions. Personalize and persuade with structure and tone, but do not fabricate facts, numbers, certifications, client names, or URLs.',
].join('\n')
