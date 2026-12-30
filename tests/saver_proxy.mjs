// A small proxy between the browser and server.py, for the saver's tests (saver_findings.mjs, saver_browser.mjs). The page
// is loaded through it, so the page itself is untouched and a real closing of the window is real. Everything passes
// straight through, except the page's writes (PUT /api/day/<date>, PUT /api/kept), which a test can
//   hold     keep before they reach the server, and let go later, in any order (release);
//   answer   forward at once (the server writes), and keep the answer back until let go (release);
//   refuse   answer 500 without forwarding (nothing is written);
//   drop     forward (the server writes), then cut the connection: the page sees a failed fetch, the file was written;
//   late     forward, and answer after `ms`.
// Rules are one-shot (next), taken in order by the next write of their kind ("day", "kept" or "any"), or stay (every).
// A rule may also name "read", the reading of Notes (GET /api/kept): "late" there answers what the file was, late. `target` may be changed at
// any time (another server, another diary, at the same address). Every write is logged with what became of it.
import http from "http";

const KINDS = { day: /^\/api\/day\/\d{4}-\d\d-\d\d$/, kept: /^\/api\/kept$/ };
// (the reading of Notes, GET /api/kept, is "read": it passes straight through unless a rule names it)
const kindOf = (req) => (req.method === "GET" ? (req.url === "/api/kept" ? "read" : null)
  : req.method !== "PUT" ? null : Object.keys(KINDS).find((k) => KINDS[k].test(req.url.split("?")[0])) || null);

export async function startProxy(target) {
  let n = 0;
  const sockets = new Set();
  const p = {
    target, rules: [], held: [], log: [], lastWrite: 0, atServer: { day: 0, kept: 0, read: 0 },
    // a one-shot rule for the next write of `kind`: { do: "hold" | "answer" | "refuse" | "drop" | "late", ms }
    next(kind, how, ms = 0) { p.rules.push({ kind, do: how, ms }); },
    // the same for every write of `kind` until clear()
    every(kind, how, ms = 0) { p.rules.push({ kind, do: how, ms, every: true }); },
    clear() { p.rules.length = 0; },
    // writes of `kind` (or any) not yet answered by the proxy: held, answer kept back, or answered late
    pending(kind) { return p.log.filter((e) => (!kind || e.kind === kind) && ["held", "answer-held", "late"].includes(e.state)); },
    // lets one held write go (by its place in `held`, or the entry itself); resolves when it has been answered
    release(which = 0) {
      const i = typeof which === "number" ? which : p.held.indexOf(which);
      const [h] = p.held.splice(i, 1);
      return h ? h.go() : Promise.resolve();
    },
    // a held write answered 500 after all, never forwarded (as if the server had refused it when it came)
    refuse(which = 0) {
      const [h] = p.held.splice(typeof which === "number" ? which : p.held.indexOf(which), 1);
      if (h) { h.entry.state = "refused"; h.res.statusCode = 500; h.res.setHeader("content-type", "application/json"); h.res.setHeader("connection", "close"); h.res.end("{}"); }
    },
    // a held write that never arrives: its connection cut, nothing forwarded
    discard(which = 0) {
      const [h] = p.held.splice(typeof which === "number" ? which : p.held.indexOf(which), 1);
      if (h) { h.entry.state = "discarded"; h.res.socket?.destroy(); }
    },
    async releaseAll(order) {
      const all = p.held.splice(0), seq = order ? order(all) : all;
      for (const h of seq) await h.go();
    },
    // nothing written for `quiet` ms, nothing held (gives up after `most` ms; true when it got there)
    async settle(quiet = 1500, most = 14000) {
      const end = Date.now() + most;
      while (Date.now() < end) {
        if (!p.held.length && !p.pending().length && !p.atServer.day && !p.atServer.kept && Date.now() - p.lastWrite >= quiet) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    },
    close() { for (const s of sockets) s.destroy(); return new Promise((r) => server.close(r)); },
  };

  const forward = (req, body, kind) => new Promise((ok) => {
    if (kind) p.atServer[kind]++;
    const done = (v) => { if (kind) p.atServer[kind]--; ok(v); };
    const headers = { ...req.headers };
    delete headers.connection; delete headers["keep-alive"];
    const up = http.request({ host: "127.0.0.1", port: p.target, method: req.method, path: req.url, headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", () => done(null));
    });
    up.on("error", () => done(null));
    up.end(body);
  });
  const answer = (res, got) => {
    if (res.destroyed || res.writableEnded) return;
    try {
      if (!got) { res.socket?.destroy(); return; }          // (the server is not there: as a connection that failed)
      const headers = { ...got.headers, "content-length": got.body.length, connection: "close" };
      delete headers["transfer-encoding"]; delete headers["keep-alive"];
      res.writeHead(got.status, headers); res.end(got.body);
    } catch { /* the browser has gone */ }
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const body = Buffer.concat(chunks), kind = kindOf(req);
      // ("any" is any write; a read is only ever touched by a rule that names it)
      const i = !kind ? -1 : p.rules.findIndex((r) => r.kind === kind || (r.kind === "any" && kind !== "read"));
      if (!kind || (kind === "read" && i < 0)) return answer(res, await forward(req, body, null));
      const rule = i < 0 ? null : p.rules[i].every ? p.rules[i] : p.rules.splice(i, 1)[0];
      const e = { id: ++n, kind, url: req.url, body: body.toString("utf8"), at: Date.now(), state: "sent" };
      p.log.push(e); if (kind !== "read") p.lastWrite = Date.now();
      const through = async () => { const got = await forward(req, body, kind); e.reached = Date.now(); e.status = got?.status ?? "no server"; return got; };
      switch (rule?.do) {
        case "refuse":
          e.state = "refused";
          return answer(res, { status: 500, headers: { "content-type": "application/json" }, body: Buffer.from("{}") });
        case "hold":
          e.state = "held";
          p.held.push({ entry: e, res, go: async () => { e.state = "released"; const got = await through(); answer(res, got); e.state = "answered"; } });
          return;
        case "answer": {
          e.state = "answer-held";
          const got = await through();
          p.held.push({ entry: e, go: async () => { answer(res, got); e.state = "answered"; } });
          return;
        }
        case "drop": {
          e.state = "dropping";
          await through();
          e.state = "lost";
          // (a few bytes that are no answer, then the connection cut: the browser has had a reply, so it does not send the
          // request again by itself, and the fetch fails)
          try { res.socket?.end("HTTP/1.1 9"); setTimeout(() => res.socket?.destroy(), 20); } catch { /* gone */ }
          return;
        }
        case "late": {
          e.state = "late";
          const got = await through();
          setTimeout(() => { answer(res, got); e.state = "answered"; }, rule.ms);
          return;
        }
        default: {
          const got = await through();
          answer(res, got); e.state = "answered";
        }
      }
    });
  });
  server.keepAliveTimeout = 1;
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  p.port = server.address().port;
  p.address = `http://127.0.0.1:${p.port}`;
  return p;
}
