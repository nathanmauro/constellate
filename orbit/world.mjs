// The world: bodies (sessions in motion), their beats, lineage, resonance
// (conjecture), and braids (confirmed streams). Fed by the Black Box
// subscriber, judged by the cortex, anchored to the idea stars, broadcast to
// the page over SSE, persisted lightly (judgments + braids) so a restart
// never re-judges what it already knows.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import { fold, flush, normType, beatTitle } from "./beats.mjs";
import { unwrapVoice, voiceTaskOf } from "./voice.mjs";
import { anchorsFor, cosine, updateHub } from "./anchors.mjs";

export const RES = { hit: 0.6, cosineHit: 0.72, bridge: 0.55, halfLifeMs: 20 * 60 * 1000, maxOthers: 8 };
const BEATS_PER_BODY = 60;
const RELAY = /^\s*<(agent-message|system-reminder|task-notification|local-command|command-name)/i;

export const projectOf = (cwd) => {
  if (!cwd) return null;
  const m = String(cwd).match(/\/\.codex\/worktrees\/[^/]+\/([^/]+)/);
  if (m) return m[1];
  return basename(String(cwd)) || null;
};
const decayed = (score, at, now) => score * Math.exp(-Math.max(0, now - at) / RES.halfLifeMs * Math.LN2);
const sha = (s) => createHash("sha1").update(s).digest("hex").slice(0, 12);

