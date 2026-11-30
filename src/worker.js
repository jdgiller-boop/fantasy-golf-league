// Fantasy Golf League — Cloudflare Worker
// Serves the site (public/), stores league state in D1, and pulls live PGA Tour
// leaderboards from ESPN's public JSON feed, on page load (cached ~60s) and on a cron.
import SEED from "./seed.json";

const ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard";
// ESPN publishes the leaderboard on two hosts. Try each as-is (honestly identified, no disguise).
const ESPN_LEADERBOARDS = ["https://site.api.espn.com/apis/site/v2/sports/golf/leaderboard", "https://site.web.api.espn.com/apis/site/v2/sports/golf/leaderboard"];
const LIVE_TTL_MS = 60 * 1000;           // refresh live scores at most once a minute
const FINALIZE_AFTER_MS = 48 * 3600e3;   // if ESPN never posts earnings, finalize on estimates after 48h

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api/state" && req.method === "GET") return await getState(env, ctx);
      if (url.pathname === "/api/save" && req.method === "POST") return await save(req, env);
      if (url.pathname === "/api/check-pin" && req.method === "POST") {
        const { pin } = await req.json().catch(() => ({}));
        return json({ ok: pinOk(env, pin) });
      }
      if (url.pathname === "/api/refresh" && req.method === "POST") { // manual nudge, PIN-protected
        const { pin } = await req.json().catch(() => ({}));
        if (!pinOk(env, pin)) return json({ error: "bad_pin" }, 403);
        return json(await syncScores(env, { force: true }));
      }
      if (url.pathname === "/api/espn-test" && req.method === "GET") return await espnTest(url, env);
      if (url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: "server_error", message: String(e && e.message || e) }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(syncScores(env, { force: true }).catch(e => console.log("sync failed", e)));
  },
};

