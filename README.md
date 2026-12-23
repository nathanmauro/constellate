# constellate

**A living semantic map of your ideas.** Every thought is a star; proximity means
conceptual kinship. Your tags and folders flatten ideas into buckets — embeddings
split them back into the threads you never named. Type a new spark and it drifts to
its kin in real time. Then ask Claude to name the threads and propose the mashups.

Local embeddings place the stars. The optional Claude dream pass sends the sky
to Claude through your existing CLI authentication. Orbit reads Black Box locally;
Black Box owns any separately enabled hosted judgment calls.

![constellate — the dream pass: Claude-named threads, mashup ghost edges, and the dream panel](docs/hero.png)

---

## Why

Capture tools turn thoughts into **rows**. Rows are where thoughts go to flatten — a
list can't show you that three ideas from three different weeks are secretly the same
idea wearing different clothes. constellate gives the pile a *space*: a map where
distance is meaning, clusters are themes, and a new thought visibly falls in among
its relatives.

## Quick start

You need [Node 18+](https://nodejs.org), [Ollama](https://ollama.com) for local
embeddings, and (optionally) the [Claude Code](https://claude.com/claude-code) CLI
for the dream pass.

```bash
# 1. one-time: pull the local embedding model
ollama pull nomic-embed-text

# 2. run it
git clone https://github.com/nathanmauro/constellate.git
cd constellate
npm start                 # → http://localhost:4317
```

Open **http://localhost:4317**. It ships with a demo sky so there's something to
look at immediately. Drop your own ideas into `data/ideas.json` (see
[Your own ideas](#your-own-ideas)) and they take over.

## What you can do

- **Hover** a star → read the spark. **Click** → open its source link.
- **Drag** to rearrange · **scroll** to zoom. The layout settles and auto-fits.
- **`add star`** (bottom bar) → type a half-formed thought. It embeds locally and
  joins the constellation right next to its nearest ideas. Capture becomes drawing.
- **`✦ dream`** (bottom-left) → Claude reads the whole sky and:
  - **names each thread** (the legend stops being a guess),
  - **proposes mashups** — non-obvious collisions, drawn as dashed ghost edges,
  - **flags graduation candidates** — ideas ready to become real projects.

![the plain map — stars placed by local embeddings, clustered into threads](docs/map.png)

## Orbit — the sky in motion

**http://localhost:4317/orbit** puts your agents *into* the sky. constellate subscribes to
[Black Box](https://github.com/nathanmauro/black-box)'s live event stream and draws every
session on your machine as a **comet** over the idea stars:

- a comet's **position** is the embedding of what it is doing right now, hung from its
  nearest idea stars (same local model, same vector space); its **tail** is where it has been;
- **fragments** bud off a parent when it spawns a subagent or worker, orbit it, and collapse
  back on return — real lineage from Black Box, not inferred lanes;
- **voice** is the brightest comet: the realtime voice session's utterances arrive through the
  same stream, filled dots for your words, rings for the agent's;
- **judgments** label each beat, if your Black Box serves them. The public version doesn't yet, so
  Orbit runs without them: phase stays unlabeled and kinship comes from the local embeddings. They are
  phase (exploring · building · verifying · deciding · handing off · blocked · conversing),
  salience, novelty, and kinship with every other live comet;
- kinship between comets with no common ancestor draws a **resonance** glow: a conjecture that
  two threads are secretly one. Click it (or shift-click two comets and press braid) to
  **braid** them into a named stream. The braid is written back to Black Box — a meld when the
  sessions share a project, a `Braid` event otherwise — so future agents recall it.

The bottom bar scrubs time (15 m · 1 h · 4 h · today); the panel shows bodies, the merged
**river** of beats, and your streams. Orbit loads the latest 250 persisted judgments
per session and subscribes to live `judgment.appended` updates. Its visual beats may
fold or split recorded events; each uses the newest available judgment among its
events. Older or unjudged beats retain cosine kinship, labelled as such. Orbit does
not make provider calls or classify historical events, even if its environment has
a `TYPESAFE_API_KEY`. Black Box down → it reconnects and keeps the last picture.

Port 4317 is also the OpenTelemetry default. If a collector already has it, run
`PORT=4325 npm start` and open http://localhost:4325/orbit. `/api/orbit/status` shows whether
Black Box, the embeddings and the judgments are reachable.

Design and the proposed Black Box-side changes (a native cortex stage, a richer stream):
[`docs/superpowers/specs/2026-09-21-orbit-design.md`](docs/superpowers/specs/2026-09-21-orbit-design.md).

## How it works

| Layer | What | Where |
|---|---|---|
| **Embeddings** | each idea → a vector | local Ollama (`nomic-embed-text`), cached in `state/` |
| **Edges** | top-3 cosine neighbors per idea | computed server-side |
| **Clusters** | deterministic agglomerative clustering | emergent threads + colored hulls |
| **Layout** | d3 force simulation | same-thread stars share a gravity well |
| **Dream pass** | name threads · propose mashups · flag graduations | `claude -p` (Sonnet), via your existing Claude Code auth |
| **Orbit** | live sessions as comets, lineage, resonance, braids | Black Box SSE (`:8766`) → `orbit/` → `/api/orbit/stream` |
| **Cortex** | phase · salience · novelty · kinship per recorded beat | Black Box judgments when served (not in the public version yet); Orbit makes no hosted classifier calls |

The stars' **positions** come from local embeddings — Anthropic has no embeddings
endpoint, so that layer stays local on purpose. Claude does the **synthesis**: the
naming and the collisions. Machine compresses; model names.

It's ~1 file of Node (`server.mjs`, standard library only) plus the small `orbit/` modules,
and two frontend files (`public/index.html`, `public/orbit.html`, d3 from a CDN). No build
step, no `node_modules`. Tests: `npm test`.

## Your own ideas

The repo ships `data/ideas.sample.json` (a generic demo sky). To use your own,
create `data/ideas.json` — it's gitignored, so your private thinking never gets
committed or pushed:

```json
[
  {
    "id": "any-stable-id",
    "title": "Short title",
    "spark": "The raw, half-formed thought. This is what gets embedded.",
    "domain": "Optional label",
    "heat": "Hot | Warm | Cold",
    "status": "Raw | Cooking | Promoted | Archived",
    "url": "https://optional-source-link"
  }
]
```

If `data/ideas.json` exists it's used; otherwise the sample sky loads.

## Configuration

All via environment variables:

| Var | Default | Notes |
|---|---|---|
| `HOST` | `127.0.0.1` | bind address; loopback by default |
| `PORT` | `4317` | bind port; use another, such as `4325`, if an OpenTelemetry collector has it |
| `OLLAMA_HOST` | `http://localhost:11434` | local embedding server |
| `EMBED_MODEL` | `nomic-embed-text` | any Ollama embedding model |
| `DREAM_MODEL` | `claude-sonnet-4-6` | model for the dream pass |
| `BLACKBOX_URL` | `http://127.0.0.1:8766` | Black Box base URL |
| `ORBIT` | `1` | `0` disables the orbit subscriber entirely |
| `ORBIT_WINDOW_MIN` | `120` | minutes of Black Box history replayed at start |

The server binds to loopback by default. Setting `HOST=0.0.0.0` exposes the app
to your network; only do so when that access is intended.

## Roadmap

- **Persist dreams** — write mashups back as new ideas; keep thread names.
- **Classify on capture** — assign a new star's domain via a fast model.
- **Wider corpus** — import notes, journals, and docs as fainter stars.
- **Pluggable sources** — Notion, Obsidian, Logseq, plain markdown.

## License

MIT © Nathan Mauro
