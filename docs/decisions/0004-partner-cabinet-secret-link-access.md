# 0004 — Partner cabinet opens by secret link, without login

- **Status:** Accepted
- **Date:** 2026-08-25
- **Decider:** Repository owner (Kirill Mescheryakov)

## Context

Spec §4.11 (`FR-11.1`) describes the client cabinet as a lightweight account:
the partner follows an invitation link, sets a password, and returns to the
cabinet with those credentials.

The first product goal for the cabinet is narrower: let a partner fill in the
pre-session questionnaire before the session. Partners are one-off,
non-technical participants of a single case; asking each of them to create a
password to answer 30 questions adds a registration wall in front of the only
task they have, and the architect would have to support password resets for
people who use the product once.

## Decision

The partner cabinet is opened by a **secret link with no login and no
password**: `/q/<token>`, where the token is 256 bits of cryptographically
random data (32 bytes, base64url), unique per partner.

- The link is created together with the partner record, so it is available to
  the architect immediately after adding a participant; the architect passes
  it to that partner over whatever channel they already use.
- Knowledge of the token is the sole authorization. A token grants access to
  exactly one partner's questionnaire in one partnership: its own answers,
  the case name and the question list. It never exposes other partners'
  answers, the architect's data, other cases, or any account.
- The architect can **rotate** a partner's link; the previous token stops
  working immediately.
- Public cabinet endpoints are `@Public()` (no JWT, no CSRF — there is no
  ambient authority to abuse) and are rate-limited more tightly than the
  authenticated API.
- Answers are stored as plain text and rendered as text, so a partner cannot
  inject markup into the architect's screens.

`FR-11.1` stays the target for the *post-session* half of the cabinet
(returning for protocol/agreement artifacts, `FR-11.5`): artifacts are more
sensitive and long-lived than a questionnaire, so a real account may be
introduced for them later. This ADR narrows the questionnaire half only.

## Consequences

- Anyone holding the link can read and edit that partner's questionnaire —
  the link must be treated as a secret; the UI says so where it is copied.
- Tokens must never appear in logs, exports, or analytics; the architect UI
  reveals a link only on demand. The catch-all exception filter masks the
  token segment of `/public/questionnaire/...` before logging or echoing a
  request path (`redactPath`).
- No e-mail delivery is required in the MVP: distribution is the architect's
  job (`FR-1.4` "по e-mail/защищённой ссылке" is satisfied by the link half).
- Spec §4.11 is amended by this ADR for the questionnaire flow; the spec text
  keeps the account-based description as the direction for artifacts.