/* ---------------- storage ---------------- */
async function ensureDb(env) {
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS league (id INTEGER PRIMARY KEY, json TEXT NOT NULL, version INTEGER NOT NULL, updated_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS results (wk INTEGER PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)"),
  ]);
  const row = await env.DB.prepare("SELECT version FROM league WHERE id=1").first();
  if (!row) await env.DB.prepare("INSERT OR IGNORE INTO league (id,json,version,updated_at) VALUES (1,?,1,?)").bind(JSON.stringify(SEED), new Date().toISOString()).run();
}
async function loadLeague(env) {
  const row = await env.DB.prepare("SELECT json, version FROM league WHERE id=1").first();
  return { league: JSON.parse(row.json), version: row.version };
}
async function loadResults(env) {
  const { results } = await env.DB.prepare("SELECT wk, json FROM results").all();
  const out = {}; for (const r of results || []) out[r.wk] = JSON.parse(r.json); return out;
}
async function getMeta(env, k) { const r = await env.DB.prepare("SELECT v FROM meta WHERE k=?").bind(k).first(); return r ? r.v : null; }
async function setMeta(env, k, v) { await env.DB.prepare("INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run(); }

// No LEAGUE_PIN set = open league (anyone with the link can save). Set the secret to require a PIN.
function pinOk(env, pin) { if (!env.LEAGUE_PIN) return true; return typeof pin === "string" && pin.trim() === String(env.LEAGUE_PIN).trim(); }

async function getState(env, ctx) {
  await ensureDb(env);
  // keep live scores fresh while people are looking (throttled to once a minute)
  const last = Number(await getMeta(env, "lastSync") || 0);
  if (Date.now() - last > LIVE_TTL_MS && liveWeek(SEED.schedule, new Date())) {
    try { await syncScores(env, {}); } catch (e) { console.log("sync on read failed", e); }
  }
  const { league, version } = await loadLeague(env);
  league.results = await loadResults(env);
  league.updatedAt = (await getMeta(env, "lastGoodSync")) || null;
  return json({ state: league, version });
}

const LEAGUE_KEYS = ["teams", "draft", "lineups", "transactions"]; // what owners may change
async function save(req, env) {
  await ensureDb(env);
  const body = await req.json().catch(() => null);
  if (!body || !pinOk(env, body.pin)) return json({ error: "bad_pin" }, 403);
  const { league, version } = await loadLeague(env);
  if (body.version !== version) {
    league.results = await loadResults(env);
    return json({ error: "conflict", state: league, version }, 409);
  }
  const next = { ...league };
  for (const k of LEAGUE_KEYS) if (body.state && k in body.state) next[k] = body.state[k];
  const problem = validate(next);
  if (problem) return json({ error: "invalid", message: problem }, 400);
  const res = await env.DB.prepare("UPDATE league SET json=?, version=version+1, updated_at=? WHERE id=1 AND version=?")
    .bind(JSON.stringify(next), new Date().toISOString(), version).run();
  if (!res.meta || res.meta.changes !== 1) {
    const cur = await loadLeague(env); cur.league.results = await loadResults(env);
    return json({ error: "conflict", state: cur.league, version: cur.version }, 409);
  }
  return json({ ok: true, version: version + 1 });
}

function validate(s) {
  if (!Array.isArray(s.teams) || s.teams.length !== SEED.teams.length) return "teams changed shape";
  const ids = new Set(SEED.teams.map(t => t.id));
  const seen = new Set();
  for (const t of s.teams) {
    if (!ids.has(t.id)) return "unknown team";
    if (typeof t.name !== "string" || !t.name.trim() || t.name.length > 40) return "bad team name";
    if (!Array.isArray(t.roster) || t.roster.length > 6) return "roster too big";
    for (const g of t.roster) { if (seen.has(g)) return "golfer on two rosters"; seen.add(g); }
  }
  for (const [wk, byTeam] of Object.entries(s.lineups || {})) {
    for (const [tid, l] of Object.entries(byTeam || {})) if (!Array.isArray(l) || l.length > 4) return "lineup too big";
  }
  JSON.stringify(s).length > 2_000_000 && (() => { throw new Error("state too large"); })();
  return null;
}

/* ---------------- schedule helpers ---------------- */
const DAY = 86400e3;
function weekWindow(w) { const s = Date.parse(w.start + "T00:00:00-05:00"); return [s - DAY, s + 5 * DAY]; } // Wed..Tue
function liveWeek(schedule, now) {
  const t = now.getTime();
  return schedule.find(w => { const s = Date.parse(w.start + "T00:00:00-05:00"); return t >= s - 6 * 3600e3 && t <= s + 5 * DAY; }) || null;
}

/* ---------------- ESPN sync ---------------- */
async function espn(url) {
  const r = await fetch(url, { headers: { "user-agent": "fantasy-golf-league (8-person private league; https://fantasy-golf-league.jdgiller.workers.dev)", accept: "application/json" }, cf: { cacheTtl: 30 } });
  if (!r.ok) throw new Error("espn " + r.status + " " + url.split("?")[0]);
  return r.json();
}
// One event's leaderboard: each ESPN host in turn; if both refuse, the scoreboard's own competitor list.
async function leaderboardFor(env, eventId, sb) {
  const base = env.ESPN_BASE || null, tried = [];
  if (base) return { lb: await espn(`${base}/leaderboard?event=${eventId}`), source: "mock", tried };
  for (const u of ESPN_LEADERBOARDS) {
    try { const lb = await espn(`${u}?event=${encodeURIComponent(eventId)}`); tried.push(u + " ok"); return { lb, source: u, tried }; }
    catch (e) { tried.push(String(e.message || e)); }
  }
  const sbEv = sb && (sb.events || []).find(e => String(e.id) === String(eventId));
  const n = sbEv && sbEv.competitions && sbEv.competitions[0] && (sbEv.competitions[0].competitors || []).length;
  if (n) { tried.push("scoreboard fallback"); return { lb: { events: [sbEv] }, source: "scoreboard", tried }; }
  throw new Error("no ESPN leaderboard source worked: " + tried.join("; "));
}

export async function syncScores(env, { force }) {
  await ensureDb(env);
  const lockKey = "lastSync";
  const last = Number(await getMeta(env, lockKey) || 0);
  if (!force && Date.now() - last < LIVE_TTL_MS) return { skipped: "fresh" };
  await setMeta(env, lockKey, String(Date.now()));

  const base = env.ESPN_BASE || null; // test override
  const sb = await espn(base ? base + "/scoreboard" : ESPN_SCOREBOARD);
  const events = (sb.events || []);
  const out = [];
  const existing = await loadResults(env);
  for (const w of SEED.schedule) {
    const [a, b] = weekWindow(w);
    const cands = events.filter(e => { const d = Date.parse(e.date); return d >= a && d <= b; });
    if (!cands.length) continue;
    // main event = biggest purse (skips opposite-field events)
    cands.sort((x, y) => (y.purse || 0) - (x.purse || 0));
    const ev = cands[0];
    const prev = existing[w.wk];
    if (prev && prev.status === "final") continue;
    const { lb } = await leaderboardFor(env, ev.id, sb);
    const parsed = parseLeaderboard(lb, w, prev);
    if (!parsed) continue;
    await env.DB.prepare("INSERT INTO results (wk,json,updated_at) VALUES (?,?,?) ON CONFLICT(wk) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at")
      .bind(w.wk, JSON.stringify(parsed), new Date().toISOString()).run();
    out.push({ wk: w.wk, event: ev.name, status: parsed.status, golfers: Object.keys(parsed.golfers).length });
  }
  // Weeks that ended before payouts were posted: re-check them by ESPN event id.
  const done = new Set(out.map(o => o.wk));
  for (const w of SEED.schedule) {
    const prev = existing[w.wk];
    if (done.has(w.wk) || !prev || prev.status === "final" || !prev.espnId) continue;
    if (Date.now() < weekWindow(w)[1] - DAY) continue; // still this week's normal flow
    if (Date.now() > weekWindow(w)[1] + 10 * DAY) continue; // give up after ~10 days
    const { lb } = await leaderboardFor(env, prev.espnId, null);
    const parsed = parseLeaderboard(lb, w, prev);
    if (!parsed) continue;
    await env.DB.prepare("UPDATE results SET json=?, updated_at=? WHERE wk=?").bind(JSON.stringify(parsed), new Date().toISOString(), w.wk).run();
    out.push({ wk: w.wk, event: parsed.event, status: parsed.status, recheck: true });
  }
  if (out.length) await setMeta(env, "lastGoodSync", new Date().toISOString());
  return { ok: true, updated: out };
}

const POOL_KEYS = Object.keys(SEED.pool);
const NICK = { nico: "nicolas", sam: "samuel", ben: "benjamin", johnny: "john", rico: "richard", zach: "zachary", matt: "matthew", mike: "michael", tom: "thomas", alex: "alexander", chris: "christopher", nick: "nicholas" };
export function slug(name) { return String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ø/g, "o").replace(/[^a-z0-9]/g, ""); }
function poolId(name) {
  const s = slug(name);
  if (SEED.pool[s]) return s;
  const parts = String(name).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ø/g, "o").split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = parts[0].replace(/[^a-z]/g, ""), last = slug(parts.slice(1).join(""));
    const firstFull = NICK[first] || first;
    for (const k of POOL_KEYS) {
      if (!k.endsWith(last)) continue;
      const pf = k.slice(0, k.length - last.length);
      if (pf === firstFull || pf === first || (NICK[pf] && NICK[pf] === firstFull) || Object.entries(NICK).some(([n, f]) => (n === first && f === pf) || (n === pf && f === first))) return k;
    }
  }
  return s;
}
function toInt(v) { if (v === null || v === undefined) return null; const s = String(v).trim(); if (s === "E") return 0; const n = parseInt(s.replace("+", ""), 10); return Number.isFinite(n) ? n : null; }

