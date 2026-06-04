#!/usr/bin/env node
// Pull ideas from your Todoist "Idea Cooker" into constellate as live stars.
// One-way mirror (Todoist is the source of truth), idempotent: dedups by the
// todoist task id AND by normalized spark text, so re-running never duplicates.
// Stdlib only — same ethos as server.mjs. Token reused from the `todo` CLI.
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))); // scripts/ -> repo root
const DATA = join(ROOT, "data", "ideas.json");
const SAMPLE = join(ROOT, "data", "ideas.sample.json");
const CAPTURES = join(ROOT, "state", "captures.json");

const API = "https://api.todoist.com/api/v1";
const PROJECT = process.env.CONSTELLATE_TODOIST_PROJECT || "6gjcW2v9f3QVvpmP"; // Idea Cooker
const PORT = process.env.CONSTELLATE_PORT || "4317";

// token: $TODOIST_TOKEN, else the login keychain entry the `todo` CLI uses.
function token() {
  if (process.env.TODOIST_TOKEN) return process.env.TODOIST_TOKEN.trim();
  try {
    return execFileSync(
      "security",
      ["find-generic-password", "-a", "todoist", "-s", "todo-cli", "-w"],
      { encoding: "utf8" },
    ).trim();
  } catch {
    throw new Error(
      "no Todoist token — set $TODOIST_TOKEN or add it to the login keychain (service todo-cli, account todoist)",
    );
  }
}

async function loadJSON(p, fb) {
  try { return JSON.parse(await readFile(p, "utf8")); } catch { return fb; }
}

const norm = (s) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();

// walk the v1 {results, next_cursor} pages for one project
async function fetchProjectTasks(tok) {
  const out = [];
  let cursor = null;
  do {
    const u = new URL(`${API}/tasks`);
    u.searchParams.set("project_id", PROJECT);
    u.searchParams.set("limit", "200");
    if (cursor) u.searchParams.set("cursor", cursor);
    const res = await fetch(u, { headers: { authorization: `Bearer ${tok}` } });
    if (!res.ok) throw new Error(`todoist ${res.status}: ${await res.text()}`);
    const data = await res.json();
    out.push(...(Array.isArray(data) ? data : data.results || []));
    cursor = Array.isArray(data) ? null : data.next_cursor || null;
  } while (cursor);
  return out;
}

const heatFor = (p) => (p >= 3 ? "Hot" : "Warm"); // todoist priority: 4=urgent .. 1=normal

function toNode(t) {
  const title = (t.content || "").trim();
  const desc = (t.description || "").trim();
  return {
    id: `todoist-${t.id}`,
    title: title.slice(0, 70),
    spark: desc ? `${title}\n${desc}` : title,
    domain: "Cross-cutting",
    heat: heatFor(t.priority || 1),
    status: "Raw",
    captured: new Date().toISOString().slice(0, 10),
    live: true,
    url: `https://todoist.com/showTask?id=${t.id}`,
  };
}

(async () => {
  const tok = token();
  const tasks = await fetchProjectTasks(tok);

  const ideas = existsSync(DATA) ? await loadJSON(DATA, []) : await loadJSON(SAMPLE, []);
  const captures = await loadJSON(CAPTURES, []);
  const all = [...ideas, ...captures];
  const haveIds = new Set(all.map((n) => n.id));
  const haveText = new Set(all.map((n) => norm(n.spark || n.title)));

  const fresh = [];
  for (const t of tasks) {
    const node = toNode(t);
    if (!node.title) continue;
    if (haveIds.has(node.id)) continue;
    if (haveText.has(norm(node.spark)) || haveText.has(norm(node.title))) continue;
    haveIds.add(node.id);
    haveText.add(norm(node.spark));
    fresh.push(node);
  }

  if (fresh.length) {
    captures.push(...fresh);
    await writeFile(CAPTURES, JSON.stringify(captures, null, 2));
  }

  // warm the graph so new stars embed + place now (no-op if the server is down)
  let warmed = false;
  try { await fetch(`http://localhost:${PORT}/api/graph`); warmed = true; } catch {}

  console.log(
    `constellate ← todoist: ${tasks.length} task(s) in Idea Cooker, ${fresh.length} new` +
      (fresh.length ? ` → state/captures.json` : `, nothing to add`) +
      (warmed ? " (graph warmed)" : " (server down — they'll appear on next start)"),
  );
  for (const n of fresh) console.log(`  ✦ ${n.title}`);
})().catch((e) => {
  console.error(`pull failed: ${e.message}`);
  process.exit(1);
});
