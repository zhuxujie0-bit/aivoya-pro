# Conversation-state contract

| State | Allowed primary intent | Objective | Required evidence | Stop/transition signal |
|---|---|---|---|---|
| `COLD` | cold | earn attention and one micro-commitment | verified target plus one seller/product proof | reply -> `ENGAGED`; explicit opt-out -> `OPT_OUT` |
| `SILENT_FOLLOWUP` | followup | add a genuinely new reason to respond | prior message ref plus value delta | reply -> `ENGAGED`; no new value -> `CONTINUE` |
| `ENGAGED` | reply, discovery, objection | answer and identify the next unknown | triggering buyer message | confirmed problem -> `DISCOVERY` |
| `DISCOVERY` | discovery, reply, objection, proposal | confirm problem, impact, future state, and decision conditions | buyer-confirmed statements | adequate evidence -> `PROPOSAL` |
| `PROPOSAL` | proposal, reply, objection | explain change, differentiation, proof, and next step | approved offer/proof | term discussion -> `NEGOTIATION` |
| `NEGOTIATION` | negotiation, reply, objection | expose constraints and trade approved terms | approved terms and authority boundaries | agreement -> `CLOSED`; refusal -> close/nurture decision |
| `CLOSED` | none | no sales draft | terminal outcome | human-authorized new lifecycle only |
| `OPT_OUT` | none | no sales draft | explicit stop evidence | never overridden by persistence tactics |

## Reply taxonomy

Classify from the buyer's words, preserving uncertainty:

- positive interest;
- explicit question;
- referral/wrong person;
- dismissive response;
- timing or situational constraint;
- incumbent/existing solution;
- commercial or technical objection;
- opt-out/complaint.

Do not treat silence, an open, a click, “yes,” or politeness as a commitment. A direct question is answered before a new discovery question. A referral changes the target; it does not grant facts about the referred person.

Questions and imperative requests such as send/share/provide/confirm/reply/forward/tell-me/let-me-know are outbound asks. Any newline is a semantic boundary for request scanning; an assertion cannot span lines to hide a request behind a greeting. The draft contains exactly one primary CTA, and every input buyer question has a structured answer span before it.
