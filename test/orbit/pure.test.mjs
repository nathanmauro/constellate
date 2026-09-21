import { test } from "node:test";
import assert from "node:assert/strict";
import { unwrapVoice, isVoiceEnvelope, voiceTaskOf } from "../../orbit/voice.mjs";
import { fold, flush, FOLD, lineFor } from "../../orbit/beats.mjs";
import { anchorsFor, cosine, horizonAngle } from "../../orbit/anchors.mjs";

test("voice envelope unwraps input and assistant fragments", () => {
  const t = `<realtime_delegation>\n  <source>mic</source>\n  <input>What about... OpenAI's Spark?</input>\n  <transcript_delta>assistant:  You’re right user:  What other assistant: Okay, I found it</transcript_delta>`;
  assert.equal(isVoiceEnvelope(t), true);
  const v = unwrapVoice(t);
  assert.equal(v.human, "What about... OpenAI's Spark?");
  assert.deepEqual(v.assistant, ["You’re right", "Okay, I found it"]);
  assert.equal(v.source, "mic");
  assert.equal(unwrapVoice("plain prompt"), null);
  assert.equal(voiceTaskOf("codex-voice:25bf8e1a2393:01a0c48c-733a"), "01a0c48c-733a");
  assert.equal(voiceTaskOf("01a0c48c-733a"), null);
});

test("beats fold by gap, size, and closers", () => {
  const st = { open: null };
  const ev = (i, t, extra = {}) => ({ id: `e${i}`, sessionId: "s", type: "PostToolUse", tool: "Bash", t: new Date(t).toISOString(), text: "ok", input: '{"command":"ls"}', ...extra });
  const t0 = Date.parse("2026-09-21T18:00:00Z");
  let r = fold(st, ev(1, t0)); assert.equal(r.closed, null); assert.equal(st.open.events.length, 1);
  r = fold(st, ev(2, t0 + 1000)); assert.equal(r.closed, null); assert.equal(st.open.events.length, 2);
  r = fold(st, ev(3, t0 + 1000 + FOLD.gapMs + 1)); assert.ok(r.closed); assert.equal(r.closed.events.length, 2); assert.equal(st.open.events.length, 1);
  // a prompt closes the open beat and stands alone
  r = fold(st, ev(4, t0 + 7000, { type: "UserPromptSubmit", tool: null, text: "go", input: null }));
  assert.ok(r.closed); assert.ok(r.standalone); assert.equal(r.standalone.events[0].id, "e4"); assert.equal(st.open, null);
  assert.match(r.standalone.text, /^Nathan: go/);
  // size cap
  for (let i = 0; i < FOLD.maxEvents; i++) fold(st, ev(10 + i, t0 + 20000 + i * 10));
  r = fold(st, ev(99, t0 + 20000 + 500)); assert.ok(r.closed); assert.equal(r.closed.events.length, FOLD.maxEvents);
  // flush after quiet
  assert.equal(flush(st, t0 + 20000 + 600), null);
  assert.ok(flush(st, t0 + 20000 + 600 + FOLD.gapMs + 1));
  assert.equal(st.open, null);
});

test("lineFor keeps command and first output line", () => {
  const l = lineFor({ type: "PostToolUse", tool: "Bash", input: '{"command":"git status"}', text: '{"stdout":"On branch main\\nnothing"}' });
  assert.equal(l, "Bash(git status) → On branch main");
});

test("anchors are softmax over nearest stars, horizon below floor", () => {
  const stars = [{ id: "a", vec: [1, 0, 0] }, { id: "b", vec: [0.9, 0.1, 0] }, { id: "c", vec: [0, 1, 0] }, { id: "d", vec: [0, 0, 1] }, { id: "e", vec: [-1, 0, 0] }];
  const r = anchorsFor([1, 0.05, 0], stars);
  assert.ok(r.anchors); assert.equal(r.anchors.length, 4); assert.equal(r.anchors[0].star, "a");
  const sum = r.anchors.reduce((s, x) => s + x.w, 0); assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.ok(r.anchors[0].w > r.anchors[1].w && r.anchors[1].w > r.anchors[2].w);
  const h = anchorsFor([0, 0, -1], stars.slice(0, 3));
  assert.ok(typeof h.horizon === "number" && h.best < 0.4);
  assert.equal(horizonAngle([0, 0, -1]), horizonAngle([0, 0, -1]));
  assert.ok(Math.abs(cosine([1, 1], [1, 1]) - 1) < 1e-9);
});
