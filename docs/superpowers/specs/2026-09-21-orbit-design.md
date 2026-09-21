# constellate · orbit — the machine's cognitive weather

*Design spec · 2026-09-21 · status: accepted-by-default (built under Nathan's standing "synthesize, don't ask" rule; redirect anything here and the build follows).*

## The reframe

constellate has one species today: the **idea**, a star placed by a local embedding. Black Box has
another: the **event**, a row with a session, a client, a repo and a timestamp. Nathan asked for the
live journey of everything agent-shaped on his machine — voice included — drawn with real branches,
with conjecture about what is secretly the same thread, and with a way to braid unrelated branches
into one stream.

The unifying observation: **an agent session is an idea in motion.** Its events are sparks. Its
meaning drifts as the work changes. It has kin exactly the way ideas do. And Nathan speaking is a
session too — the brightest one.

So orbit does not add a dashboard next to the sky. It puts **bodies in motion over the star field**:

| Species | Was | Becomes |
|---|---|---|
| idea | a star | a star (unchanged) |
| session | a row in Black Box | a **comet**: a head placed by the embedding of its current beat, a fading tail of where it has been |
| spawn (subagent / worker) | a `session_links` row | a **fragment** that buds off the parent's head, orbits it while alive, and collapses back on stop |
| voice call | prompts wrapped in `<realtime_delegation>` | the **human comet**, white-gold, filled dots for Nathan's words |
| "these are the same thread" | nothing | **resonance**: Jev's conjecture, drawn as a glow bridge between lineages with no common ancestor |
| Nathan confirming a resonance | nothing | a **braid**: a named stream over N lineages, persisted to Black Box as a meld |

Position is meaning. Time is the tail. Lineage is drawn, not inferred. Conjecture glows; confirmation braids.

## What already exists (and is reused as-is)

- **Black Box** (`~/Developer/proj/sba-agentic`, `127.0.0.1:8766`) is the single event fabric. Every
  Claude and Codex hook, every MCP capture, and the realtime-voice bridge already land in it.
  `GET /api/stream` (SSE) pushes `event.appended` / `session.updated` summaries;
  `GET /api/events/{id}` hydrates bodies; `GET /api/events?since&before` backfills;
  `GET /api/sessions/{id}/links` and `spawned_by` carry lineage (`spawned | steered | continued`);
  `POST /api/melds` persists a cross-session artifact. Embeddings are already computed at ingest with
  **the same model constellate uses** (`nomic-embed-text`, 768-d), so ideas and events share one space.
- **Voice** is already in the fabric: the Codex realtime voice session posts each utterance as a
  `UserPromptSubmit` whose text is `<realtime_delegation><input>…</input><transcript_delta>…` and each
  call end posts a `Handoff` under a `codex-voice:<call>:<task>` session. orbit unwraps this; it does not
  open a second input.
- **The Codex "live canvas / conversation runner" branches** (Java + PixiJS, unmerged) answer a
  different question — *what did I think today*, as settled concept notes from one voice call — and
  say explicitly that their lanes are notebook groups, not detected forks. orbit is complementary:
  it answers *what is happening right now, agent-wise, and how it relates*, from the fabric, with
  real forks. Its notes can become stars later (the "wider corpus" roadmap item). Nothing there is
  merged, modified, or depended on.
- **Jev** (`api.typesafe.ai/v1/systemone`, `TYPESAFE_API_KEY` present) answers a fan-out of typed
  questions in ≈370 ms. Measured today with a phase Choice, two kinship Nouls and a novelty Score in
  one call: 717 input tokens, 118 output tokens.

## Where each change belongs

This is the "most sense" layout, not the "least typing" one.

### Black Box owns classification and the stream (proposed, additive, not yet deployed)

1. **Cortex stage.** A `@Order(35)` listener after `EmbeddingIndexer`, backed by a `Judge` port with a
   Jev adapter (`SBA_JUDGE=jev|none`). It folds a session's events into **beats** (the coalescing rule
   below), asks the versioned question set, and writes `event_judgments(event_id, judge, model,
   version, answers_json, judged_at)`. It publishes `judgment.appended {eventId, sessionId, phase,
   salience, novelty, human, kin:{sessionId:p}}` on SSE. Beats keep Jev at ≈ one call per session per
   few seconds regardless of tool-call rate.
2. **Stream v2.** `event.appended` gains `role`, `textPreview` (≤ 240 chars) and `parentSessionId`;
   `session.updated` gains `spawnedBy` and `linkTypes`; the stream honours `Last-Event-ID` and a
   `?since=` replay-then-follow cursor. Today a consumer must hydrate every event by id; a live picture
   should not need a round trip per tick.
3. **Voice as a first-class source.** The realtime bridge should post `source=voice`,
   `role=user|assistant`, plain utterance text, `metadata.callId`, instead of hiding speech inside a
   prompt envelope. Until then orbit unwraps the envelope.
