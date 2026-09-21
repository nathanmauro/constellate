// Beats, not ticks. Events in one session fold into the open beat while they
// arrive close together and the beat stays small; certain event kinds always
// close it. A beat is what gets embedded and judged, so a comet moves once per
// beat instead of jittering once per tool call.
import { createHash } from "node:crypto";

export const FOLD = { gapMs: 4000, maxEvents: 12, maxChars: 1500 };
const CLOSERS = new Set(["userpromptsubmit", "decision", "handoff", "observation", "projection",
  "subagentstart", "subagentstop", "sessionstart", "sessionend", "stop", "manualcapture", "quicknote", "voiceassistant"]);

export const normType = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const beatId = (sessionId, firstEventId) =>
  createHash("sha1").update(`${sessionId}|${firstEventId}`).digest("hex").slice(0, 16);

// One readable line per event. Tool output is noisy; keep the command/intent,
// the first line of output, and any prose.
export function lineFor(e) {
  const t = normType(e.type);
  const text = (e.text || "").trim();
  if (t === "userpromptsubmit") return `Nathan: ${clip(text, 400)}`;
  if (t === "voiceassistant") return `Agent (voice): ${clip(text, 400)}`;
  if (e.tool) {
    let input = e.input;
    if (typeof input === "string") { try { input = JSON.parse(input); } catch { /* keep string */ } }
    const arg = input && typeof input === "object"
      ? (input.command || input.file_path || input.pattern || input.prompt || input.description || input.query || JSON.stringify(input))
      : String(input || "");
    const out = firstLine(text);
    return `${e.tool}(${clip(String(arg), 160)})${out ? ` → ${clip(out, 120)}` : ""}`;
  }
  if (t === "subagentstart") return `spawned ${e.agentType || "agent"}`;
  if (t === "subagentstop") return `agent returned`;
  return `${e.type}${text ? `: ${clip(text, 300)}` : ""}`;
}
function firstLine(s) {
  if (!s) return "";
  let v = s;
  if (v.startsWith("{")) { try { const j = JSON.parse(v); v = j.stdout || j.output || j.result || j.content || ""; } catch { /* raw */ } }
  if (typeof v !== "string") v = JSON.stringify(v);
  return v.split("\n").map((x) => x.trim()).find(Boolean) || "";
}
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// Fold state per session: { open: Beat|null }. Returns { closed: Beat|null, open: Beat }.
export function fold(state, ev) {
  const t = normType(ev.type);
  const ts = Date.parse(ev.t) || Date.now();
  let closed = null;
  let open = state.open;
  const line = lineFor(ev);
  const closer = CLOSERS.has(t);
  if (open) {
    const tooOld = ts - open.t1 > FOLD.gapMs;
    const tooBig = open.events.length >= FOLD.maxEvents || open.text.length + line.length > FOLD.maxChars;
    if (tooOld || tooBig || closer) { closed = open; open = null; }
  }
  if (!open) {
    open = { id: beatId(ev.sessionId, ev.id), sessionId: ev.sessionId, t0: ts, t1: ts, events: [], text: "", kinds: new Set() };
  }
  open.events.push({ id: ev.id, type: ev.type, tool: ev.tool || null, role: ev.role || null, text: clip(ev.text || "", 600),
    human: ev.human ?? null, voice: !!ev.voice, agentType: ev.agentType || null });
  open.text = open.text ? `${open.text}\n${line}` : line;
  open.t1 = Math.max(open.t1, ts);
  open.kinds.add(t);
  // a closer both closes the previous beat and stands alone as its own beat
  if (closer) { state.open = null; return { closed, open: null, standalone: open }; }
  state.open = open;
  return { closed, open, standalone: null };
}

// Close whatever is open once it has gone quiet.
export function flush(state, now = Date.now()) {
  const open = state.open;
  if (open && now - open.t1 > FOLD.gapMs) { state.open = null; return open; }
  return null;
}

export const beatText = (b) => b.text;
export const beatTitle = (b) => {
  const l = b.text.split("\n")[0] || "";
  return l.length > 72 ? l.slice(0, 70) + "…" : l;
};