export function parseLeaderboard(lb, w, prev) {
  const ev = (lb.events || [])[0]; if (!ev) return null;
  const comp = (ev.competitions || [])[0]; if (!comp) return null;
  const st = (ev.status && ev.status.type) || (comp.status && comp.status.type) || {};
  const state = st.state || "pre"; // pre | in | post
  const competitors = comp.competitors || [];
  if (state === "pre" || !competitors.length) {
    return { status: "upcoming", round: "Not started", espnId: ev.id, event: ev.name, purse: ev.purse || null, golfers: {}, updatedAt: new Date().toISOString() };
  }
  const posCount = {};
  const rows = competitors.map(c => {
    const s = c.status || {}, t = (s.type && s.type.name) || "";
    const posText = (s.position && s.position.displayName) || "";
    return { c, s, t, posText };
  });
  rows.forEach(r => { if (r.posText && /^T?\d+$/.test(r.posText)) posCount[r.posText] = (posCount[r.posText] || 0) + 1; });
  const isTeam = !!w.team;
  const golfers = {};
  let maxRound = 0, anyEarnings = false, allDone = true;
  for (const { c, s, t, posText } of rows) {
    const people = isTeam && c.roster ? c.roster.map(p => p.athlete || p) : [c.athlete || {}];
    let status = "in";
    if (/CUT/.test(t)) status = "cut"; else if (/WD|WITHDRAW/.test(t)) status = "wd"; else if (/DQ|DISQ/.test(t)) status = "dq";
    else if (/FINISH|FINAL/.test(t) || (state === "post")) status = "done";
    else if (/SCHEDULED/.test(t) && !s.thru) status = "in";
    if (status === "in") allDone = false;
    const pos = /^T?\d+$/.test(posText) ? parseInt(posText.replace("T", ""), 10) : null;
    const period = s.period || 0; maxRound = Math.max(maxRound, period);
    const ls = (c.linescores || []).find(l => l.period === period);
    const today = ls ? toInt(ls.displayValue) : null;
    const thru = s.displayThru === "F" || (s.thru === 18) ? "F" : (s.thru != null ? s.thru : (s.displayThru || null));
    const toPar = toInt(c.score && (c.score.displayValue ?? c.score.value));
    const earnings = Number(c.earnings || 0);
    if (earnings > 0) anyEarnings = true;
    for (const a of people) {
      const name = a.displayName || a.fullName || [a.firstName, a.lastName].filter(Boolean).join(" ");
      if (!name) continue;
      const id = poolId(name);
      const g = { name, pos: status === "cut" || status === "wd" || status === "dq" ? null : pos, posText: status === "cut" ? "CUT" : status === "wd" ? "WD" : status === "dq" ? "DQ" : posText,
        toPar, today, thru, status, tieCount: posCount[posText] || 1 };
      if (state === "post" && earnings > 0) g.money = Math.round(isTeam && !c.roster ? earnings / 2 : earnings);
      if (state === "post" && ["cut", "wd", "dq"].includes(status)) g.money = 0;
      golfers[id] = g;
    }
  }
  const completed = state === "post" || st.completed === true;
  let status = "in", round = maxRound ? `Round ${maxRound}` : "In progress";
  if (st.description && /suspend|delay/i.test(st.description)) round += " · " + st.description.toLowerCase();
  if (completed) {
    const firstSeen = (prev && prev.completedAt) || new Date().toISOString();
    if (anyEarnings) { status = "final"; round = "Final"; }
    else if (Date.now() - Date.parse(firstSeen) > FINALIZE_AFTER_MS) { status = "final"; round = "Final (estimated payouts)"; }
    else { round = "Final round complete · awaiting payouts"; }
    return { status, round, espnId: ev.id, event: ev.name, purse: ev.purse || null, golfers, completedAt: firstSeen, updatedAt: new Date().toISOString() };
  }
  return { status, round, espnId: ev.id, event: ev.name, purse: ev.purse || null, golfers, updatedAt: new Date().toISOString() };
}

