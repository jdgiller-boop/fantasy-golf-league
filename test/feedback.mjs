// Search, player card, team page, and weekly lineups with a missed counter.
import { chromium } from "playwright"; import fs from "fs";
const BASE = "http://localhost:8790", errs = [];
fs.writeFileSync("test/MODE", "in");
// set up the main league: finished draft, Jonah submitted week 1 only
let s = await (await fetch(BASE + "/api/state")).json();
const st = s.state, ids = Object.keys(st.pool);
st.teams.forEach((t, i) => t.roster = ids.slice(i * 6, i * 6 + 6));
st.draft.status = "done";
st.lineups = { "1": Object.fromEntries(st.teams.map(t => [t.id, t.roster.slice(0, 4)])) };
delete st.lineups["1"].john; // John never submits week 1
let r = await fetch(BASE + "/api/save", { method: "POST", body: JSON.stringify({ version: s.version, state: st }) });
console.log("setup save:", r.status);
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome" });
async function pg(now) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.addInitScript(n => { window.__FML_NOW = n; window.__ESPN_BASE = "http://127.0.0.1:8788"; localStorage.setItem("fml27_team", "jonah"); }, now);
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push(e.message)); return p;
}
// Week 2 before lock (Jan 28): week 1 has locked
const p = await pg("2027-01-26T12:00:00-05:00");
await p.goto(BASE);
const missed = await p.$$eval("#tab-home tbody tr", trs => trs.map(tr => tr.querySelector(".tname").textContent.replace("You", "").trim() + ":" + tr.lastElementChild.textContent));
console.log("missed column:", missed.join(" | "));
console.log("reminder shown:", (await p.textContent("#tab-home")).includes("haven't submitted a lineup for Week 2"));
// My Team: week 2 not submitted, prefilled from week 1
await p.click("#tabnav button[data-tab=myteam]");
const mt = await p.textContent("#tab-myteam");
console.log("week2 not submitted:", mt.includes("Not submitted"), "| prefilled:", mt.includes("Pre-filled"), "| button:", (await p.textContent("#save-lineup")).trim());
const saved = p.waitForResponse(x => x.url().includes("/api/save")); await p.click("#save-lineup"); await saved;
console.log("after submit:", (await p.textContent("#save-lineup")).trim());
// team page from standings
await p.click("#tabnav button[data-tab=home]");
await p.click('[data-team="john"]');
await p.waitForSelector("#panel .panel");
const tp = await p.textContent("#panel .panel");
console.log("team page:", tp.includes("John's Team"), "| missed listed:", tp.includes("Missed: Week 1"), "| roster rows:", await p.$$eval("#panel table.mini >> nth=0", t => t[0].querySelectorAll("tbody tr").length));
await p.screenshot({ path: "test/shot_team_panel.png" });
// player card from the team page
await p.click("#panel [data-player] >> nth=0");
await p.waitForSelector("#panel .stat-row");
const pc = await p.textContent("#panel .panel");
console.log("player card:", /World ranking#\d+/.test(pc.replace(/\s+/g, "")), "| team shown:", pc.includes("John's Team"), "| espn box:", pc.includes("ESPN"));
await p.screenshot({ path: "test/shot_player_card.png" });
await p.keyboard.press("Escape");
// waivers search finds owned golfers too
await p.click("#tabnav button[data-tab=waivers]");
await p.fill("#wsearch", "sch");
const wrows = await p.$$eval("#tab-waivers tbody tr", trs => trs.map(t => t.textContent.replace(/\s+/g, " ").trim()).slice(0, 4));
console.log("search 'sch':", wrows.join(" || "));
// Week 2 locked: Jonah submitted, others not -> missed counts
const q = await pg("2027-01-29T12:00:00-04:00"); await q.goto(BASE);
const missed2 = await q.$$eval("#tab-home tbody tr", trs => trs.map(tr => tr.querySelector(".tname").textContent.replace("You", "").trim().split("'")[0] + ":" + tr.lastElementChild.textContent));
console.log("after week 2 locks:", missed2.join(" | "));
console.log("ERRORS:", errs.length ? errs : "none");
await b.close();
