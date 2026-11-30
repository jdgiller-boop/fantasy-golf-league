// Browser-side scoring: page loads ESPN (mock), saves to /api/results; others see it from the server.
import { chromium } from "playwright"; import fs from "fs";
const BASE = "http://localhost:8790", errs = [];
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome" });
async function page(opts) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.addInitScript(o => { window.__FML_NOW = o.now; if (o.espn) window.__ESPN_BASE = o.espn; localStorage.setItem("fml27_team", "jonah"); }, opts);
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push(e.message)); return p;
}
const state = async () => (await (await fetch(BASE + "/api/state")).json()).state;
const LIVE = "2027-01-23T15:00:00-05:00";
fs.writeFileSync("test/MODE", "in");
let p = await page({ now: LIVE, espn: "http://127.0.0.1:8788" });
let posted = p.waitForResponse(r => r.url().endsWith("/api/results"));
await p.goto(BASE); console.log("posted live:", (await posted).status());
let s = await state(); console.log("server wk1:", s.results["1"].status, s.results["1"].round, Object.keys(s.results["1"].golfers).length, "golfers");
// a second viewer whose ESPN access fails still sees scores from the server
const q = await page({ now: LIVE, espn: "http://127.0.0.1:9" });
await q.goto(BASE); await q.click("#tabnav button[data-tab=schedule]");
console.log("viewer 2 sees wk1 live:", (await q.textContent("#tab-schedule")).includes("Live"));
// event finishes; someone opens the site Monday -> final payouts saved
fs.writeFileSync("test/MODE", "post");
const m = await page({ now: "2027-01-25T10:00:00-05:00", espn: "http://127.0.0.1:8788" });
posted = m.waitForResponse(r => r.url().endsWith("/api/results"));
await m.goto(BASE); await posted; await m.waitForTimeout(500);
s = await state(); const g = s.results["1"].golfers;
console.log("final:", s.results["1"].status, "| Scheffler", g.scottiescheffler.money, "| Rahm", g.jonrahm.money, "| Nico->", Object.keys(g).includes("nicolasechavarria"));
// stale "in" post after final is ignored
const r = await fetch(BASE + "/api/results", { method: "POST", body: JSON.stringify({ wk: 1, result: { status: "in", round: "Round 2", golfers: {} } }) });
console.log("overwrite final attempt:", (await r.json()).kept, "| still", (await state()).results["1"].status);
console.log("ERRORS:", errs.length ? errs : "none");
await b.close();
