import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "../../orbit/world.mjs";

const row = (id, phase) => ({ eventId: id, judge: "jev", model: "jev-test", version: "orbit-jev-v1", judgedAt: "2026-09-22T16:00:00Z", answers: { phase, salience: 1.2, novelty: 0.1, human: 0, kin: {} } });
test("Black Box judgments hydrate history and handle either live arrival order without local classification", async () => {
  let stream;
  let shimCalls = 0;
  const bb = {
    status: () => ({ connected: true }), on(fn) { stream = fn; }, start() {}, stop() {},
    session: async () => ({ id: "s", source: "codex", title: "fixture" }),
    links: async () => ({ parents: [] }), eventsBetween: async () => [],
    judgments: async () => [row("old", "building")],
    judgeHealth: async () => ({ enabled: true, provider: "jev", calls: 7, lastLatencyMs: 160 }),
  };
  const world = createWorld({ blackbox: bb, cortex: { stats: () => ({ enabled: true }), judge: async () => { shimCalls++; throw new Error("duplicate provider call"); } }, embed: async () => [1, 0], stars: () => [], persistPath: null });
  const emitted = []; world.on(msg => emitted.push(msg));
  const event = id => ({ id, sessionId: "s", source: "codex", eventType: "Decision", text: "synthetic", observedAt: "2026-09-22T16:00:00Z" });
  try {
    await world.start();
    await world.ingestFull(event("old"));
    assert.equal(world.snapshot().beats.find(b => b.firstEventId === "old").judgment.phase, "building");
    await stream({ kind: "judgment.appended", data: { eventIds: ["early"], ...row("early", "verifying"), ...row("early", "verifying").answers } });
    await world.ingestFull(event("early"));
    assert.equal(world.snapshot().beats.find(b => b.firstEventId === "early").judgment.phase, "verifying");
    await world.ingestFull(event("late"));
    await stream({ kind: "judgment.appended", data: { eventIds: ["late"], ...row("late", "deciding"), ...row("late", "deciding").answers } });
    assert.equal(world.snapshot().beats.find(b => b.firstEventId === "late").judgment.phase, "deciding");
    assert.ok(emitted.some(m => m.kind === "beat" && m.beat.firstEventId === "late" && m.beat.judgment.phase === "deciding"));
    assert.equal(world.status().cortex.source, "blackbox");
    assert.equal(world.status().cortex.calls, 7);
    assert.equal(shimCalls, 0);
  } finally { await world.stop(); }
});

test("concurrent ingestion reapplies hydrated judgments and retracts provisional resonance", async () => {
  let stream, release;
  const gate = new Promise(resolve => { release = resolve; });
  const bb = {
    status: () => ({}), on(fn) { stream = fn; }, start() {}, stop() {},
    session: async id => { if (id === 's') await gate; return { id, source: 'codex' }; },
    links: async () => ({ parents: [] }), eventsBetween: async () => [],
    judgments: async id => id === 's' ? [row('a', 'building'), row('b', 'verifying')] : [],
  };
  const world = createWorld({ blackbox: bb, embed: async () => [1, 0], stars: () => [], persistPath: null });
  const event = (id, sessionId = 's') => ({ id, sessionId, source: 'codex', eventType: 'Decision', text: 'fixture', observedAt: new Date().toISOString() });
  try {
    await world.start();
    await world.ingestFull(event('other', 'o'));
    const first = world.ingestFull(event('a'));
    await world.ingestFull(event('b'));
    assert.equal(world.snapshot().beats.find(b => b.firstEventId === 'b').judgment.judge, 'cosine');
    assert.equal(world.snapshot().resonances.length, 1);
    release(); await first;
    assert.equal(world.snapshot().beats.find(b => b.firstEventId === 'b').judgment.phase, 'verifying');
    assert.equal(world.snapshot().resonances.length, 0);
    await world.ingestFull(event('late'));
    assert.equal(world.snapshot().resonances.length, 1);
    const head = world.snapshot().bodies.find(b => b.id === 's').head;
    await stream({ kind: 'judgment.appended', data: { ...row('late', 'deciding'), eventIds: ['late'] } });
    assert.equal(world.snapshot().resonances.length, 0);
    await stream({ kind: 'judgment.appended', data: { ...row('b', 'exploring'), eventIds: ['b'] } });
    assert.equal(world.snapshot().bodies.find(b => b.id === 's').head, head);
  } finally { release(); await world.stop(); }
});
