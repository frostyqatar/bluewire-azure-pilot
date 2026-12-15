# Bluewire · lesson pipeline pilot

**One lesson, rebuilt from scratch to prove a new workflow:** the concept, the picture, and the learner's words are three separate artifacts — produced in that order, checked against each other by gates, and kept apart in the code.

- **Live pilot:** https://frostyqatar.github.io/bluewire-azure-pilot/
- **Repo:** https://github.com/frostyqatar/bluewire-azure-pilot
- **Lesson:** Virtual networks (VNets) and subnetting — one idea, built step by step in 5 beats.
- **Screenshots (local):** `shots/` — `before-v2-top.png` / `before-v2-watch.png` are the same lesson in the old v2 site; `pilot-*.png` are this pilot.

This repo contains **only the pilot lesson**. The other 233 lessons of the v2 course are untouched in `D:\Development\azure_lessons_v2` until this format is approved.

---

## The workflow flaw this fixes

The v2 course was written by pairing prose and "diagram JSON" in one pass, with a diagram vocabulary of two verbs (`focus`, `packet`). Measured across all 234 v2 lessons:

| v2 measurement | Result |
|---|---|
| Lessons whose diagram changes structure or values during the lesson | **0 / 234** — nodes and links are fixed; steps only highlight and dim |
| Visual beats with an actual state change | **0 / 1,010** — 942 move a dot, 68 glow a box |
| Separation between "content" and "visualisation" | none — same agent, same pass, diagram as an afterthought |
| Connections between lessons | none — no prerequisites, unlocks, callbacks or concept map |
| Learner screen | 8 stacked text blocks; the learner reads to learn and the picture illustrates the text |

The pilot inverts that:

1. **Decide the one idea and the connections first** (concept brief).
2. **Script the scene in time, before any wording exists** (visual script): what is hidden at the start, what appears, what changes state, where traffic travels and whether it gets through. The renderer reads *only* this file; it never sees the prose.
3. **Write the learner's words against the frozen visual beats** (learner copy), beat by beat, then 3 takeaways and one question.
4. **Run gates**: reject an artifact that breaks its own rules, and reject a seam where the artifacts disagree.

---

## The pipeline

```
pipeline/01-concept.json  ──►  one idea · mental model · builds on / unlocks · misconception · glossary
        │  (no coordinates, no UI wording)
        ▼
pipeline/02-visual.json   ──►  the scene + ordered state-changing ops per step  ──►  src/scene.js  (reads ONLY this)
        │  (no prose; frozen before copy is written)
        ▼
pipeline/03-copy.json     ──►  one-sentence · 5 captions keyed by step id · remember · quick check · "go deeper"
        │
        ▼
tools/validate.mjs        ──►  32 gates on the artifacts + the seams between them  ──►  pipeline/validation-report.{json,md}
tools/audit.mjs           ──►  30 real-browser checks of the built page
```

### 1 · Concept brief — `pipeline/01-concept.json`

No UI wording and no coordinates. It fixes what the lesson is *about*:

- `singleIdea` — ≤ 30 words
- `mentalModel` — the everyday scene, with an explicit mapping table (`everyday` ↔ `azure`)
- `buildsOn` / `unlocks` — the connection strip at the top of the page, and the vocabulary a callout in later copy is allowed to use
- `misconception` — the beginner trap to correct
- `glossary` — words used on screen, each with a one-line meaning

### 2 · Visual script — `pipeline/02-visual.json` (the source of truth for the renderer)

A 1040×560 logical stage with **6 positioned entities** (container / card / actor), each with an id, icon, tone, label, badge and box. Everything starts `hidden` except what is declared visible.

The lesson is a list of **ops** per step. This is the whole vocabulary the renderer understands:

| op | what it does on screen | used in pilot? |
|---|---|---|
| `show` / `hide` | an entity enters or leaves the scene (animated, laid out at its exact box) | `show` ✔ |
| `set` | replace label / badge / sub-text with a pulse | engine + validator |
| `state` | `active`, `good`, `warn`, `bad`, `off` — colour, ring, tint | `good` ✔ |
| `note` / `note-remove` | annotation chip with exact text, tone, icon and box | `note` ✔ |
| `flow` | animated packet along a curve (`from` → `via` → `to`), a label at an exact point, a result (`ok` = tick, `blocked` = packet bounces at a cross) | `ok` + `blocked` ✔ |
| `focus` | spotlight targets and dim everything else for that step only | ✔ |

The pixel-level spec is plain JSON — labels, addresses and coordinates are decided *here*, not in code:

