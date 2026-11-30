import { chromium } from "playwright";
const BASE = "http://localhost:8787";
const errs = [];
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome" });
async function ctxFor(team, now, pin = "4242") {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.addInitScript(([team, now, pin]) => { if (now) window.__FML_NOW = now; localStorage.setItem("fml27_team", team); if (pin) localStorage.setItem("fml27_pin", pin); }, [team, now, pin]);
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push(team + ": " + e.message));
  return p;
}
const saved = p => p.waitForResponse(r => r.url().endsWith("/api/save") && r.request().method() === "POST");
const tab = (p, t) => p.click(`#tabnav button[data-tab=${t}]`);
const PRE = "2026-12-10T12:00:00-05:00";

// 1. PIN prompt for a device without a PIN
{
  const p = await ctxFor("jonah", PRE, "");
  await p.goto(BASE); await tab(p, "myteam");
  await p.click("#rename"); await p.fill("#rename-input", "Sunday Red"); await p.click("#rename-form button");
  await p.waitForSelector("#pin-box"); await p.fill("#pin-input", "9999"); await p.click("#pin-box button[type=submit]");
  await p.waitForFunction(() => document.querySelector("#pin-msg")?.textContent.includes("didn't"));
  const w = saved(p); await p.fill("#pin-input", "4242"); await p.click("#pin-box button[type=submit]"); const r = await w;
  console.log("pin flow -> save status", r.status());
  await p.context().close();
}
// 2. Draft run by commissioner
const J = await ctxFor("jonah", PRE);
await J.goto(BASE); await tab(J, "draft");
let w = saved(J); await J.click("#shuffle"); await w;
await J.click("#start"); w = saved(J); await J.click("#start"); await w;
for (let i = 0; i < 48; i++) { w = saved(J); await J.click("[data-draft]"); const r = await w; if (r.status() !== 200) { console.log("pick", i, r.status()); break; } }
await J.screenshot({ path: "test/shot_draft_done.png", fullPage: false });
let s = await (await fetch(BASE + "/api/state")).json();
console.log("draft:", s.state.draft.status, s.state.draft.picks.length, "rosters", s.state.teams.map(t => t.roster.length).join(","), "team0", s.state.teams[0].name);

// 3. Two owners save lineups at the same moment (second must auto-retry on conflict)
const A = await ctxFor("john", PRE), B = await ctxFor("chase", PRE);
for (const p of [A, B]) { await p.goto(BASE); await tab(p, "myteam"); }
const john = s.state.teams.find(t => t.id === "john"), chase = s.state.teams.find(t => t.id === "chase");
await A.click(`[data-tog="${john.roster[0]}"]`); await A.click(`[data-tog="${john.roster[4]}"]`);
await B.click(`[data-tog="${chase.roster[1]}"]`); await B.click(`[data-tog="${chase.roster[5]}"]`);
await Promise.all([A.click("#save-lineup"), B.click("#save-lineup")]);
await A.waitForTimeout(2500);
s = await (await fetch(BASE + "/api/state")).json();
console.log("john lineup has r4:", s.state.lineups["1"].john.includes(john.roster[4]), "| chase lineup has r5:", s.state.lineups["1"].chase.includes(chase.roster[5]), "| version", s.version);

// 4. Waiver add/drop
await J.reload(); await tab(J, "waivers");
await J.click("[data-add]"); const jr = s.state.teams.find(t => t.id === "jonah").roster;
w = saved(J); await J.click(`[data-drop="${jr[1]}"]`); console.log("waiver save", (await w).status());

// 5. Live scores during week 1 (fake ESPN "in" mode)
await fetch(BASE + "/api/refresh", { method: "POST", body: JSON.stringify({ pin: "4242" }) });
const L = await ctxFor("jonah", "2027-01-23T15:00:00-05:00");
await L.goto(BASE); await tab(L, "matchups");
await L.screenshot({ path: "test/shot_matchups_live.png", fullPage: true });
await tab(L, "home"); await L.screenshot({ path: "test/shot_home_live.png", fullPage: false });
const cells = await L.$$eval("#tab-matchups table.sc tbody tr", trs => trs.filter(tr => tr.querySelector(".c")?.textContent.trim()).length);
console.log("matchup rows with positions:", cells);
console.log("ERRORS:", errs.length ? errs : "none");
await browser.close();
