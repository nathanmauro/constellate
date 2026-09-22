import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld, projectOf } from "../../orbit/world.mjs";

function fakeBlackBox(sessions, links = {}) {
  const melds = [];
  return {
    melds,
    status: () => ({ connected: true }),
    on: () => () => {}, start() {}, stop() {},
    session: async (id) => { const s = sessions[id]; if (!s) throw new Error("404"); return s; },
    links: async (id) => links[id] || { parents: [], children: [] },
    event: async () => { throw new Error("not used"); },
    eventsBetween: async () => [],
    meld: async (body) => { melds.push(body); return { id: "meld-1" }; },
    captures: [], capture: async function (body) { this.captures.push(body); return { id: "cap-1" }; },
  };
}
const vec = (a, b, c) => [a, b, c];
const embedByText = (t) => (/orbit|black box|sse/i.test(t) ? vec(1, 0.1, 0) : /resume|career/i.test(t) ? vec(0, 1, 0.1) : vec(0.3, 0.3, 0.9));
const stars = () => [{ id: "idea-orbit", vec: vec(1, 0, 0) }, { id: "idea-career", vec: vec(0, 1, 0) }, { id: "idea-x", vec: vec(0, 0, 1) }];

test("world: lineage, voice, resonance, braid → meld", async () => {
  const sessions = {
    A: { id: "A", source: "claude", clientSessionId: "csA", cwd: "/Users/nathan/Developer/proj/constellate", title: "orbit build", startedAt: "2026-09-21T18:00:00Z" },
    "A:kid": { id: "A:kid", source: "claude", clientSessionId: "csA:agent1", cwd: "/Users/nathan/Developer/proj/constellate", title: "Explore", spawnedBy: "csA" },
    B: { id: "B", source: "codex", clientSessionId: "csB", cwd: "/Users/nathan/.codex/worktrees/5a08/sba-agentic", title: "black box stream" },
    V: { id: "V", source: "codex", clientSessionId: "task9", cwd: "/Users/nathan/Documents/Codex/2026-09-21/realtime-voice-chat", title: "voice" },
    VH: { id: "VH", source: "codex", clientSessionId: "codex-voice:call1:task9", cwd: "/Users/nathan/Documents/Codex/2026-09-21/realtime-voice-chat", title: "Codex voice handoff" },
  };
  const bb = fakeBlackBox(sessions, { "A:kid": { parents: [{ parentSessionId: "A", linkType: "spawned", session: { source: "claude", title: "orbit build" } }] } });
  const judged = [];
  const cortex = { stats: () => ({ enabled: true }), enabled: true,
    judge: async (key, beat, trail, others) => { judged.push({ key, others: others.map((o) => o.id) });
      const kin = {}; for (const o of others) kin[o.id] = /black box|orbit|sse/i.test(beat.text) && /black box|orbit|sse/i.test(o.latest) ? 0.9 : 0.1;
      return { phase: /Nathan:/.test(beat.text) ? "conversing" : "building", salience: 1.5, novelty: 0.2, human: /Nathan:/.test(beat.text) ? 0.95 : 0.02, kin, judge: "jev", version: "orbit-jev-v1" }; } };
  const out = [];
  let clock = Date.parse("2026-09-21T18:00:00Z");
  const w = createWorld({ blackbox: bb, cortex, judgmentSource: "shim", embed: async (t) => embedByText(t), stars, persistPath: null, now: () => clock });
  w.on((m) => out.push(m));
  const ev = (id, sessionId, type, text, extra = {}) => ({ id, sessionId, source: sessions[sessionId].source, eventType: type, text, cwd: sessions[sessionId].cwd, observedAt: new Date(clock).toISOString(), ...extra });

  await w.ingestFull(ev("1", "A", "UserPromptSubmit", "build the orbit view on black box sse"));
  clock += 1000; await w.ingestFull(ev("2", "A", "PostToolUse", '{"stdout":"ok"}', { toolName: "Bash", toolInputJson: '{"command":"curl /api/stream"}' }));
  clock += 1000; await w.ingestFull(ev("3", "A", "SubagentStart", null, { metadata: { agentId: "agent1", agentType: "Explore" } }));
  clock += 500;  await w.ingestFull(ev("4", "A:kid", "PostToolUse", '{"stdout":"found"}', { toolName: "Grep", toolInputJson: '{"pattern":"stream"}' }));
  clock += 500;  await w.ingestFull(ev("5", "B", "PostToolUse", '{"stdout":"ok"}', { toolName: "Bash", toolInputJson: '{"command":"grep -r \\"black box sse stream\\" ."}' }));
  clock += 6000; await w.ingestFull(ev("6", "B", "UserPromptSubmit", "wire the black box sse into the orbit page"));
  clock += 1000; await w.ingestFull(ev("7", "V", "UserPromptSubmit", "<realtime_delegation><input>what about the resume for that career role</input><transcript_delta>assistant: sure user: ok</transcript_delta>"));
  clock += 1000; await w.ingestFull(ev("8", "VH", "Handoff", "Codex voice handoff — Ended"));
  clock += 1000; await w.ingestFull(ev("9", "A", "SubagentStop", null, { metadata: { agentId: "agent1" } }));

  const snap = w.snapshot();
  const A = snap.bodies.find((b) => b.id === "A"), kid = snap.bodies.find((b) => b.id === "A:kid"), V = snap.bodies.find((b) => b.id === "V"), VH = snap.bodies.find((b) => b.id === "VH");
  assert.equal(kid.parent, "A"); assert.equal(kid.linkType, "spawned"); assert.equal(kid.alive, false);
  assert.equal(projectOf(sessions.B.cwd), "sba-agentic"); assert.equal(snap.bodies.find((b) => b.id === "B").project, "sba-agentic");
  assert.equal(V.voice, true); assert.equal(VH.mergedInto, "V");
  const vb = snap.beats.filter((b) => b.sessionId === "V");
  assert.ok(vb.some((b) => b.human === 1 && /resume/.test(b.text)) && vb.some((b) => b.voice && /^Agent \(voice\)/.test(b.text)));
  const a1 = snap.beats.find((b) => b.sessionId === "A" && /^Nathan: build/.test(b.text));
  assert.ok(a1.place.anchors && a1.place.anchors[0].star === "idea-orbit");
  assert.equal(a1.judgment.phase, "conversing"); assert.equal(a1.judgment.human, 1);
  // kid never judged against its own parent
  for (const j of judged) if (j.key.startsWith("kid")) assert.ok(!j.others.includes("A"));
  const res = snap.resonances.find((r) => r.a === "A" && r.b === "B");
  assert.ok(res && res.score >= 0.55, "A and B resonate on the black box thread");
  assert.ok(!snap.resonances.find((r) => (r.a === "A" && r.b === "A:kid") || (r.a === "A:kid" && r.b === "A")), "no resonance along lineage");
  const br = await w.braid({ members: ["A", "B"], name: "orbit stream" });
  // A (constellate) and B (sba-agentic worktree) are cross-project → captured as a Braid event, not a meld
  assert.equal(br.sync, "captured"); assert.equal(br.captureId, "cap-1"); assert.equal(bb.captures[0].eventType, "Braid"); assert.equal(bb.captures[0].metadata.kind, "braid"); assert.deepEqual(bb.captures[0].metadata.members, ["A", "B"]);
  const br2 = await w.braid({ members: ["A", "A:kid"], name: "same project" });
  assert.equal(br2.sync, "meld"); assert.equal(br2.meldId, "meld-1"); assert.deepEqual(bb.melds[0].sessionIds, ["A", "A:kid"]);
  // a body belongs to one braid at a time: A moved to br2, B stays in br
  assert.equal(w.snapshot().bodies.find((b) => b.id === "A").braid, br2.id);
  assert.equal(w.snapshot().bodies.find((b) => b.id === "B").braid, br.id);
  assert.equal(w.snapshot().resonances.find((r) => r.a === "A" && r.b === "B").braided, true);
  w.unbraid(br2.id); w.unbraid(br.id);
  assert.equal(w.snapshot().bodies.find((b) => b.id === "A").braid, null);
  assert.ok(out.some((m) => m.kind === "beat") && out.some((m) => m.kind === "resonance") && out.some((m) => m.kind === "braid"));
});
