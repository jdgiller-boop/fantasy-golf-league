// Fantasy Golf League — Cloudflare Worker
// Serves the site (public/) and stores the league in D1.
// Live scores: ESPN only serves its feed to browsers, so the page loads the leaderboard in
// the viewer's browser and posts the parsed results here (/api/results) for everyone to share.
import MAIN_SEED from "./seed.json";
import DEMO_SEED from "./demo_seed.json";

// Two independent leagues share one database: the real league (row 1) and a demo/test league (row 2, /demo).
const LEAGUES = { main: { row: 1, seed: MAIN_SEED }, demo: { row: 2, seed: DEMO_SEED } };
const leagueOf = url => LEAGUES[url.searchParams.get("lg")] ? url.searchParams.get("lg") : "main";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const lg = leagueOf(url);
    try {
      if (url.pathname === "/api/state" && req.method === "GET") return await getState(env, lg);
      if (url.pathname === "/api/save" && req.method === "POST") return await save(req, env, lg);
      if (url.pathname === "/api/results" && req.method === "POST") return await saveResults(req, env, lg);
      if (url.pathname === "/api/check-pin" && req.method === "POST") {
        const { pin } = await req.json().catch(() => ({}));
        return json({ ok: pinOk(env, pin) });
      }
      if (url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404);
      if (url.pathname === "/demo" || url.pathname === "/demo/") return env.ASSETS.fetch(new Request(new URL("/", req.url), req));
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: "server_error", message: String((e && e.message) || e) }, 500);
    }
  },
};

/* ---------------- storage ---------------- */
async function ensureDb(env, lg) {
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS league (id INTEGER PRIMARY KEY, json TEXT NOT NULL, version INTEGER NOT NULL, updated_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS results_lg (lg TEXT NOT NULL, wk INTEGER NOT NULL, json TEXT NOT NULL, updated_at TEXT, PRIMARY KEY (lg, wk))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)"),
  ]);
  const L = LEAGUES[lg];
  const row = await env.DB.prepare("SELECT version FROM league WHERE id=?").bind(L.row).first();
  if (!row) await env.DB.prepare("INSERT OR IGNORE INTO league (id,json,version,updated_at) VALUES (?,?,1,?)").bind(L.row, JSON.stringify(L.seed), new Date().toISOString()).run();
}
async function loadLeague(env, lg) {
  const row = await env.DB.prepare("SELECT json, version FROM league WHERE id=?").bind(LEAGUES[lg].row).first();
  return { league: JSON.parse(row.json), version: row.version };
}
async function loadResults(env, lg) {
  const { results } = await env.DB.prepare("SELECT wk, json FROM results_lg WHERE lg=?").bind(lg).all();
  const out = {}; for (const r of results || []) out[r.wk] = JSON.parse(r.json); return out;
}
async function getMeta(env, k) { const r = await env.DB.prepare("SELECT v FROM meta WHERE k=?").bind(k).first(); return r ? r.v : null; }
async function setMeta(env, k, v) { await env.DB.prepare("INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run(); }

// No LEAGUE_PIN set = open league (anyone with the link can save). Set the secret to require a PIN.
function pinOk(env, pin) { if (!env.LEAGUE_PIN) return true; return typeof pin === "string" && pin.trim() === String(env.LEAGUE_PIN).trim(); }

async function getState(env, lg) {
  await ensureDb(env, lg);
  const { league, version } = await loadLeague(env, lg);
  league.results = await loadResults(env, lg);
  league.updatedAt = (await getMeta(env, "lastGoodSync:" + lg)) || null;
  return json({ state: league, version });
}

const LEAGUE_KEYS = ["teams", "draft", "lineups", "transactions"]; // what owners may change
async function save(req, env, lg) {
  await ensureDb(env, lg);
  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "bad_request" }, 400);
  if (!pinOk(env, body.pin)) return json({ error: "bad_pin" }, 403);
  const { league, version } = await loadLeague(env, lg);
  if (body.version !== version) {
    league.results = await loadResults(env, lg);
    return json({ error: "conflict", state: league, version }, 409);
  }
  const next = { ...league };
  for (const k of LEAGUE_KEYS) if (body.state && k in body.state) next[k] = body.state[k];
  const problem = validate(next, LEAGUES[lg].seed);
  if (problem) return json({ error: "invalid", message: problem }, 400);
  const res = await env.DB.prepare("UPDATE league SET json=?, version=version+1, updated_at=? WHERE id=? AND version=?")
    .bind(JSON.stringify(next), new Date().toISOString(), LEAGUES[lg].row, version).run();
  if (!res.meta || res.meta.changes !== 1) {
    const cur = await loadLeague(env, lg); cur.league.results = await loadResults(env, lg);
    return json({ error: "conflict", state: cur.league, version: cur.version }, 409);
  }
  return json({ ok: true, version: version + 1 });
}

