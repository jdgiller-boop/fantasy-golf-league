"""Build the initial 2027 league state for the Fairway Money League page."""
import json, re, unicodedata
from datetime import date, datetime, timedelta, timezone

OWNERS = ["Jonah", "John", "Chase", "James", "Tyler", "Brice", "Mac", "Ryan"]
COLORS = ["#1f6b45", "#96701c", "#a2402a", "#3d6b8c", "#5c4a8c", "#8c5a3d", "#3d8c76", "#8c3d6b"]

# OWGR, week of Nov 23 2026 (golftoday.co.uk), top 150
OWGR = """Scottie Scheffler|Rory McIlroy|Matt Fitzpatrick|Cameron Young|Wyndham Clark|Jon Rahm|Chris Gotterup|Tommy Fleetwood|Xander Schauffele|Sam Burns|Russell Henley|J.J. Spaun|Collin Morikawa|Viktor Hovland|Si Woo Kim|Tyrrell Hatton|Jacob Bridgeman|Justin Rose|Michael Brennan|Aaron Rai|Ludvig Aberg|Robert MacIntyre|Ryan Fox|Ryan Gerard|Alex Noren|Ben Griffin|Tom Kim|Min Woo Lee|Hideki Matsuyama|Patrick Cantlay|Kristoffer Reitan|Justin Thomas|Patrick Reed|Eugenio Chacarra|Michael Thorbjornsen|Joaquin Niemann|Akshay Bhatia|J.T. Poston|Marco Penge|Bryson DeChambeau|Gary Woodland|Shane Lowry|Adam Scott|Sepp Straka|Kurt Kitayama|Harris English|Nicolai Hojgaard|Bud Cauley|Alex Smalley|Rickie Fowler|Austin Smotherman|Jackson Koivun|Maverick McNealy|Benjamin James|Lucas Herbert|Jake Knapp|Blades Brown|Keith Mitchell|Matt Wallace|Casey Jarvis|Keegan Bradley|Jordan Smith|Alex Fitzpatrick|Michael Kim|Sungjae Im|Andrew Novak|Corey Conners|Ben Kohles|Steven Fisk|Harry Hall|Pierceson Coody|Jordan Spieth|Daniel Berger|Brian Harman|John Keefer|Rasmus Hojgaard|Nicolas Echavarria|Max Greyserman|Daniel Hillier|Ryo Hisatsune|Rasmus Neergaard-Petersen|David Puig|Ross Steelman|Sami Valimaki|Max Homa|Samuel Stevens|Jacob Skov Olesen|Doug Ghim|Ricky Castillo|Eric Cole|Matt McCarty|Sandy Scott|Jason Day|Oliver Lindell|Chad Ramey|Haotong Li|Adrian Meronk|Jayden Schaper|Thomas Detry|Beau Hossler|Sahith Theegala|McClure Meissner|Nick Taylor|Brooks Koepka|Denny McCarthy|Keita Nakajima|Christiaan Bezuidenhout|Tom McKibbin|Trace Crowe|Chun-an Yu|Matti Schmid|Angel Ayora|Chris Kirk|Rico Hoey|Thriston Lawrence|Emiliano Grillo|John Parry|Victor Perez|Hennie Du Plessis|Nacho Elvira|Andy Sullivan|Stephan Jaeger|Jackson Suber|Alvaro Ortiz|Sudarshan Yellamaraju|Joe Dean|Andrew Putnam|Doc Redman|Kevin Roy|Bernd Wiesberger|Aldrich Potgieter|Kota Kaneko|Daniel Brown|Shaun Norris|Zac Blair|Max McGreevy|Taylor Pendrith|Kristoffer Ventura|Patrick Rodgers|Brandt Snedeker|JC Ritchie|Zachary Bauchou|Seamus Power|Grant Forrest|Jose Luis Ballester|Chandler Phillips|Mikael Lindberg|Davis Thompson|Davis Riley|Sergio Garcia""".split("|")

def slug(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)

