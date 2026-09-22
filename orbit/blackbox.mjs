// Black Box subscriber: follows GET /api/stream (SSE), hydrates each appended
// event by id, backfills windows, and resolves session records and lineage.
// Reconnects with backoff; never writes to a session's own events.
export function createBlackBox({ base = process.env.BLACKBOX_URL || "http://127.0.0.1:8766", fetchImpl = fetch, log = () => {} } = {}) {
  let abort = null, connected = false, lastEventAt = null, reconnects = 0, stopped = false;
  const listeners = new Set();
  const emit = (msg) => { for (const l of listeners) { try { l(msg); } catch (e) { log("listener", e); } } };

  async function json(path) {
    const res = await fetchImpl(base + path, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`blackbox ${res.status} ${path}`);
    return res.json();
  }

  async function follow() {
    let backoff = 1000;
    while (!stopped) {
      abort = new AbortController();
      try {
        const res = await fetchImpl(base + "/api/stream", { signal: abort.signal, headers: { accept: "text/event-stream" } });
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        connected = true; backoff = 1000; emit({ kind: "status", connected: true });
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
            const ev = parseFrame(frame);
            if (ev) { lastEventAt = Date.now(); emit(ev); }
          }
        }
      } catch (e) {
        if (stopped) break;
        log("stream", String(e.message || e));
      }
      connected = false; reconnects++; emit({ kind: "status", connected: false });
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 15000);
    }
  }

  return {
    base,
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    start: () => { stopped = false; follow(); },
    stop: () => { stopped = true; abort?.abort(); },
    status: () => ({ base, connected, lastEventAt, reconnects }),
    event: (id) => json(`/api/events/${id}`),
    session: (id) => json(`/api/sessions/${id}`),
    judgments: (id) => json(`/api/sessions/${id}/judgments?limit=250`),
    judgeHealth: () => json("/api/health/judge"),
    links: (id) => json(`/api/sessions/${id}/links`),
    sessions: (limit = 60) => json(`/api/sessions?limit=${limit}`),
    // newest-first pages; `before` is Black Box's opaque cursor (`<observedAt>|<id>`) taken
    // from each page's nextBefore. `until` is applied here. Returns oldest-first.
    async eventsBetween(sinceIso, untilIso, max = 4000) {
      const out = [];
      let before = null;
      for (let page = 0; page < 40 && out.length < max; page++) {
        const q = new URLSearchParams({ limit: "200" });
        if (before) q.set("before", before);
        if (sinceIso) q.set("since", sinceIso);
        const d = await json(`/api/events?${q}`);
        const items = (d.items || []).filter((e) => !untilIso || !e.observedAt || e.observedAt <= untilIso);
        if (!items.length) break;
        out.push(...items);
        if (!d.nextBefore || (d.items || []).length < 200) break;
        before = d.nextBefore;
      }
      return out.reverse();
    },
    // record an event on a constellate-owned session (never on an agent's own session)
    capture: (body) => fetchImpl(base + "/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ observedAt: new Date().toISOString(), ...body }), signal: AbortSignal.timeout(10000) })
      .then(async (r) => { if (!r.ok) throw new Error(`capture ${r.status}: ${(await r.text()).slice(0, 200)}`); return r.json().catch(() => ({})); }),
    // persistence of a braid as a meld
    meld: (body) => fetchImpl(base + "/api/melds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })
      .then(async (r) => { if (!r.ok) throw new Error(`meld ${r.status}: ${(await r.text()).slice(0, 200)}`); return r.json(); }),
  };
}

export function parseFrame(frame) {
  let name = "message", data = "";
  for (const line of frame.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const i = line.indexOf(":");
    const field = i < 0 ? line : line.slice(0, i);
    const val = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
    if (field === "event") name = val; else if (field === "data") data += (data ? "\n" : "") + val;
  }
  if (!data) return null;
  try { return { kind: name, data: JSON.parse(data) }; } catch { return { kind: name, raw: data }; }
}