function validate(s, SEED) {
  if (!Array.isArray(s.teams) || s.teams.length !== SEED.teams.length) return "teams changed shape";
  const ids = new Set(SEED.teams.map(t => t.id));
  const seen = new Set();
  for (const t of s.teams) {
    if (!ids.has(t.id)) return "unknown team";
    if (typeof t.name !== "string" || !t.name.trim() || t.name.length > 40) return "bad team name";
    if (!Array.isArray(t.roster) || t.roster.length > 6) return "roster too big";
    for (const g of t.roster) { if (seen.has(g)) return "golfer on two rosters"; seen.add(g); }
  }
  for (const byTeam of Object.values(s.lineups || {}))
    for (const l of Object.values(byTeam || {})) if (!Array.isArray(l) || l.length > 4) return "lineup too big";
  if (JSON.stringify(s).length > 2_000_000) return "state too large";
  return null;
}

/* ---------------- results posted by viewers' browsers ---------------- */
const roundNum = r => { const m = /Round (\d)/.exec((r && r.round) || ""); return m ? +m[1] : 0; };
async function saveResults(req, env, lg) {
  await ensureDb(env, lg);
  const body = await req.json().catch(() => null);
  const wk = body && Number(body.wk), r = body && body.result;
  const week = LEAGUES[lg].seed.schedule.find(w => w.wk === wk);
  if (!week || !r || typeof r !== "object") return json({ error: "bad_request" }, 400);
  if (!["upcoming", "in", "final"].includes(r.status) || typeof r.golfers !== "object" || r.golfers === null) return json({ error: "invalid" }, 400);
  const n = Object.keys(r.golfers).length;
  if (n > 400 || JSON.stringify(r).length > 300_000) return json({ error: "too_large" }, 400);
  for (const g of Object.values(r.golfers)) {
    if (!g || typeof g !== "object" || (g.money != null && (typeof g.money !== "number" || g.money < 0 || g.money > 30_000_000))) return json({ error: "invalid_golfer" }, 400);
  }
  const prevRow = await env.DB.prepare("SELECT json FROM results_lg WHERE lg=? AND wk=?").bind(lg, wk).first();
  const prev = prevRow ? JSON.parse(prevRow.json) : null;
  if (prev && prev.status === "final") return json({ ok: true, kept: "final" });
  if (prev && (Number(prev.pv) || 1) > (Number(r.pv) || 1)) return json({ ok: true, kept: "newer_parser" }); // stale tab running old page code
  if (prev && r.status === "in" && prev.status === "in" && roundNum(r) && roundNum(r) < roundNum(prev)) return json({ ok: true, kept: "newer" });
  if (prev && r.status === "upcoming" && prev.status !== "upcoming") return json({ ok: true, kept: "newer" });
  r.updatedAt = new Date().toISOString();
  await env.DB.prepare("INSERT INTO results_lg (lg,wk,json,updated_at) VALUES (?,?,?,?) ON CONFLICT(lg,wk) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at")
    .bind(lg, wk, JSON.stringify(r), r.updatedAt).run();
  await setMeta(env, "lastGoodSync:" + lg, r.updatedAt);
  return json({ ok: true, saved: wk, status: r.status });
}
