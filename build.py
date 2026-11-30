"""Build public/index.html from src/page.template.html (fills in the payout curves)."""
import json, curves
t = open("src/page.template.html").read()
t = t.replace("__CURVES__", json.dumps(curves.curves(), separators=(",", ":")))
open("public/index.html", "w").write(t)
print("built public/index.html", len(t), "bytes")
