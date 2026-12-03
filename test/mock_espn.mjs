// Fake ESPN endpoints shaped like the real feed. MODE file switches between "in" and "post".
import http from "http"; import fs from "fs";
const mode = () => { try { return fs.readFileSync("test/MODE", "utf8").trim(); } catch { return "in"; } };
const comp = (name, posText, toPar, status, thru, period, today, earnings = 0) => ({
  athlete: { displayName: name },
  status: { position: { displayName: posText }, type: { name: status }, thru, displayThru: thru === 18 ? "F" : String(thru), period },
  score: { displayValue: toPar }, linescores: [{ period, displayValue: today }], earnings,
});
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"); const m = mode(); const post = m === "post";
  res.setHeader("content-type", "application/json"); res.setHeader("access-control-allow-origin", "*");
  if (u.pathname === "/scoreboard") return res.end(JSON.stringify({ events: [
    { id: "401900001", name: "The American Express", date: "2027-01-21T15:00Z", purse: 9200000 },
    { id: "401900002", name: "Opposite Field Open", date: "2027-01-21T15:00Z", purse: 4000000 },
    { id: "401850982", name: "Hero World Challenge", date: "2026-12-03T05:00Z", purse: null } ] }));
  if (u.pathname === "/leaderboard") {
    const evId = u.searchParams.get("event");
    if (!["401900001", "401850982"].includes(evId)) return res.end(JSON.stringify({ events: [] }));
    const evName = evId === "401850982" ? "Hero World Challenge" : "The American Express";
    const st = post ? "STATUS_FINISH" : "STATUS_IN_PROGRESS";
    return res.end(JSON.stringify({ events: [{ id: evId, name: evName, purse: evId === "401850982" ? 0 : 9200000,
      status: { type: { state: post ? "post" : "in", completed: post, description: post ? "Final" : "In Progress" } },
      competitions: [{ competitors: [
        comp("Scottie Scheffler", "1", "-15", st, post ? 18 : 12, post ? 4 : 3, "-6", post ? 1656000 : 0),
        comp("Ludvig Åberg", "T2", post ? "-12" : "E", st, post ? 18 : 9, post ? 4 : 3, "-3", post ? 820000 : 0),
        comp("Nico Echavarria", "T2", "-12", st, post ? 18 : 14, post ? 4 : 3, "E", post ? 820000 : 0),
        comp("Joe Nobody", "4", "-10", st, post ? 18 : 18, post ? 4 : 3, "+1", post ? 450000 : 0),
        comp("Rory McIlroy", "T5", "-9", st, post ? 18 : 5, post ? 4 : 3, "-2", post ? 300000 : 0),
        comp("Xander Schauffele", "T5", "-9", st, post ? 18 : 7, post ? 4 : 3, "-1", post ? 300000 : 0),
        comp("Jon Rahm", "", "+4", "STATUS_CUT", 18, 2, "+2"),
        comp("Tommy Fleetwood", "", "+1", "STATUS_WD", 9, 1, "+1"),
      ] }] }] }));
  }
  res.statusCode = 404; res.end("{}");
}).listen(8788, () => console.log("mock espn on 8788"));