4. **Braids as melds without a project.** `POST /api/melds` requires a `projectKey`; a braid can span
   projects. Accept `projectKey=null` with `metadata.kind="braid"` and `sessionIds` across projects.

The question set is one JSON file, versioned (`orbit-jev-v1`), shared by both hosts. constellate ships a
**shim cortex** that asks the identical questions from the consumer side whenever Black Box does not
emit `judgment.appended`. When the Black Box stage lands, the shim goes idle by itself.

### constellate owns the picture

- A new page `/orbit` (d3, no build step, same aesthetic as the sky).
- An `orbit/` server module (Node stdlib): Black Box subscriber, beat folder, shim cortex, world
  model, kin-star anchoring, braid persistence, and its own fused SSE for the page.
- The star field is factored into `public/sky.js` so the sky page and the orbit page draw stars the
  same way.

## The model

```
Body      { id: blackBoxSessionId, source, clientSessionId, cwd, project, title,
            parent: bodyId|null, linkType: 'spawned'|'steered'|'continued'|null,
            voice: bool, alive: bool, startedAt, lastAt,
            beats: Beat[] (ring, ≤ 60), braid: braidId|null }
Beat      { id: sha1(sessionId + firstEventId), sessionId, t0, t1,
            events: [{ id, type, tool, role, text }], text /* folded, ≤ 1500 chars */,
            vec: float[768] | null,
            anchors: [{ star: ideaId, w }] | { horizon: radians },
            judgment: { phase, salience, novelty, human, kin: { bodyId: p }, model, version } | null }
Resonance { a, b /* bodyIds, a < b, no common ancestor */, score /* decayed */,
            hits: [{ beatId, p, t }], since, braided: bool }
Braid     { id, name, members: [bodyId], createdAt, meldId|null, evidence: [beatId] }
```

**Beats, not ticks.** Events in one session fold into the open beat while they arrive ≤ 4 s apart and
the beat holds < 12 events and < 1500 chars of folded text; otherwise a new beat opens. A prompt,
a decision/handoff/observation capture, or a subagent start/stop always closes the open beat. The
beat is what gets embedded and judged. A comet moves once per beat, so it *moves* instead of
jittering, and Jev sees a sentence of work instead of an `ls`.

**Lineage.** `session.updated`/`spawned_by` and `GET /api/sessions/{id}/links` give parents. Child
sessions keyed `<parent>:<agentId>` are fragments. A `Handoff` whose `toAgent` names a client, followed
within 10 min by a session start in the same cwd from that client, is drawn as a `continued` arc (dashed)
and proposed back to Black Box as a `continued` link only when the child's first beat has kin ≥ 0.7
with the handoff — conjecture never writes lineage on its own.

**Voice.** A `UserPromptSubmit` whose text matches `<realtime_delegation>` yields a human beat with
`text = <input>` and `human = 1` (no Jev needed for that bit; code owns known rules). The
`transcript_delta` assistant fragments fold into the same body as assistant beats. Bodies whose
clientSessionId starts with `codex-voice:` are merged into their task session (the id carries it).

**Resonance.** For each judged beat, `kin_k` is asked for the current head beat of up to 8 other live
bodies (most recent first, excluding ancestors/descendants and braid-mates). Resonance between two
lineages is an exponentially decayed accumulator: `score = score·e^(−Δt/20min) + p·salience/2` on each
hit with `p ≥ 0.6`. A bridge draws at `score ≥ 0.55` with opacity ∝ score; it fades on its own if the
work diverges. No Jev key → resonance falls back to cosine between head vectors (labeled `cosine`, drawn
thinner) so the picture never goes blind.

