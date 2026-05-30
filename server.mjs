#!/usr/bin/env node
// constellate — a living semantic map of your ideas. Pure-Node server.
// Embeds ideas via local Ollama, computes semantic neighbors + clusters,
// serves a d3 force graph, accepts live captures that drift into place,
// and runs a Claude "dream pass" that names threads and proposes mashups.
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(fileURLToPath(import.meta.url));
// Your own ideas live in data/ideas.json (gitignored); the repo ships
// data/ideas.sample.json so a fresh clone has a sky to look at.
const DATA = join(ROOT, "data", "ideas.json");
const SAMPLE = join(ROOT, "data", "ideas.sample.json");
const STATE = join(ROOT, "state");
const CAPTURES = join(STATE, "captures.json");
const EMB_CACHE = join(STATE, "embeddings.json");

const OLLAMA = process.env.OLLAMA_HOST || "http://localhost:11434";
const EMBED_MODEL = process.env.EMBED_MODEL || "nomic-embed-text";
const DREAM_MODEL = process.env.DREAM_MODEL || "claude-sonnet-4-6";
const PORT = Number(process.env.PORT) || 4317;
const K_NEIGHBORS = 3;

// ---------- embedding ----------
const hash = (s) => createHash("sha1").update(s).digest("hex").slice(0, 16);

async function loadJSON(p, fallback) {
  try { return JSON.parse(await readFile(p, "utf8")); } catch { return fallback; }
}
async function saveJSON(p, v) {
  if (!existsSync(STATE)) await mkdir(STATE, { recursive: true });
  await writeFile(p, JSON.stringify(v, null, 2));
}

