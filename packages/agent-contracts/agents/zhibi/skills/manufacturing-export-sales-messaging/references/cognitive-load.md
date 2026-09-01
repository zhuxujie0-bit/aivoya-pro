# Cognitive-load and mobile text budget

Measure the core sales body only. Subject, signature, and mandatory footer are separate fields.

| Intent / format | Target words | Sentences | Target fill |
|---|---:|---:|---:|
| cold email | 45-75 | 3-4 | 0.45-0.65 |
| cold LinkedIn | 25-55 | 2-4 | 0.35-0.60 |
| cold WhatsApp | 15-40 | 2-3 | 0.25-0.50 |
| follow-up | 35-70 | 2-4 | 0.35-0.65 |
| simple reply/objection | 45-90 | 2-5 | 0.35-0.70 |
| discovery summary | 80-140 | 3-7 | up to 0.85 |
| proposal/technical reply | 80-160 | 3-8 | may scroll; conclusion first |
| negotiation | 60-110 | 3-6 | up to 0.80 |

Cold email above 75 words or 0.65 fill returns `CONTINUE`; above 100 words or 0.75 fill is a hard compression defect. Short copy is not padded merely to reach the lower target.

The upper sentence count in every row is enforced as a `CONTINUE` revision gate. Latin runs longer than 24 words are checked per sentence even inside mixed CJK/Latin copy; one CJK character cannot disable the Latin long-sentence gate.

## Semantic budget

Cold and follow-up messages have at most four declared information units:

1. verified premise or new value delta;
2. relevance bridge;
3. one proof or cautious hypothesis;
4. one primary CTA.

Use one idea per paragraph and one major issue per negotiation message. For whitespace-separated languages, split sentences above 24 words. Avoid feature inventories, nested conditions, several asks, and repeated meaning.

## Mobile estimate

The local checker estimates visual width at 42 Latin-width units per line, counts CJK glyphs as two width units, includes blank paragraph lines, and divides by a 20-line first-view model. It reports Latin words, CJK characters, combined content units, raw estimated lines, and an uncapped viewport ratio. Every intent/channel row in the table has an enforced maximum. Its output is explicitly `quality_source=mobile_text_estimate`; it is a discrete estimate, not an exact client render. A downstream UI may add screenshot tests without changing this Skill's generation boundary.

## Sources

- Gong seed budget: https://www.gong.io/files/gong-guide-how-to-master-cold-email-get-the-data-backed-guide-based-on-85-million-emails.pdf
- NN/g mobile reading and working-memory load: https://www.nngroup.com/articles/mobile-content/
- W3C visual presentation and line spacing/length: https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation
