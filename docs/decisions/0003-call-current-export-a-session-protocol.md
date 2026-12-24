# 0003 — Call the current export a partnership session protocol

- **Status:** Accepted; the future direction is superseded by [ADR 0005](0005-assistant-not-agreement-generator.md)
- **Date:** 2026-08-24
- **Decider:** Repository owner (Kirill Mescheryakov)

## Context

The live product assembles the answers and confirmations captured during a
partnership session into a structured PDF or DOCX. During the demo, Dmitry
Gritz responded positively to the product concept and especially to the PESP
integration, but questioned whether answers to the methodology questions alone
can reliably become a finished partnership agreement.

Calling today's generated artifact an agreement overstates what the product
currently guarantees. It is a structured record of the session, not yet a
fully reviewed agreement ready to govern the partnership or be legalized.

## Decision

Name the artifact produced by the current implementation **«Протокол
партнёрской сессии»** in the UI and in exported PDF/DOCX titles and filenames.
The protocol records captured formulations, statuses, confirmations, shares,
and other session results.

> **Superseded 2026-12-24 by [ADR 0005](0005-assistant-not-agreement-generator.md):**
> the paragraph below no longer applies; the product does not generate an agreement.

Keep generation of a finished partnership agreement as a product direction.
It will be based on a reviewed and enriched protocol and may later include
additional checks, architect/AI drafting, legal mapping, and human approval.

Keep the existing internal `/agreement` API paths, `Agreement*` code symbols,
and `agreement` database enum values for backward compatibility. They are
implementation identifiers, not a user-facing claim.

## Consequences

- Current user-facing copy must say «протокол», not «соглашение».
- Exported files use `session-protocol-YYYY-MM-DD.pdf|docx`.
- ~~Product requirements may still describe a finished agreement as a future
  target, but must distinguish that target from the artifact available today.~~
  Superseded by ADR 0005.
- No route, schema, or data migration is required.