**Braid.** Nathan clicks a bridge (or multi-selects comets) and names the stream, or accepts the default
name (the most salient beat's first line). Members become one lineage for further resonance. The braid
is persisted to Black Box as a meld: `{ projectKey: <first member's project>, title, body: <river
markdown>, provider: "constellate", model: "orbit", promptVersion: "orbit-braid-v1", executionMode:
"manual", sessionIds, metadata: { kind: "braid", members, evidence } }` — so future recall knows these
threads were one. Unbraid does not delete the meld; it marks the local braid closed.

**Placement — anchored, not projected.** A beat's position is the softmax-weighted mean of the
positions of its four nearest idea stars (cosine, temperature 0.08), computed client-side from the live
star layout: the server sends anchors, the page resolves pixels. The comet literally hangs from its kin
stars; drag a star and its comets follow. If the best cosine is below 0.40 the beat sits on the
**horizon** — a ring outside the star field at an angle from a fixed random projection of the vector —
so unrelated work spreads out consistently and drifts inward when a related idea is captured.

## The question set · `orbit/questions.json` · version `orbit-jev-v1`

State (structured JSON):

```
{ "beat":   { "source", "repo", "sessionTitle", "events": [ { "type", "tool", "role", "text" } ] },
  "trail":  [ "previous beat lines (≤ 5)" ],
  "others": [ { "k", "source", "repo", "title", "latest" } ] }
```

Questions, all in one request:

| id | type | instructions | criteria |
|---|---|---|---|
| `phase` | choice | What kind of work does `beat` represent right now? Judge by substance, not by tool names. | conversing · exploring · building · verifying · deciding · handing_off · blocked |
| `salience` | score | How much would Nathan want to notice `beat` in a live picture of his day? | routine mechanics → meaningful progress → a turning point |
| `novelty` | score | How does `beat` relate to `trail`? | continues it → new direction inside the same work → a different thread entirely |
| `human` | noul | Does `beat` contain Nathan's own words, spoken or typed, rather than only agent or tool output? | true: a prompt, utterance, or dictated note · false: only tool output, code, or the agent's prose |
| `kin_<k>` | noul | Is `beat` working on the same underlying thread as `others[k]`, judged by what the work is about rather than by repo path or client? | true: same thread even across repos · false: different work, even in the same repo |

Thresholds (provisional, to be tuned on Nathan's day): bridge at resonance 0.55; kin hit at p ≥ 0.6;
salience drives glow radius; phase drives colour; novelty ≥ 1.5 fires a burst on the comet.
Judgments are cached by beat id in `state/orbit.json` so replay never re-judges.

## Visual grammar

- **Stars** as today. **Comets**: head radius by salience, colour by phase (conversing white-gold ·
  exploring ice · building gold · verifying green · deciding violet · handing_off rose · blocked ember
  pulse · unjudged grey). Tail: the last 12 beat positions as a fading Catmull–Rom path.
- **Fragments** orbit their parent on a short force link; birth is a bud from the parent's head, stop is
  a collapse with a flash. `continued` arcs are dashed.
- **Resonance** is a soft glow bridge; hover shows the evidence beats; click braids.
- **Braid** members share a coloured halo ring; the stream panel lists braids and opens the **river**:
  merged, time-ordered beats of all members, each in its channel colour, confluences marked.
- **The human comet** is the brightest body; its beats are filled dots (agent beats are rings), matching
  the runner's grammar.
- **Time** is a scrubber at the bottom: live · last 15 m · last hour · today. Paused follow queues
  arrivals and counts them (`back to now · N`). Replay backfills via `/api/events?since&before` and
  refolds beats, judgments cached.
- Reduced motion: no pulse, no bursts, instant jumps.

## Interfaces

Server (`server.mjs` mounts `orbit/`):

| route | purpose |
|---|---|
| `GET /orbit` | the page |
| `GET /api/orbit/snapshot` | the whole world (bodies, beats, resonances, braids, stars' ids) |
| `GET /api/orbit/stream` | SSE: `body`, `beat`, `resonance`, `braid`, `status` |
| `POST /api/orbit/braid { members, name? }` | create a braid, persist meld, return braid |
| `POST /api/orbit/unbraid { id }` | close a braid locally |
| `POST /api/orbit/replay { since, until }` | backfill a window into the world |
| `GET /api/orbit/status` | black box / ollama / jev reachability, counts, judge mode |

Modules: `orbit/blackbox.mjs` (SSE client, reconnect, hydrate, backfill), `orbit/beats.mjs` (fold),
`orbit/cortex.mjs` (questions, Jev call, validation, cache, cosine fallback), `orbit/anchors.mjs`
(kin-star anchoring + horizon), `orbit/world.mjs` (bodies, lineage, resonance, braids, persistence,
broadcast), `orbit/voice.mjs` (envelope unwrapping). Each is pure where it can be and tested with
`node --test`.

## Error handling

Black Box down → status shows it, subscriber reconnects with backoff, page keeps the last world.
Ollama down → beats keep judgments but no anchors; comets hold their last position and the status says
why. Jev down or no key → judgments null; phase grey; resonance from cosine only, labelled. Malformed
Jev answers are rejected whole (validated like the agency-scope adapter). Meld persistence failure keeps
the braid local and flags it unsynced. Nothing here ever writes to a session's own events, never
modifies hooks, and never restarts Black Box.

## Testing

Unit (`node --test test/orbit/*.test.mjs`): beat folding boundaries; voice unwrapping; anchor maths
(softmax weights, horizon fallback); resonance decay and ancestor exclusion; cortex request shape and
answer validation with a mocked fetch; Black Box SSE parsing and hydration with a mocked server.
Through use: run the server against the live fabric, open `/orbit` in headless Chrome, screenshot,
confirm bodies for the sessions currently running, a fragment for a spawned explorer, a human comet if a
voice call is live, at least one resonance on today's Jev-themed sessions, and a braid round trip that
lands as a meld in Black Box.

## Out of scope now

Merging the Java runner line; Black Box Java changes deployed to the running service (they are
proposed here and can be built on a branch by a Codex worker); a mobile layout; a 3-D view.