```json
// step 2 — "You cut it into plots"
{ "op": "show", "target": "web" },
{ "op": "show", "target": "db" },
{ "op": "state", "target": "web", "value": "active" },
{ "op": "state", "target": "db", "value": "active" }

// step 4 — "Inside, they can talk": after the packet arrives, both cards turn green
{ "op": "flow", "id": "f-sql", "from": "webvm", "to": "orders",
  "via": [[806, 184], [806, 394]], "label": "SQL 1433", "labelAt": [866, 289], "result": "ok" },
{ "op": "state", "target": "webvm", "value": "good" },
{ "op": "state", "target": "orders", "value": "good" }

// step 5 — "Outside, the fence holds": spotlight the edge, then Internet's packet is refused
{ "op": "focus", "targets": ["internet", "vnet"] },
{ "op": "show", "target": "internet" },
{ "op": "flow", "id": "f-inet", "from": "internet", "to": "vnet",
  "via": [[236, 244]], "label": "blocked", "labelAt": [240, 214], "result": "blocked" }
```

What the learner actually watches, beat by beat:

| Beat | What is on the stage | What visibly changes | Caption (abridged) |
|---|---|---|---|
| 1 | Nothing, then a private range appears | `contoso-vnet` + `10.0.0.0/16` fades in, with a **Private space** note | You draw the fence |
| 2 | The VNet | Two empty subnets appear, active, `10.0.1.0/24` and `10.0.2.0/24` | You cut it into plots |
| 3 | Two subnets | `web-vm` appears in web-subnet (`10.0.1.4`), `orders-db` in db-subnet (`10.0.2.5`) | Your machines move in |
| 4 | Everything so far | A blue packet leaves web-vm, loops right, lands on orders-db with a tick; both cards turn green | Inside, they can talk |
| 5 | The whole figure | The edge gets spotlighted, `Internet` appears outside, its packet hits the VNet edge and bounces off a red cross; label `blocked` | Outside, the fence holds |

The state at any step is a **pure replay** of the ops of steps 0..N, so dots and Back/Next jump deterministically to exactly the right picture and replay the step's motion.

`src/scene.js` (~420 lines) is a generic consumer of that schema. It contains no VNet words, no addresses and no step logic. `src/main.js` wires the reader UI; `src/icons.js` maps icon names to inline SVG.

### 3 · Learner copy — `pipeline/03-copy.json`

Written after the visual is frozen, keyed to the same step ids. It holds only what the learner reads:

- `oneSentence` (≤ 26 words) — the card directly under the title
- `steps[]` — `{ id, title (≤ 7 words), text (12–46 words) }`, one per visual step, **same ids, same order**
- `remember[]` — 2–4 takeaways (≤ 22 words each)
- `quickCheck` — one question, 4 options, the right index, and a worked explanation
- `deeper` — analogy, why it matters, common mistake, the numbers — kept out of the first screen, behind one collapsed **Go deeper** toggle

---

## Gates and seams — `tools/validate.mjs`

Every gate is printed and saved to `pipeline/validation-report.json` / `.md`, and shown live in the app's *How this lesson was built* panel.

**Artifact rules** include: schema strings; `singleIdea` ≤ 30 words; a mental-model mapping of ≥ 2 pairs; at least one prerequisite and one unlock; glossary ≥ 2 terms; unique entity ids; every entity has a valid kind/tone and a box inside the canvas; every child sits inside its parent container; root containers never overlap; at least 3 steps; labels ≤ 30 chars / badges ≤ 18 / flow labels ≤ 18; each caption title ≤ 7 words and text 12–46 words; steps match 1:1 with the visual's steps; 4 quiz options with a valid answer and explanation; all four "Go deeper" blocks present.

**State rules** replay the ops: every op must reference a real entity, a real parent, a valid state, a note box inside the canvas, a flow whose `from` ≠ `to` with an in-bounds label point and a valid result. Crucially:

- **every step must contain at least one state-changing op** (a spotlight/`focus` alone is not a beat),
- **the scene must actually differ before and after the step** (visibility, states, labels, notes, or flows),
- the scene must grow from a small start to more entities by the end,
- at least one flow must be animated with an explicit result.

**Seam rules** — the artifacts must agree:

- every entity a step shows, hides, changes or routes traffic through is **named in that step's caption** (by its scene label);
- every IP address / CIDR mentioned in a caption is **visible on the scene** (in an entity label, badge, sub or op text);
- the one-sentence copy introduces no unrelated jargon;
- on-screen text stays within readable length limits.

Current result: **32 / 32 gates pass** (`npm run validate` prints the list).

## Behavioral audit — `tools/audit.mjs`

A real Chromium walkthrough of the built page (desktop + mobile), not a unit test:

- page loads with no horizontal overflow; no console errors, page errors, failed requests or HTTP ≥ 400;
- step 1 starts with only the VNet visible; clicking **Next** four times advances the caption, **changes the scene**, and the visible entities match the visual script's expected state at every step;
- step 2 shows both subnets before any machine; step 3 adds both machines; step 4 draws the `SQL 1433` flow with a tick; step 5 adds `Internet` and draws a blocked flow with a cross;
- **Watch again** restarts cleanly at step 1 with flows cleared; step dots jump directly to a step; ← / → move back/forward;
- quick check: right answer → green + explanation + options locked; wrong answer (on a fresh page) → red + names the right option + reason;
- **Go deeper** expands to 4 blocks + glossary; **How this lesson was built** opens with 3 artifact tabs + the 32-gate report and closes on Escape;
- mobile (390×844): the page never scrolls sideways; the figure scrolls inside its frame, auto-slides to the VNet instead of showing an empty margin, and tapping Next three times reaches step 4 with the SQL flow drawn.

