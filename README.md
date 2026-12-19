# Jev Learning Quest

English | [日本語](README.ja.md)

**What should I practice today?** Choose a topic and a question count. Jev picks one quest, then the app brings back questions you missed. Without a Jev key, built-in rules pick the quest instead.

**[Open the app](https://todays-learning-quest.vercel.app/)** · [Run locally](#run-locally) · [Architecture](#architecture)

## Study flow

```mermaid
flowchart LR
    A["Choose a topic and count"] --> B["Work on one quest"]
    B --> C["Reveal and assess"]
    C --> D["Save and review later"]
```

- **Recall first.** Revealing an answer does not grade it or advance to the next question.
- **Review later.** Missed flashcards return the next day. Correct answers are spaced further apart.
- **Practice IPA flashcards offline.** The app prepares a deck while online and syncs queued results when the connection returns.

## Study material

| Area | Material |
| --- | --- |
| IPA | Network Specialist (NW): 300 exam units. Applied Information and Security Specialist: 1,050 flashcards. Security Specialist: 45 written exercises. Fundamental IT: 200 practice questions. |
| Cloud | Four AWS and eight Google Cloud courses, 200 questions per course. |
| AI | Claude CCDV-F: 200 questions. G-Kentei: 150 questions. |

NW shows attributed scans of IPA's 2021–2025 exams. Morning questions use the official keys; afternoon questions are self-assessed by subquestion. The other flashcards are practice material; Security Specialist written exercises link to official IPA PDFs. [Certification courses](docs/cloud-courses.md) · [NW material](docs/network-exam-learning.md)

## Run locally

Use the Node.js version in [`.nvmrc`](.nvmrc). No login or API key is required.

```bash
git clone https://github.com/moruku36/jev-learning-quest.git
cd jev-learning-quest
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The cloud app uses GitHub sign-in and an allowlist. [Cloud setup and configuration (Japanese)](docs/deployment.md)

## Architecture

![Cloud and local architecture: browser to application, with Supabase for cloud storage and JSON for local storage](docs/diagrams/system-architecture.en.svg)

**Cloud:** Vercel + Supabase. **Local:** Node.js + JSON. Both modes share the same study content and quest logic, but use different authentication and storage paths. Optional AI calls originate on the server. [Data flow and architecture notes](docs/architecture.md)

## Development and verification

Run `npm install --no-audit --no-fund`, then `npm run check` and `npm test`. The ordered quiz index also has a [Lean model and verification notes](verification/README.md).

[Study UI notes](docs/memorization-ui.md) · [Documentation index](docs/README.md)
