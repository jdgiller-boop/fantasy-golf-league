"""Demo league for testing on the 2026 Hero World Challenge (Dec 3-6). Writes src/demo_seed.json."""
import json
from build_state import slug, COLORS
FIELD = [("Scottie Scheffler",1),("Cameron Young",3),("Matt Fitzpatrick",4),("Chris Gotterup",7),("Sam Burns",9),
  ("Xander Schauffele",10),("Si Woo Kim",13),("J.J. Spaun",17),("Robert MacIntyre",18),("Justin Thomas",21),
  ("Ryan Gerard",22),("Hideki Matsuyama",26),("Jacob Bridgeman",28),("Tom Kim",30),("Sepp Straka",32),
  ("Akshay Bhatia",33),("Michael Brennan",34),("Keegan Bradley",61),("Rickie Fowler",50),("Tiger Woods",None)]
OWNERS = ["Jonah","John","Chase","James"]
teams = [{"id": slug(o), "owner": o, "name": f"{o}'s Test Team", "color": COLORS[i], "roster": []} for i,o in enumerate(OWNERS)]
order = [t["id"] for t in teams]
picks = []
for n,(name,_) in enumerate(FIELD):                      # snake draft by world ranking
    rnd, i = divmod(n, len(order)); tid = order[i] if rnd % 2 == 0 else order[-1-i]
    picks.append({"t": tid, "g": slug(name)}); next(t for t in teams if t["id"]==tid)["roster"].append(slug(name))
state = {
  "v": 2, "season": 2026, "demo": True, "commissioner": "jonah", "teams": teams,
  "pool": {slug(n): {"name": n, "rank": r} for n,r in FIELD},
  "draft": {"status": "done", "order": order, "rounds": 5, "picks": picks},
  "schedule": [{"wk": 1, "event": "Hero World Challenge", "course": "Albany GC, Bahamas", "start": "2026-12-03",
    "lockAt": "2026-12-03T07:00:00-05:00", "purse": 5000000, "purseEst": False, "curve": "hero", "team": False,
    "tag": "Exhibition", "kind": "reg"}],
  "pairings": {"1": [[order[0], order[1]], [order[2], order[3]]]},
  "lineups": {"1": {t["id"]: t["roster"][:4] for t in teams}},
  "transactions": [],
}
json.dump(state, open("src/demo_seed.json","w"), separators=(",",":"))
for t in teams: print(t["owner"], [state["pool"][g]["name"] for g in t["roster"]])