Current result: **30 / 30 audit checks pass** (`npm run audit`).

---

## What the learner sees

First screen, top to bottom — one idea at a time:

1. **Where this fits** — a single strip: `Builds on → [IP addresses & subnet masks] · This lesson → [Virtual networks (VNets) and subnetting] · Unlocks → [Routing between subnets] [Network security groups]`.
2. **Title** and the **In one sentence** card.
3. **The player** — the figure is the hero, width of the page. Under it, only: `Step 2 of 5` + dots + Replay, the beat's short title, two sentences of copy, and Back / Next. ← / → / R work from the keyboard.
4. When the figure finishes: **Remember** (3 chips) beside **Quick check** (one question; options lock and explain the answer).
5. One collapsed **Go deeper** card: everyday analogy, why it matters, common mistake, a closer look at the numbers, and small glossary chips.
6. A footnote: *"Three separate artifacts made this page: a concept brief, a visual script, and learner copy. The picture reads only the visual script."* — with **See how it was built**, which opens a panel with the raw JSON of all three artifacts and the live gate report.

The **How this lesson was built** button in the top bar opens the same panel. It exists so a reviewer can audit the workflow from inside the product, not just from this README.

---

## Run it

```bash
cd D:\Development\azure_pilot
npm install
npm run validate     # 32 gates → pipeline/validation-report.md
npm run dev          # dev server (Vite)
npm run build        # validate + production build → dist/
npm run preview      # serves dist/ on http://localhost:4230/
npm run audit        # needs preview running (or BASE=https://... npm run audit)
npm run deploy       # build + push dist/ to the gh-pages branch
```

`npm run audit` resolves Playwright from `D:/Development/adhd/node_modules/playwright` (same setup as the v2 course) and honors a `BASE` environment variable to audit a deployed URL.

### File map

```
pipeline/01-concept.json    concept brief — idea, mental model, connections, glossary
pipeline/02-visual.json     visual script — the renderer's only input
pipeline/03-copy.json       learner copy — written against the visual step ids
pipeline/validation-report.json / .md   generated by validate (imported by the app)
tools/validate.mjs          gates: artifacts + seams
tools/audit.mjs             Playwright walkthrough of the built page
src/scene.js                visual engine for schema bluewire-visual/3
src/main.js                 page shell, player, quiz, go-deeper, build overlay
src/icons.js                inline SVG icons
src/styles.css              warm paper / textbook theme, responsive rules
index.html, vite.config.js  Vite entry (relative base, deploys under any sub-path)
shots/                      desktop, mobile, and before (v2) screenshots
```

### About the content of this pilot

The three artifacts for this lesson were hand-authored (by the assistant, not by a free model) so the reference example is as tight as possible. Free-model agents were not used for the pilot; when the format is approved, they will be run **stage by stage** — concept briefs for a whole module first so the `buildsOn` / `unlocks` graph is consistent, then visual scripts, then copy against frozen scripts — with the same gates rejecting any artifact that fails, before anything is rendered.

---

## Scope — what this pilot does not prove yet

- **It is one lesson.** There is no home page, module outline, search, or progress bar here on purpose; this page exists to judge the lesson format, the visual engine, and the pipeline.
- **Connections are a strip of labels, not links.** `buildsOn` / `unlocks` are validated and displayed, but in a full course they should resolve to real lesson ids, a concept map, and callbacks in the copy. That graph is not built in this pilot.
- **The engine vocabulary is deliberately small.** `show`, `hide`, `set`, `state`, `note`, `note-remove`, `flow` and `focus` are implemented and gate-checked; this lesson exercises `show`, `note`, `flow`, `state` and `focus`. `hide`, `set` and `note-remove` have not yet been exercised by a real lesson. Visual patterns like queues filling, tables, or split/compare views are **not** in the schema yet — if the next lessons need them, they should be added as small named ops and gated, never as per-lesson custom code.
- **Mobile uses horizontal scrolling inside the figure** (at 62% scale) so labels stay legible; the figure slides to the relevant content. It has only been checked at 390×844 in Playwright.
- **The copy is still machine-authored.** Structure, seams and claims-on-screen are gated; a human accuracy pass is still worth doing before relying on the course.

### Suggested next step

Approve the format (or mark up the pilot), then run **Module 1 (10 lessons)** through the same three stages with free-model agents as *batch 1* — concept briefs together so links line up, then visual scripts, then copy — and confirm the gates hold with model-written artifacts before regenerating the remaining 223 lessons and the course shell around them.