export function createWorld({ blackbox, cortex, embed, stars, persistPath, judgmentSource = "blackbox", log = () => {}, now = () => Date.now() }) {
  const bodies = new Map(), beats = new Map(), folds = new Map(), resonances = new Map(), braids = new Map();
  const judgments = new Map(); // beatId -> judgment (persisted)
  const eventJudgments = new Map();
  let upstreamHealth = null, healthCheckedAt = 0, healthPending = false;
  const originalEventId = (id) => String(id).replace(/#a\d+$/, "");
  function rememberUpstream(value) {
    const a = value?.answers || value;
    const ids = value?.eventIds || (value?.eventId ? [value.eventId] : []);
    if (!a?.phase || value.judge !== "jev") return;
    const judgment = { phase: a.phase, salience: a.salience, novelty: a.novelty, human: a.human,
      kin: a.kin || {}, judge: value.judge, model: value.model, version: value.version,
      source: "blackbox", judgedAt: value.judgedAt, ms: value.latencyMs ?? null };
    for (const id of ids) eventJudgments.set(id, judgment);
  }
  async function refreshJudgeHealth() {
    if (judgmentSource !== "blackbox" || !blackbox.judgeHealth || healthPending) return;
    healthPending = true;
    try { upstreamHealth = await blackbox.judgeHealth(); }
    catch (e) { upstreamHealth = { enabled: false, error: String(e.message || e) }; }
    finally { healthCheckedAt = now(); healthPending = false; }
  }
  const hub = new Map();       // starId -> running mean similarity
  const seen = new Set();      // event ids processed
  const listeners = new Set();
  let backfilling = false; const buffered = [];
  let dirty = false, persistTimer = null;
  let embedErr = null;

  const emit = (msg) => { for (const l of listeners) { try { l(msg); } catch (e) { log("page", e); } } };
  const touch = () => { dirty = true; if (!persistTimer) persistTimer = setTimeout(persist, 1500); };

  // ---------- bodies ----------
  async function ensureBody(sessionId, hint = {}) {
    let b = bodies.get(sessionId);
    if (b) { if (hint.title && !b.title) b.title = hint.title; return b; }
    b = { id: sessionId, source: hint.source || null, clientSessionId: null, cwd: hint.cwd || null, project: projectOf(hint.cwd), title: hint.title || null,
      parent: null, linkType: null, voice: false, alive: true, startedAt: hint.observedAt || new Date(now()).toISOString(), lastAt: hint.observedAt || null, endedAt: null,
      braid: null, beatIds: [], head: null, agentType: null, mergedInto: null };
    bodies.set(sessionId, b);
    try {
      const s = await blackbox.session(sessionId);
      b.source = s.source || b.source; b.clientSessionId = s.clientSessionId || null; b.cwd = s.cwd || b.cwd; b.project = projectOf(b.cwd);
      b.title = s.title || b.title; b.startedAt = s.startedAt || b.startedAt; b.lastAt = s.lastSeenAt || b.lastAt;
      if (judgmentSource === "blackbox" && blackbox.judgments) {
        try {
          for (const row of await blackbox.judgments(sessionId)) rememberUpstream(row);
          // Concurrent ingestion may already have materialized a beat while this
          // session was hydrating. Apply the newly loaded results to those beats.
          for (const beat of beats.values()) if (beat.sessionId === effectiveId(b)) {
            await judgeBeat(bodies.get(beat.sessionId), beat, { judge: false });
            emit({ kind: "beat", beat: wireBeat(beat) });
          }
        }
        catch (e) { log("judgments", sessionId, String(e.message || e)); }
      }
      // codex-voice:<call>:<task> handoff sessions belong to their task body
      const task = voiceTaskOf(b.clientSessionId);
      if (task) { const t = [...bodies.values()].find((x) => x.source === "codex" && x.clientSessionId === task); if (t) { b.mergedInto = t.id; t.voice = true; } }
      const l = await blackbox.links(sessionId).catch(() => null);
      const p = l?.parents?.[0];
      if (p?.parentSessionId) {
        b.parent = p.parentSessionId; b.linkType = p.linkType || "spawned";
        if (!bodies.has(b.parent)) await ensureBody(b.parent, { source: p.session?.source, title: p.session?.title });
      } else if (s.spawnedBy && b.source) {
        const parent = [...bodies.values()].find((x) => x.source === b.source && x.clientSessionId === s.spawnedBy);
        if (parent) { b.parent = parent.id; b.linkType = "spawned"; }
      }
      if (b.clientSessionId && b.clientSessionId.includes(":") && !b.parent && b.source === "claude") {
        const parentKey = b.clientSessionId.split(":")[0];
        const parent = [...bodies.values()].find((x) => x.source === "claude" && x.clientSessionId === parentKey);
        if (parent) { b.parent = parent.id; b.linkType = "spawned"; }
      }
    } catch (e) { log("session", sessionId, String(e.message || e)); }
    emit({ kind: "body", body: wireBody(b) });
    return b;
  }
  const isAncestor = (a, b) => { let cur = bodies.get(b); let n = 0; while (cur?.parent && n++ < 20) { if (cur.parent === a) return true; cur = bodies.get(cur.parent); } return false; };
  const siblings = (a, b) => { const pa = bodies.get(a)?.parent, pb = bodies.get(b)?.parent; return !!pa && pa === pb; };
  const related = (a, b) => a === b || isAncestor(a, b) || isAncestor(b, a) || siblings(a, b) || (bodies.get(a)?.braid && bodies.get(a).braid === bodies.get(b)?.braid);
  const effectiveId = (b) => (b.mergedInto && bodies.get(b.mergedInto)) ? b.mergedInto : b.id;

  // ---------- ingest ----------
  async function ingestFull(e) {
    if (!e || seen.has(e.id)) return;
    seen.add(e.id);
    if (e.source === "constellate") return; // orbit's own captures are not bodies (no feedback loops)
    const t = normType(e.eventType);
    const b0 = await ensureBody(e.sessionId, { source: e.source, cwd: e.cwd, title: e.sessionTitle, observedAt: e.observedAt });
    const b = bodies.get(effectiveId(b0));
    b.lastAt = e.observedAt || b.lastAt;
    if (t === "sessionend") { b.alive = false; b.endedAt = e.observedAt; }
    if (t === "subagentstop") {
      // Black Box keys subagent lifecycle under the child (<parent>:<agentId>); older hooks put it in the parent.
      const kid = b.parent ? b : childByAgent(b, e.metadata);
      if (kid) { kid.alive = false; kid.endedAt = e.observedAt; emit({ kind: "body", body: wireBody(kid) }); }
    }
    const text = e.text || "";
    const items = [];
    const voice = t === "userpromptsubmit" ? unwrapVoice(text) : null;
    if (voice) {
      b.voice = true;
      if (voice.human) items.push({ id: e.id, sessionId: b.id, type: "UserPromptSubmit", role: "user", t: e.observedAt, text: voice.human, human: 1, voice: true });
      voice.assistant.forEach((a, i) => items.push({ id: `${e.id}#a${i}`, sessionId: b.id, type: "VoiceAssistant", role: "assistant", t: e.observedAt, text: a, human: 0, voice: true }));
      if (!items.length) return;
    } else {
      items.push({ id: e.id, sessionId: b.id, type: e.eventType, tool: e.toolName || null, role: e.role || null, t: e.observedAt, text,
        input: e.toolInputJson || null, agentType: e.metadata?.agentType || e.metadata?.agent_type || null,
        human: t === "userpromptsubmit" ? (RELAY.test(text) ? 0 : 1) : (t === "manualcapture" || t === "quicknote" ? 1 : null) });
    }
    let st = folds.get(b.id); if (!st) { st = { open: null }; folds.set(b.id, st); }
    for (const it of items) {
      const { closed, standalone } = fold(st, it);
      if (closed) await processBeat(b, closed);
      if (standalone) await processBeat(b, standalone);
    }
    emit({ kind: "body", body: wireBody(b) });
  }
  function childByAgent(parent, meta) {
    const agentId = meta?.agentId || meta?.agent_id || meta?.rawHook?.agent_id;
    if (!agentId) return null;
    return [...bodies.values()].find((x) => x.parent === parent.id && x.clientSessionId?.endsWith(`:${agentId}`)) || null;
  }

  async function onStream(msg) {
    if (backfilling) { buffered.push(msg); return; }
    if (msg.kind === "event.appended") {
      const s = msg.data; if (!s?.id || seen.has(s.id)) return;
      try { const full = await blackbox.event(s.id); full.sessionTitle = full.sessionTitle || s.title; await ingestFull(full); }
      catch (e) { log("hydrate", s.id, String(e.message || e)); }
    } else if (msg.kind === "judgment.appended" && judgmentSource === "blackbox") {
      rememberUpstream(msg.data);
      const ids = new Set(msg.data?.eventIds || (msg.data?.eventId ? [msg.data.eventId] : []));
      for (const beat of beats.values()) {
        if (!beat.events.some(e => ids.has(originalEventId(e.id)))) continue;
        await judgeBeat(bodies.get(beat.sessionId), beat, { judge: false });
        emit({ kind: "beat", beat: wireBeat(beat) });
      }
    } else if (msg.kind === "session.updated") {
      const s = msg.data; const b = bodies.get(s.sessionId);
      if (b) { b.title = s.title || b.title; b.lastAt = s.lastSeenAt || b.lastAt; }
    } else if (msg.kind === "status") emit({ kind: "status", status: status() });
  }

  // ---------- beats ----------
  async function processBeat(body, beat, { judge = !backfilling } = {}) {
    beat.kinds = [...(beat.kinds || [])];
    beat.title = beatTitle(beat);
    // 1: a prompt/utterance/note in Nathan's voice · 0: tool output or a relayed agent message · null: a prompt we should ask about
    beat.human = beat.events.some((e) => e.human === 1) ? 1 : (beat.events.some((e) => e.human === null && /prompt|capture|note/i.test(e.type)) ? null : 0);
    beat.voice = beat.events.some((e) => e.voice) || false;
    try { beat.vec = await embed(beat.text); embedErr = null; } catch (e) { beat.vec = null; embedErr = String(e.message || e); }
    beat.place = beat.vec ? anchorsFor(beat.vec, stars(), undefined, hub) : null;
    if (beat.vec) updateHub(hub, beat.vec, stars());
    beats.set(beat.id, beat);
    body.beatIds.push(beat.id); body.head = beat.id;
    if (body.beatIds.length > BEATS_PER_BODY) { const drop = body.beatIds.shift(); beats.delete(drop); }
    await judgeBeat(body, beat, { judge });
    emit({ kind: "beat", beat: wireBeat(beat) });
  }
  const othersFor = (body) => [...bodies.values()]
    .filter((o) => o.id !== body.id && o.alive && o.head && !o.mergedInto && !related(o.id, body.id))
    .sort((a, b) => (b.lastAt || "").localeCompare(a.lastAt || "")).slice(0, RES.maxOthers)
    .map((o) => ({ id: o.id, source: o.source, cwd: o.cwd, title: o.title, latest: o.beatIds.slice(-3).map((id) => beats.get(id)?.title || "").filter(Boolean).join(" · ") }));

  // Judge a beat (cached, else Jev if allowed, else cosine) and update resonance.
  async function judgeBeat(body, beat, { judge = true } = {}) {
    const others = othersFor(body);
    const idx = body.beatIds.indexOf(beat.id);
    const trail = body.beatIds.slice(Math.max(0, idx - 5), Math.max(0, idx)).map((id) => beats.get(id)?.title || "").filter(Boolean);
    // Orbit may fold/split differently (notably voice). Use the newest available
    // upstream result among this visual beat's recorded event IDs.
    const native = beat.events.map(e => eventJudgments.get(originalEventId(e.id))).filter(Boolean).at(-1);
    let j = (judgmentSource === "blackbox" ? native : null) || judgments.get(beat.id) || null;
    // code owns the known rule: only beats carrying a prompt-like event can hold Nathan's words
    const askHuman = beat.human === null;
    if (!j && judge && cortex && judgmentSource === "shim") j = await cortex.judge(beat.id, { text: beat.text, source: body.source, cwd: body.cwd, sessionTitle: body.title, askHuman }, trail, others);
    if (j) { judgments.set(beat.id, j); touch(); }
    if (!j) {
      const kin = {};
      if (beat.vec) for (const o of others) { const hv = beats.get(bodies.get(o.id).head)?.vec; if (hv) kin[o.id] = cosine(beat.vec, hv); }
      j = { phase: null, salience: 1, novelty: null, human: null, kin, judge: beat.vec ? "cosine" : "none", version: null };
    }
    j = { ...j };
    if (beat.human === 1) j.human = 1; else if (beat.human === 0) j.human = 0;
    beat.judgment = j;
    const t = Number(beat.t1) || now();
    // Each beat contributes once. Replacing a provisional cosine judgment must
    // also replace (or retract) its resonance evidence, including on late arrival.
    const changed = new Set();
    for (const [key, r] of resonances) {
      if (r.hits.some(h => h.beatId === beat.id)) {
        r.hits = r.hits.filter(h => h.beatId !== beat.id); changed.add(key);
      }
    }
    for (const [oid, p] of Object.entries(j.kin || {})) {
      if (!bodies.has(oid) || related(body.id, oid)) continue;
      const hit = j.judge === "jev" ? p >= RES.hit : p >= RES.cosineHit;
      if (!hit) continue;
      const [a, c] = [body.id, oid].sort(); const key = `${a}|${c}`;
      const gain = (j.judge === "jev" ? p : (p - RES.cosineHit) / (1 - RES.cosineHit)) * (0.5 + (j.salience ?? 1) / 4);
      const r = resonances.get(key) || { a, b: c, hits: [] };
      r.hits.push({ beatId: beat.id, p, t, gain, judge: j.judge });
      r.hits.sort((a, b) => a.t - b.t); r.hits = r.hits.slice(-12);
      resonances.set(key, r); changed.add(key);
    }
    for (const key of changed) {
      const r = resonances.get(key);
      r.at = Math.max(t, ...r.hits.map(h => h.t));
      r.score = Math.min(3, r.hits.reduce((sum, h) => sum + decayed(h.gain, h.t, r.at), 0));
      r.judge = r.hits.at(-1)?.judge || j.judge;
      r.since = r.hits[0]?.t || t;
      r.braided = !!(bodies.get(r.a)?.braid && bodies.get(r.a).braid === bodies.get(r.b)?.braid);
      emit({ kind: "resonance", resonance: wireRes(r) });
      if (!r.hits.length) resonances.delete(key);
    }
    return j;
  }
  // After a backfill: judge the freshest beats of each live body so the picture is coloured where it matters.
  async function judgeHeads(perBody = 3) {
    for (const b of [...bodies.values()].filter((x) => x.alive && !x.mergedInto)) {
      for (const id of b.beatIds.slice(-perBody)) { const beat = beats.get(id); if (beat && beat.judgment?.judge !== "jev") { await judgeBeat(b, beat); emit({ kind: "beat", beat: wireBeat(beat) }); } }
    }
  }

  // ---------- braids ----------
  async function braid({ members, name, evidence = [] }) {
    const ids = [...new Set(members)].filter((id) => bodies.has(id));
    if (ids.length < 2) throw new Error("a braid needs two or more bodies");
    const id = "braid-" + sha(ids.sort().join("|") + now());
    const first = bodies.get(ids[0]);
    const title = (name && name.trim()) || defaultName(ids);
    const br = { id, name: title, members: ids, createdAt: new Date(now()).toISOString(), meldId: null, evidence, closed: false, sync: "pending" };
    braids.set(id, br);
    for (const m of ids) bodies.get(m).braid = id;
    for (const r of resonances.values()) if (ids.includes(r.a) && ids.includes(r.b)) r.braided = true;
    touch();
    emit({ kind: "braid", braid: br });
    for (const m of ids) emit({ kind: "body", body: wireBody(bodies.get(m)) });
    // Persist to Black Box. A meld is strictly per project today, so same-project braids become
    // melds; cross-project braids are captured as a `Braid` event on constellate's own session
    // (recallable, searchable) until Black Box accepts project-less melds (see the spec's proposal).
    const sameProject = ids.every((m) => bodies.get(m).cwd === first.cwd);
    const river_ = river(ids);
    const meta = { kind: "braid", braidId: id, name: title, members: ids, evidence, projects: ids.map((m) => bodies.get(m).project), clientSessions: ids.map((m) => ({ source: bodies.get(m).source, clientSessionId: bodies.get(m).clientSessionId })) };
    try {
      if (sameProject && first.cwd) {
        const projectKey = Buffer.from(first.cwd).toString("base64url");
        const res = await blackbox.meld({ projectKey, title, body: river_, provider: "constellate", model: "orbit", promptVersion: "orbit-braid-v1", executionMode: "manual", savedFromPreview: false, sessionIds: ids, metadata: meta });
        br.meldId = res?.id || res?.meldId || null; br.sync = br.meldId ? "meld" : "captured";
      } else throw new Error("cross-project");
    } catch (e) {
      try {
        const res = await blackbox.capture({ source: "constellate", clientSessionId: "orbit-braids", eventType: "Braid", role: "system", cwd: first.cwd, text: `Braid: ${title}\n${ids.map((m) => `- ${bodies.get(m).project || "?"} · ${bodies.get(m).title || m}`).join("\n")}\n\n${river_}`, metadata: meta });
        br.captureId = res?.eventId || res?.id || null; br.sync = "captured"; br.syncError = e.message === "cross-project" ? null : String(e.message || e).slice(0, 200);
      } catch (e2) { br.sync = "unsynced"; br.syncError = String(e2.message || e2).slice(0, 200); log("braid persist", br.syncError); }
    }
    touch(); emit({ kind: "braid", braid: br });
    return br;
  }
  function unbraid(id) {
    const br = braids.get(id); if (!br) throw new Error("no such braid");
    br.closed = true; for (const m of br.members) { const b = bodies.get(m); if (b && b.braid === id) b.braid = null; }
    for (const r of resonances.values()) if (br.members.includes(r.a) && br.members.includes(r.b)) r.braided = false;
    touch(); emit({ kind: "braid", braid: br }); return br;
  }
  function defaultName(ids) {
    let best = null;
    for (const m of ids) for (const bid of bodies.get(m).beatIds) { const b = beats.get(bid); if (b && (!best || (b.judgment?.salience ?? 0) > (best.judgment?.salience ?? 0))) best = b; }
    return best ? best.title.replace(/^Nathan:\s*/, "").slice(0, 60) : "untitled stream";
  }
  function river(ids) {
    const all = ids.flatMap((m) => bodies.get(m).beatIds.map((bid) => beats.get(bid)).filter(Boolean)).sort((a, b) => a.t0 - b.t0);
    return all.map((b) => `- ${new Date(b.t0).toISOString().slice(11, 16)} · ${bodies.get(b.sessionId)?.project || "?"} · ${b.judgment?.phase || "·"} — ${b.title}`).join("\n");
  }

  // ---------- wire shapes ----------
  const wireBody = (b) => ({ id: b.id, source: b.source, clientSessionId: b.clientSessionId, cwd: b.cwd, project: b.project, title: b.title, parent: b.parent, linkType: b.linkType,
    voice: b.voice, alive: b.alive, startedAt: b.startedAt, lastAt: b.lastAt, endedAt: b.endedAt, braid: b.braid, head: b.head, beatIds: b.beatIds, mergedInto: b.mergedInto });
  const wireBeat = (b) => ({ id: b.id, sessionId: b.sessionId, t0: b.t0, t1: b.t1, n: b.events.length, title: b.title, text: b.text, kinds: b.kinds, human: b.human, voice: b.voice,
    firstEventId: b.events[0]?.id, place: b.place, judgment: b.judgment && { phase: b.judgment.phase, salience: b.judgment.salience, novelty: b.judgment.novelty, human: b.judgment.human, kin: b.judgment.kin, judge: b.judgment.judge, source: b.judgment.source || null, model: b.judgment.model || null, ms: b.judgment.ms ?? null } });
  const wireRes = (r, t = now()) => ({ id: `${r.a}|${r.b}`, a: r.a, b: r.b, score: decayed(r.score, r.at, t), judge: r.judge, since: r.since, braided: r.braided, hits: r.hits });

  function snapshot() {
    const t = now();
    return { at: new Date(t).toISOString(),
      bodies: [...bodies.values()].map(wireBody),
      beats: [...beats.values()].map(wireBeat),
      resonances: [...resonances.values()].map((r) => wireRes(r, t)).filter((r) => r.score >= RES.bridge * 0.5),
      braids: [...braids.values()], status: status() };
  }
  function status() {
    return { blackbox: blackbox.status(), cortex: judgmentSource === "blackbox"
      ? { ...(upstreamHealth || { enabled: false }), source: "blackbox", lastMs: upstreamHealth?.lastLatencyMs ?? null, localCalls: 0 }
      : { ...(cortex ? cortex.stats() : { enabled: false }), source: "shim" }, embed: { ok: !embedErr, error: embedErr },
      bodies: bodies.size, alive: [...bodies.values()].filter((b) => b.alive).length, beats: beats.size, resonances: resonances.size, braids: braids.size, backfilling };
  }

  // ---------- persistence ----------
  async function persist() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    if (!dirty || !persistPath) return; dirty = false;
    try {
      if (!existsSync(dirname(persistPath))) await mkdir(dirname(persistPath), { recursive: true });
      const j = {}; for (const [k, v] of judgments) j[k] = v;
      await writeFile(persistPath, JSON.stringify({ version: 1, judgments: j, braids: [...braids.values()] }));
    } catch (e) { log("persist", String(e.message || e)); }
  }
  async function restore() {
    if (!persistPath || !existsSync(persistPath)) return;
    try { const d = JSON.parse(await readFile(persistPath, "utf8"));
      for (const [k, v] of Object.entries(d.judgments || {})) if (judgmentSource !== "blackbox" || v.source === "blackbox") judgments.set(k, v);
      for (const b of d.braids || []) braids.set(b.id, b);
    } catch (e) { log("restore", String(e.message || e)); }
  }

  // ---------- lifecycle ----------
  async function backfill(sinceIso, untilIso) {
    backfilling = true; emit({ kind: "status", status: status() });
    try {
      const items = await blackbox.eventsBetween(sinceIso, untilIso);
      for (const e of items) await ingestFull(e);
      for (const st of folds.values()) { const f = flush(st, now() + 1e9); if (f) await processBeat(bodies.get(f.sessionId), f, { judge: false }); }
      // braid membership restored from disk applies to bodies that exist now
      for (const br of braids.values()) if (!br.closed) for (const m of br.members) if (bodies.has(m)) bodies.get(m).braid = br.id;
      await judgeHeads(3);
      return items.length;
    } finally {
      backfilling = false;
      const q = buffered.splice(0); for (const m of q) await onStream(m);
      emit({ kind: "status", status: status() });
    }
  }
  let ticker = null;
  async function start({ windowMs = 2 * 3600 * 1000 } = {}) {
    await restore();
    await refreshJudgeHealth();
    blackbox.on(onStream); blackbox.start();
    const t = now();
    try { const n = await backfill(new Date(t - windowMs).toISOString(), new Date(t).toISOString()); log("backfill", n, "events"); } catch (e) { log("backfill", String(e.message || e)); }
    ticker = setInterval(async () => {
      if (now() - healthCheckedAt >= 10000) void refreshJudgeHealth();
      for (const [sid, st] of folds) { const f = flush(st, now()); if (f) { const b = bodies.get(sid); if (b) await processBeat(b, f); } }
    }, 1000);
  }
  async function stop() { clearInterval(ticker); blackbox.stop(); await persist(); }

  return { start, stop, backfill, snapshot, status, braid, unbraid, on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, ingestFull, _bodies: bodies, _beats: beats, _res: resonances };
}
