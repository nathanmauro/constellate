// The shim cortex: asks Jev the versioned question set about a beat. This is
// the same question file Black Box's proposed cortex stage would use; when
// Black Box emits judgments itself, this goes idle. Answers are validated
// whole and rejected whole, like the agency-scope adapter. No key → null
// judgments, and resonance falls back to cosine (labelled) in world.mjs.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ENDPOINT = process.env.TYPESAFE_ENDPOINT || "https://api.typesafe.ai/v1/systemone";

let SPEC = null;
export async function loadQuestions() {
  if (!SPEC) SPEC = JSON.parse(await readFile(join(HERE, "questions.json"), "utf8"));
  return SPEC;
}

// beat: { text, source, cwd, sessionTitle }, trail: string[], others: [{ id, source, cwd, title, latest }]
export function buildRequest(spec, beat, trail, others) {
  const questions = { ...spec.questions };
  if (!beat.askHuman) delete questions.human;
  const oth = others.slice(0, spec.maxOthers).map((o, k) => ({ k, source: o.source, repo: short(o.cwd), title: clip(o.title, 120), latest: clip(o.latest, 400) }));
  for (const o of oth) {
    questions[`kin_${o.k}`] = { ...spec.kin, instructions: spec.kin.instructions.replace("[K]", `[${o.k}]`) };
  }
  return {
    model: spec.model,
    state: {
      beat: { events: beat.text.split("\n").map((line) => ({ line })) },
      session: { source: beat.source, repo: short(beat.cwd), title: clip(beat.sessionTitle, 120) },
      trail: trail.slice(-5).map((t) => clip(t, 200)),
      others: oth,
    },
    questions,
  };
}
const short = (p) => (p ? String(p).replace(/^\/Users\/[^/]+\//, "~/") : null);
const clip = (s, n) => { s = s == null ? "" : String(s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

const num01 = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

// Returns a judgment or throws on malformed answers.
export function interpret(spec, data, others) {
  const a = data?.answers || {};
  const ph = a.phase;
  const phases = Object.keys(spec.questions.phase.criteria);
  if (!ph || ph.type !== "choice" || !phases.includes(ph.choice) || !num01(ph.confidence)) throw new Error("bad phase");
  const sc = (k, n) => { const s = a[k]; if (!s || s.type !== "score" || typeof s.score !== "number" || s.score < 0 || s.score > n - 1) throw new Error(`bad ${k}`); return s.score; };
  const salience = sc("salience", spec.questions.salience.criteria.length);
  const novelty = sc("novelty", spec.questions.novelty.criteria.length);
  const hu = a.human; if (hu && (hu.type !== "noul" || !num01(hu.noul))) throw new Error("bad human");
  const kin = {};
  others.slice(0, spec.maxOthers).forEach((o, k) => {
    const r = a[`kin_${k}`]; if (!r || r.type !== "noul" || !num01(r.noul)) throw new Error(`bad kin_${k}`);
    kin[o.id] = r.noul;
  });
  return {
    phase: ph.choice, phaseConfidence: ph.confidence, phaseP: ph.probabilities || null,
    salience, novelty, human: hu ? hu.noul : null, kin,
    model: data.model || spec.model, version: spec.version, usage: data.usage || null, judge: "jev",
  };
}

export function createCortex({ apiKey = process.env.TYPESAFE_API_KEY, fetchImpl = fetch, cache = new Map(), timeoutMs = 12000, log = () => {} } = {}) {
  let inflight = 0, calls = 0, failures = 0, lastError = null, lastMs = null;
  return {
    get enabled() { return !!apiKey; },
    stats: () => ({ enabled: !!apiKey, inflight, calls, failures, lastError, lastMs, cached: cache.size }),
    // key: cache key (beat id + others signature). Returns judgment|null (null = unavailable, not an error state for callers).
    async judge(key, beat, trail, others) {
      if (cache.has(key)) return cache.get(key);
      if (!apiKey) return null;
      const spec = await loadQuestions();
      const body = buildRequest(spec, beat, trail, others);
      const t0 = performance.now();
      inflight++; calls++;
      try {
        const res = await fetchImpl(ENDPOINT, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
        if (!res.ok) throw new Error(`jev http ${res.status}`);
        const j = interpret(spec, await res.json(), others);
        j.ms = Math.round(performance.now() - t0); lastMs = j.ms;
        cache.set(key, j);
        return j;
      } catch (e) {
        failures++; lastError = String(e.message || e); log("cortex", lastError);
        return null;
      } finally { inflight--; }
    },
  };
}
