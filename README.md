# constellate

**A living semantic map of your ideas.** Every thought is a star; proximity means
conceptual kinship. Your tags and folders flatten ideas into buckets — embeddings
split them back into the threads you never named. Type a new spark and it drifts to
its kin in real time. Then ask Claude to name the threads and propose the mashups.

Local embeddings place the stars. Claude names and collides them. No cloud, no
API keys, your ideas never leave your machine.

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

## How it works

| Layer | What | Where |
|---|---|---|
| **Embeddings** | each idea → a vector | local Ollama (`nomic-embed-text`), cached in `state/` |
| **Edges** | top-3 cosine neighbors per idea | computed server-side |
| **Clusters** | deterministic agglomerative clustering | emergent threads + colored hulls |
| **Layout** | d3 force simulation | same-thread stars share a gravity well |
| **Dream pass** | name threads · propose mashups · flag graduations | `claude -p` (Sonnet), via your existing Claude Code auth |

The stars' **positions** come from local embeddings — Anthropic has no embeddings
endpoint, so that layer stays local on purpose. Claude does the **synthesis**: the
naming and the collisions. Machine compresses; model names.

It's ~1 file of Node (`server.mjs`, standard library only) and ~1 file of frontend
(`public/index.html`, d3 from a CDN). No build step, no `node_modules`.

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
| `PORT` | `4317` | bind port |
| `OLLAMA_HOST` | `http://localhost:11434` | local embedding server |
| `EMBED_MODEL` | `nomic-embed-text` | any Ollama embedding model |
| `DREAM_MODEL` | `claude-sonnet-4-6` | model for the dream pass |

The server binds to all interfaces, so it's reachable from your phone on the same
Wi-Fi at `http://<your-mac-ip>:4317`.

## Roadmap

- **Persist dreams** — write mashups back as new ideas; keep thread names.
- **Classify on capture** — assign a new star's domain via a fast model.
- **Wider corpus** — import notes, journals, and docs as fainter stars.
- **Pluggable sources** — Notion, Obsidian, Logseq, plain markdown.

## License

MIT © Nathan Mauro
