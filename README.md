# Jev Learning Quest

English | [日本語](README.ja.md)

A learning web app where the decision AI **Jev** picks "today's one task" from your chosen area and question count, then judges your understanding and whether a review is needed.

**[Open the app](https://todays-learning-quest.vercel.app/)** · [Run locally](#running-it) · [Architecture diagrams](docs/architecture.md) · [Verification](verification/README.md)

## How it works

```mermaid
flowchart LR
  A["Choose area and count"] --> B["Jev or rules pick a quest"]
  B --> C["Recall and answer"]
  C --> D["Reveal and assess"]
  D --> E["Save progress"]
  E --> F["Review on a later day"]
```

- **Recall, then reveal.** Answers stay hidden until "Show answer"; revealing alone never counts as correct, and the app never advances on its own.
- **Spaced repetition.** Mistakes return the next day, correct answers after growing intervals. Per-field accuracy also surfaces weak areas.
- **Interruptions are safe.** Unsaved answers survive offline periods and failed saves, then sync when you are back online (offline solving covers IPA flashcards only; cloud-certification questions need a connection).
- **Jev only decides three things:** Choice (pick one candidate), Score (understanding level), and Noul (whether review is needed). It generates no text, and without a key the app uses rule-based selection with full functionality.

Details: [memorization UI notes](docs/memorization-ui.md).

## What it covers

| Area | Content |
| --- | --- |
| Network Specialist (NW) | 300 question units from the 2021–2025 spring exams: 275 morning questions marked automatically, 25 afternoon questions with per-subquestion self-assessment. Original IPA text, choices, and diagrams are shown as attributed scans |
| Registered Information Security Specialist | 1,050 morning flashcards (Applied Information 800 + Security Specialist 250) plus 45 afternoon / Subject B written questions linking to the official IPA PDFs |
| Fundamental Information Technology (FE) | 200 practice questions |
| AWS | AIF-C01 / CLF-C02 / SAA-C03 / SAP-C02, 200 questions each |
| GCP | All eight courses (foundation, associate, and professional), 200 questions each |
| Claude | 200 CCDV-F practice questions |
| G-Kentei | 150 practice questions |

These are original questions built from public guides and past-exam themes, not official exam questions (NW papers and Security Specialist written questions are shown or linked from official IPA sources). See [certification courses](docs/cloud-courses.md) and the [Network exam notes](docs/network-exam-learning.md).

> The former AI, cloud, and security reading fields are archived: their data is kept, but they no longer appear in the app.

## Running it

|  | Cloud | Local |
| --- | --- | --- |
| Runtime | Vercel + Supabase | Your PC (`npm start`) |
| Login | GitHub login + allowlist | None; listens on `127.0.0.1` only |
| Storage | Supabase Postgres, per-user with RLS | `data/store.json` |
| Jev API key | Vercel environment variable `JEV_API_KEY` | Saved in the Settings screen, or an environment variable |

Use the Node.js version in [`.nvmrc`](.nvmrc). Normal local study does not need an API key:

```bash
npm start
# open http://localhost:3000
```

For cloud deployment (Supabase project and schema, GitHub OAuth, Vercel environment variables, redirect URLs) and the full security design, see the [Japanese guide](README.ja.md).

## Architecture and development

![System architecture](docs/diagrams/system-architecture.svg)

More diagrams (code structure, login-to-quest sequence, recall flow): [docs/architecture.md](docs/architecture.md).

```bash
npm install --no-audit --no-fund
npm run check
npm test
lean verification/QuizIndex.lean
```

There is no build or lint step. CI (`.github/workflows/test.yml`) runs both on every PR and push to `main`, plus a separate Playwright job for the real UI.

| Path | Purpose |
| --- | --- |
| [api/](api) | Vercel Function entry (`/api/*`) |
| [lib/](lib) | API routing, quest engine, quiz logic, storage, security; bundled study material in [lib/content/](lib/content) |
| [public/](public) | Front end, PWA files, Network exam assets |
| [supabase/](supabase) | Tables and RLS policies |
| [docs/](docs) | Documentation and diagram sources ([index](docs/README.md)) |
| [scripts/](scripts) | NW import, diagram rendering, manual updates of archived reading data |

The catalog loads when requested; IPA offline preparation still runs in the background. See [performance and verification notes](verification/README.md) for the Lean proof boundary and test commands.

Answers never guess at missing explanations, and ordinary multiple-choice options are practice distractors generated from other cards — not IPA's original choices.

Full documentation index: [docs/README.md](docs/README.md).