let embCache = {};
async function embed(text) {
  const key = hash(text);
  if (embCache[key]) return embCache[key];
  const res = await fetch(`${OLLAMA}/api/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, prompt: text }),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
  const { embedding } = await res.json();
  embCache[key] = embedding;
  await saveJSON(EMB_CACHE, embCache);
  return embedding;
}

const nodeText = (n) => `${n.title}. ${n.spark}`;

// ---------- math ----------
function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-9);
}

function knnLinks(vecs, ids, k) {
  const seen = new Set();
  const links = [];
  for (let i = 0; i < vecs.length; i++) {
    const sims = [];
    for (let j = 0; j < vecs.length; j++) {
      if (i === j) continue;
      sims.push([j, cosine(vecs[i], vecs[j])]);
    }
    sims.sort((x, y) => y[1] - x[1]);
    for (const [j, sim] of sims.slice(0, k)) {
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: ids[i], target: ids[j], weight: sim });
    }
  }
  return links;
}

// agglomerative (average-linkage) clustering over cosine distance.
// deterministic, handles outliers gracefully, intuitive for small N.
function clusterIdeas(vecs, k) {
  const n = vecs.length;
  if (n === 0) return [];
  k = Math.max(1, Math.min(k, n));
  const D = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) { const d = 1 - cosine(vecs[i], vecs[j]); D[i][j] = D[j][i] = d; }
  let groups = vecs.map((_, i) => [i]);
  const linkDist = (a, b) => { let s = 0; for (const i of a) for (const j of b) s += D[i][j]; return s / (a.length * b.length); };
  while (groups.length > k) {
    let bi = 0, bj = 1, best = Infinity;
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const d = linkDist(groups[i], groups[j]);
        if (d < best) { best = d; bi = i; bj = j; }
      }
    groups[bi] = groups[bi].concat(groups[bj]);
    groups.splice(bj, 1);
  }
  // stable labels: order clusters by their lowest member index
  groups.sort((a, b) => Math.min(...a) - Math.min(...b));
  const assign = new Array(n).fill(0);
  groups.forEach((g, ci) => g.forEach((idx) => (assign[idx] = ci)));
  return assign;
}

// ---------- graph assembly ----------
async function buildGraph() {
  const ideas = existsSync(DATA) ? await loadJSON(DATA, []) : await loadJSON(SAMPLE, []);
  const captures = await loadJSON(CAPTURES, []);
  const nodes = [...ideas, ...captures];
  const vecs = [];
  for (const n of nodes) vecs.push(await embed(nodeText(n)));
  const ids = nodes.map((n) => n.id);
  const k = Math.max(2, Math.min(7, Math.round(nodes.length / 2.2)));
  const clusters = clusterIdeas(vecs, k);
  const outNodes = nodes.map((n, i) => ({
    id: n.id, title: n.title, spark: n.spark, domain: n.domain,
    heat: n.heat || "Warm", status: n.status || "Raw", url: n.url || null,
    captured: n.captured || null, live: !!n.live, cluster: clusters[i],
  }));
  const links = knnLinks(vecs, ids, K_NEIGHBORS);
  return { nodes: outNodes, links };
}

// ---------- claude (via local CLI, no API key) ----------
function claudeText(prompt, model) {
  return new Promise((resolve, reject) => {
    const p = spawn("claude", ["-p", "--model", model, prompt],
      { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("claude timeout")); }, 150000);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(e.code === "ENOENT"
      ? new Error("the dream pass needs the `claude` CLI (Claude Code) on your PATH")
      : e));
    p.on("close", (c) => { clearTimeout(timer); c === 0 ? resolve(out) : reject(new Error(err || `claude exit ${c}`)); });
  });
}
function extractJSON(s) {
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b < 0) throw new Error("no JSON in model output");
  return JSON.parse(s.slice(a, b + 1));
}

function dreamPrompt(items) {
  return [
    "You are the synthesis engine for Nathan's idea constellation — he is an upward synthesizer who compresses scattered specifics into abstractions he hasn't named yet. Your job is to do the naming pass and the collision pass over his captured ideas.",
    "",
    "Each idea has: i (index), title, spark (the raw seed), cluster (an emergent semantic group from embeddings — NOT chosen by him).",
    "",
    "IDEAS:",
    JSON.stringify(items),
    "",
    "Do three things:",
    "1) THREADS — for each distinct cluster number present, give it a short evocative thread name (2-4 words) and a one-line essence that captures what secretly unites those ideas. Name the abstraction he hasn't named.",
    "2) MASHUPS — propose up to 3 collisions: pick 2 (sometimes 3) idea indices that, combined, yield a NEW idea that's more than the sum. Give each a punchy name and one vivid sentence. Favor non-obvious cross-cluster pairs.",
    "3) GRADUATE — flag 0-2 ideas that feel ready to become a real project, with one line on why now.",
    "",
    "Return ONLY valid JSON, no prose, no code fences, exactly this shape:",
    '{"threads":[{"cluster":0,"name":"...","essence":"..."}],"mashups":[{"ids":[0,1],"name":"...","idea":"..."}],"graduate":[{"i":0,"why":"..."}]}',
  ].join("\n");
}

// ---------- http ----------
function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "content-type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      return send(res, 200, await readFile(join(ROOT, "public", "index.html"), "utf8"), "text/html");
    }
    if (req.method === "GET" && req.url === "/api/graph") {
      return send(res, 200, await buildGraph());
    }
    if (req.method === "POST" && req.url === "/api/dream") {
      const graph = await buildGraph();
      const items = graph.nodes.map((n, i) => ({ i, title: n.title, spark: n.spark, cluster: n.cluster }));
      const raw = await claudeText(dreamPrompt(items), DREAM_MODEL);
      const dream = extractJSON(raw);
      const index = graph.nodes.map((n, i) => ({ i, id: n.id, title: n.title }));
      return send(res, 200, { dream, index, model: DREAM_MODEL });
    }
    if (req.method === "POST" && req.url === "/api/capture") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const { text, title } = JSON.parse(raw || "{}");
      if (!text || !text.trim()) return send(res, 400, { error: "empty" });
      const captures = await loadJSON(CAPTURES, []);
      const node = {
        id: "live-" + hash(text + captures.length),
        title: (title && title.trim()) || text.trim().split(/[.\n]/)[0].slice(0, 60),
        spark: text.trim(), domain: "Cross-cutting", heat: "Hot", status: "Raw",
        captured: new Date().toISOString().slice(0, 10), live: true,
        url: null,
      };
      captures.push(node);
      await saveJSON(CAPTURES, captures);
      const graph = await buildGraph();
      return send(res, 200, { node: graph.nodes.find((n) => n.id === node.id), graph });
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    send(res, 500, { error: String(e && e.message || e) });
  }
});

server.listen(PORT, async () => {
  embCache = await loadJSON(EMB_CACHE, {});
  console.log(`thought constellation → http://localhost:${PORT}`);
  console.log(`embeddings: ${EMBED_MODEL} via ${OLLAMA}`);
});
