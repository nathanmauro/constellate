// Placement is anchored, not projected. A beat hangs from its nearest idea
// stars, weighted by softmax over cosine similarity; the page resolves the
// pixel position from the live star layout. Below a similarity floor the beat
// sits on the horizon ring at an angle from a fixed random projection.
// nomic-embed-text sits high: unrelated text scores ≈0.50–0.55, kin ≈0.60+. The floor is
// calibrated on Nathan's live beats (median best-cosine 0.58). `hub` is a per-star running mean
// of similarity; subtracting half of it stops generic stars from attracting everything.
export const ANCHOR = { k: 4, temperature: 0.05, floor: 0.56, hubWeight: 0.5 };

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-9);
}

// Deterministic pseudo-random 2-vector for the horizon projection (xorshift).
function seeded(n) {
  let x = 0x9e3779b9 ^ n;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) / 4294967296) * 2 - 1; };
}
let proj = null;
export function horizonAngle(vec) {
  if (!proj || proj[0].length !== vec.length) {
    const r = seeded(vec.length);
    proj = [Array.from(vec, () => r()), Array.from(vec, () => r())];
  }
  let x = 0, y = 0;
  for (let i = 0; i < vec.length; i++) { x += vec[i] * proj[0][i]; y += vec[i] * proj[1][i]; }
  return Math.atan2(y, x);
}

// stars: [{ id, vec }]. Returns { anchors: [{star, w, sim}] } or { horizon: rad, best }.
export function anchorsFor(vec, stars, opt = ANCHOR, hub = null) {
  if (!vec || !stars.length) return { horizon: vec ? horizonAngle(vec) : 0, best: 0 };
  const all = stars.map((s) => { const sim = cosine(vec, s.vec); const h = hub?.get(s.id) ?? 0.5; return { star: s.id, sim, score: sim - opt.hubWeight * (h - 0.5) }; });
  const best = Math.max(...all.map((s) => s.sim));
  if (best < opt.floor) return { horizon: horizonAngle(vec), best };
  const sims = all.sort((a, b) => b.score - a.score).slice(0, opt.k);
  const m = sims[0].score;
  const ws = sims.map((s) => Math.exp((s.score - m) / opt.temperature));
  const z = ws.reduce((a, b) => a + b, 0);
  return { anchors: sims.map((s, i) => ({ star: s.star, w: ws[i] / z, sim: s.sim })), best };
}
// Running mean of similarity per star, so hubs (stars similar to everything) lose pull.
export function updateHub(hub, vec, stars, alpha = 0.05) {
  for (const s of stars) { const sim = cosine(vec, s.vec); hub.set(s.id, hub.has(s.id) ? hub.get(s.id) * (1 - alpha) + sim * alpha : sim); }
  return hub;
}