/* ---------------- read-only parser check against ESPN's live feed (saves nothing) ---------------- */
async function espnTest(url, env) {
  const base = env.ESPN_BASE || null;
  const sb = await espn(base ? base + "/scoreboard" : ESPN_SCOREBOARD);
  const events = (sb.events || []).map(e => ({ id: e.id, name: e.name, date: e.date, purse: e.purse || null,
    state: e.status && e.status.type && e.status.type.state, detail: e.status && e.status.type && e.status.type.description }));
  const pick = url.searchParams.get("event") || ([...events].sort((x, y) => (y.purse || 0) - (x.purse || 0))[0] || {}).id;
  if (!pick) return json({ events, note: "no events on ESPN's scoreboard" });
  let lb, source, tried;
  try { ({ lb, source, tried } = await leaderboardFor(env, pick, sb)); }
  catch (e) { return json({ checkedAt: new Date().toISOString(), events, event: pick, error: String(e.message || e) }); }
  const parsed = parseLeaderboard(lb, { team: false }, null);
  const comp = (((lb.events || [])[0] || {}).competitions || [])[0] || {};
  const c0 = (comp.competitors || [])[0] || null;
  const rows = parsed ? Object.entries(parsed.golfers).map(([id, g]) => ({ id, inPool: !!SEED.pool[id], ...g }))
    .sort((a, b) => (a.pos ?? 999) - (b.pos ?? 999)) : [];
  return json({
    checkedAt: new Date().toISOString(), events, event: pick, source, tried,
    status: parsed && parsed.status, round: parsed && parsed.round, purse: parsed && parsed.purse,
    counts: { golfers: rows.length, matchedToPool: rows.filter(r => r.inPool).length, withPosition: rows.filter(r => r.pos).length,
      withToday: rows.filter(r => r.today != null).length, withThru: rows.filter(r => r.thru != null).length, withMoney: rows.filter(r => typeof r.money === "number").length },
    leaderboard: rows,
    rawFirstCompetitor: c0 && { status: c0.status, score: c0.score, linescores: (c0.linescores || []).map(l => ({ period: l.period, value: l.value, displayValue: l.displayValue })), earnings: c0.earnings, athlete: c0.athlete && c0.athlete.displayName },
  });
}
