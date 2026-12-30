import json, glob, os, sys, time
src, out, today = sys.argv[1], sys.argv[2], sys.argv[3]
K = ["kcal","protein","carbs","fat","fiber","sugar","satfat","sodium"]
days = {}; goals = None
for f in glob.glob(os.path.join(src, "*.json")):
    d = json.load(open(f)); v = d.get("data", d)
    if v.get("kind") == "goals": goals = v.get("goals"); continue
    if v.get("kind") != "entry" or v.get("example") or not v.get("date") or v["date"] > today: continue
    s = float(v.get("servings") or 1); n = v.get("n") or {}
    day = days.setdefault(v["date"], {**{k: 0.0 for k in K}, "n": 0, "meals": {}, "items": [], "partial": []})
    for k in K:
        x = n.get(k)
        if x is None or (v.get("source") == "import" and not x and k not in ("kcal","protein","carbs","fat")): day["partial"].append(k)
        else: day[k] += float(x) * s
    kc = float(n.get("kcal") or 0) * s
    day["n"] += 1; m = v.get("meal") or "Other"; day["meals"][m] = day["meals"].get(m, 0) + kc
    if v.get("source") != "import": day["items"].append([str(v.get("name",""))[:60], round(kc)])
for d in days.values():
    for k in K: d[k] = round(d[k], 1)
    d["meals"] = {k: round(x) for k, x in d["meals"].items()}
    d["items"] = sorted(d["items"], key=lambda x: -x[1])[:12]
    d["partial"] = sorted(set(d["partial"])) or None
    if not d["partial"]: del d["partial"]
    if not d["items"]: del d["items"]
td = days.pop(today, None)
if td: td["date"] = today
json.dump({"days": dict(sorted(days.items())), "today": td, "goals": goals, "source": "Calorie Tracker", "updatedAt": int(time.time()*1000)}, open(out, "w"))
print(len(days), "days", min(days) if days else "-", "to", max(days) if days else "-", "| today", round(td["kcal"]) if td else 0, "kcal")
