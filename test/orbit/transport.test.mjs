import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { buildRequest, interpret, createCortex, loadQuestions } from "../../orbit/cortex.mjs";
import { createBlackBox, parseFrame } from "../../orbit/blackbox.mjs";

test("cortex request carries beat, trail, others and kin questions; answers validate", async () => {
  const spec = await loadQuestions();
  const others = [{ id: "s2", source: "codex", cwd: "/Users/nathan/Developer/proj/sba-agentic", title: "Java formatting", latest: "mvn spotless:apply" }];
  const req = buildRequest(spec, { text: "Nathan: go\nBash(ls) → ok", source: "claude", cwd: "/Users/nathan/Developer/proj/constellate", sessionTitle: "orbit", askHuman: true }, ["earlier"], others);
  assert.equal(req.model, spec.model);
  assert.equal(req.state.session.repo, "~/Developer/proj/constellate");
  assert.equal(req.state.others[0].k, 0);
  assert.ok(req.questions.kin_0 && req.questions.kin_0.instructions.includes("`others[0]`"));
  assert.ok(req.questions.phase && req.questions.salience && req.questions.novelty && req.questions.human);
  const good = { model: "jev-1.13.0", answers: { phase: { type: "choice", choice: "building", confidence: 0.9, probabilities: {} }, salience: { type: "score", score: 1.2 }, novelty: { type: "score", score: 0.3 }, human: { type: "noul", noul: 0.8 }, kin_0: { type: "noul", noul: 0.71 } }, usage: { input_tokens: 1, output_tokens: 1 } };
  const j = interpret(spec, good, others);
  assert.equal(j.phase, "building"); assert.equal(j.kin.s2, 0.71); assert.equal(j.version, spec.version);
  assert.throws(() => interpret(spec, { answers: { ...good.answers, phase: { type: "choice", choice: "dancing", confidence: 1 } } }, others));
  assert.throws(() => interpret(spec, { answers: { ...good.answers, kin_0: undefined } }, others));
});

test("cortex caches by key, tolerates failure, and is null without a key", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ model: "jev", answers: { phase: { type: "choice", choice: "exploring", confidence: 0.5 }, salience: { type: "score", score: 0 }, novelty: { type: "score", score: 0 }, human: { type: "noul", noul: 0 } } }) }; };
  const c = createCortex({ apiKey: "k", fetchImpl });
  const beat = { text: "Read(x)", source: "claude", cwd: "/x", sessionTitle: "t" };
  const a = await c.judge("b1", beat, [], []); const b = await c.judge("b1", beat, [], []);
  assert.equal(a.phase, "exploring"); assert.equal(a, b); assert.equal(calls, 1);
  const bad = createCortex({ apiKey: "k", fetchImpl: async () => ({ ok: false, status: 500 }) });
  assert.equal(await bad.judge("b2", beat, [], []), null); assert.equal(bad.stats().failures, 1);
  const none = createCortex({ apiKey: "" });
  assert.equal(await none.judge("b3", beat, [], []), null); assert.equal(none.enabled, false);
});

test("SSE frames parse and the subscriber follows a mock stream and hydrates", async () => {
  assert.deepEqual(parseFrame(":connected"), null);
  assert.deepEqual(parseFrame("event:event.appended\ndata:{\"id\":\"1\"}"), { kind: "event.appended", data: { id: "1" } });
  const srv = createServer((req, res) => {
    if (req.url === "/api/stream") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(":connected\n\n");
      res.write("event:event.appended\ndata:{\"id\":\"e1\",\"sessionId\":\"s1\"}\n\n");
      setTimeout(() => { res.write("event:session.updated\ndata:{\"sessionId\":\"s1\",\"eventCount\":2}\n\n"); res.end(); }, 30);
      return;
    }
    if (req.url === "/api/events/e1") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ id: "e1", text: "hi" })); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const bb = createBlackBox({ base });
  const got = [];
  bb.on((m) => got.push(m));
  bb.start();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal((await bb.event("e1")).text, "hi");
  bb.stop(); srv.close();
  const kinds = got.map((g) => g.kind);
  assert.ok(kinds.includes("event.appended") && kinds.includes("session.updated"));
  assert.ok(bb.status().reconnects >= 1);
});