# 2027 PGA Tour main events, one per week (opposite-field events excluded).
# (start date, event, course, purse or None, tag)
EVENTS = [
    ("2027-01-21", "The American Express", "PGA West, La Quinta, CA", None, ""),
    ("2027-01-27", "Torrey Pines (The Sentry)", "Torrey Pines, San Diego, CA", None, ""),
    ("2027-02-04", "AT&T Pebble Beach Pro-Am", "Pebble Beach, CA", 20000000, "Signature"),
    ("2027-02-11", "WM Phoenix Open", "TPC Scottsdale, AZ", None, ""),
    ("2027-02-18", "The Genesis Invitational", "Riviera CC, CA", 20000000, "Signature"),
    ("2027-02-25", "Cognizant Classic", "PGA National, FL", None, ""),
    ("2027-03-04", "Cadillac Championship", "Trump National Doral, FL", None, "Signature"),
    ("2027-03-11", "THE PLAYERS Championship", "TPC Sawgrass, FL", 25000000, "Players"),
    ("2027-03-18", "Arnold Palmer Invitational", "Bay Hill, FL", 20000000, "Signature"),
    ("2027-03-25", "Texas Children's Houston Open", "Memorial Park, TX", None, ""),
    ("2027-04-01", "Valero Texas Open", "TPC San Antonio, TX", None, ""),
    ("2027-04-08", "Masters Tournament", "Augusta National, GA", 21000000, "Major"),
    ("2027-04-15", "RBC Heritage", "Harbour Town, SC", 20000000, "Signature"),
    ("2027-04-22", "Zurich Classic of New Orleans", "TPC Louisiana, LA", None, "Team event"),
    ("2027-04-29", "THE CJ CUP Byron Nelson", "TPC Craig Ranch, TX", None, ""),
    ("2027-05-06", "Valspar Championship", "Innisbrook, FL", None, ""),
    ("2027-05-13", "Truist Championship", "Quail Hollow, Charlotte, NC", 20000000, "Signature"),
    ("2027-05-20", "PGA Championship", "PGA Frisco, TX", 19000000, "Major"),
    ("2027-05-27", "Charles Schwab Challenge", "Colonial CC, TX", None, ""),
    ("2027-06-03", "the Memorial Tournament", "Muirfield Village, OH", 20000000, "Signature"),
    ("2027-06-10", "RBC Canadian Open", "TPC Toronto, ON", None, ""),
    ("2027-06-17", "U.S. Open", "Pebble Beach, CA", 21500000, "Major"),
    ("2027-06-24", "Travelers Championship", "TPC River Highlands, CT", 20000000, "Signature"),
    ("2027-07-01", "John Deere Classic", "TPC Deere Run, IL", None, ""),
    ("2027-07-08", "Genesis Scottish Open", "The Renaissance Club, Scotland", None, ""),
    ("2027-07-15", "The Open Championship", "St Andrews (Old Course), Scotland", 17000000, "Major"),
    ("2027-07-22", "3M Open", "TPC Twin Cities, MN", None, ""),
    ("2027-07-29", "Sompo Championship", "Silverado Resort, Napa, CA", None, ""),
    ("2027-08-05", "Wyndham Championship (GO by Raymond James)", "Sedgefield CC, NC", None, ""),
    ("2027-08-12", "FedEx St. Jude Championship", "TPC Southwind, TN", 20000000, "Playoffs"),
    ("2027-08-19", "BMW Championship", "Bellerive CC, MO", 20000000, "Playoffs"),
    ("2027-08-26", "TOUR Championship", "East Lake GC, GA", 40000000, "Playoffs"),
]

# Payout split used for live estimates, per week (see curves.py), plus 2026 purses where 2027 isn't announced.
CURVE = {3:"signocut",5:"sigcut",7:"signocut",8:"players",9:"sigcut",12:"masters",13:"signocut",17:"signocut",
         18:"pga",20:"sigcut",22:"usopen",23:"signocut",26:"open",30:"signocut",31:"signocut",32:"tour"}
PURSE_2026 = {7:20000000, 12:22500000, 18:20500000, 22:22500000, 26:17750000}

def lock_iso(start):
    # Lineups lock Thursday 7:00 AM Eastern on the event's first day.
    d = date.fromisoformat(start)
    # US DST 2027: Mar 14 - Nov 7
    off = -4 if date(2027, 3, 14) <= d < date(2027, 11, 7) else -5
    tz = timezone(timedelta(hours=off))
    return datetime(d.year, d.month, d.day, 7, 0, tzinfo=tz).isoformat()

def round_robin(ids):
    """Circle method: len(ids)-1 rounds, each a list of pairs."""
    arr = list(ids)
    n = len(arr)
    rounds = []
    for r in range(n - 1):
        pairs = [[arr[i], arr[n - 1 - i]] for i in range(n // 2)]
        rounds.append(pairs)
        arr = [arr[0]] + [arr[-1]] + arr[1:-1]
    return rounds

def build():
    teams = [{"id": slug(o), "owner": o, "name": f"{o}'s Team", "color": c, "roster": []}
             for o, c in zip(OWNERS, COLORS)]
    pool = {}
    for i, name in enumerate(OWGR):
        pool[slug(name)] = {"name": name, "rank": i + 1}
    schedule = []
    reg_weeks = len(EVENTS) - 3
    for i, (start, ev, course, purse, tag) in enumerate(EVENTS):
        wk = i + 1
        kind = "reg" if wk <= reg_weeks else ["po1", "po2", "final"][wk - reg_weeks - 1]
        est = False
        if wk in PURSE_2026: purse, est = PURSE_2026[wk], True   # 2027 figure not announced; 2026 purse
        elif purse is None: est = True                            # page uses a typical full-field purse
        schedule.append({"wk": wk, "event": ev, "course": course, "start": start,
                         "lockAt": lock_iso(start), "purse": purse, "purseEst": est,
                         "curve": CURVE.get(wk, "standard"), "team": tag == "Team event",
                         "tag": tag, "kind": kind})
    rr = round_robin([t["id"] for t in teams])
    pairings = {str(w): rr[(w - 1) % len(rr)] for w in range(1, reg_weeks + 1)}
    return {
        "v": 2, "season": 2027, "updatedAt": None,
        "commissioner": "jonah",
        "teams": teams, "pool": pool,
        "draft": {"status": "setup", "order": [t["id"] for t in teams], "rounds": 6, "picks": []},
        "schedule": schedule, "pairings": pairings,
        "results": {}, "lineups": {}, "transactions": [],
    }

if __name__ == "__main__":
    st = build()
    st.pop("results", None); st.pop("updatedAt", None)
    json.dump(st, open("src/seed.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print(len(st["pool"]), "golfers;", len(st["schedule"]), "weeks;", len(json.dumps(st)), "bytes")
