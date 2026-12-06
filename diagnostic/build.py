import csv
import json
from datetime import datetime, timedelta
from pathlib import Path

work = Path(__file__).resolve().parent
source = work.parent / "outputs"
def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))

daily = [[r["cart_day"], int(r["carted"]), int(r["purchased"])] for r in rows(source / "daily_cart_funnel.csv")]
hourly = [[r["hour_utc"].replace(" ", "T")+"Z", int(r["cart_events"]), int(r["purchase_events"])]
          for r in rows(work / "hourly-all.csv")]
assert len(daily) == 61 and len({r[0] for r in daily}) == 61
assert all(0 <= buy <= cart for day, cart, buy in daily)
assert len(hourly) == 1464
assert all(datetime.fromisoformat(b[0][:-1]) - datetime.fromisoformat(a[0][:-1]) == timedelta(hours=1)
           for a,b in zip(hourly,hourly[1:]))
index = {r[0]: r[1:] for r in hourly}
for raw in rows(source / "hourly_events.csv"):
    assert index[raw["hour_utc"].replace(" ", "T")+"Z"] == [int(raw["cart_events"]), int(raw["purchase_events"])]
for row in rows(source / "monthly_funnel.csv"):
    total = [r for r in daily if r[0].startswith(row["month"][:7])]
    assert sum(r[1] for r in total) == int(row["carted"])
    assert sum(r[2] for r in total) == int(row["purchased"])

data = {"daily": daily, "hours": hourly}
template = (work / "template.html").read_text(encoding="utf-8-sig")
css = (work / "style.css").read_text(encoding="utf-8-sig")
script = "\n".join((work / x).read_text(encoding="utf-8-sig") for x in ("core.js","csv.js","app.js","import-ui.js"))
html = template.replace("</head>","<style>\n"+css+"\n</style>\n</head>").replace(
    "</body>",'<script type="application/json" id="dataset">'+json.dumps(data,separators=(",",":"))+
    "</script>\n<script>\n"+script+"\n</script>\n</body>")


def read(path):
    return path.read_text(encoding="utf-8-sig").strip()

ui = work
page = html.strip()
light=read(ui/"reference.css")+"""
@media(max-width:1100px){.sidebar{width:165px}.workspace{margin-left:165px}main{padding:17px}.filter-card{align-items:flex-start}.filter-card .filters label{display:grid}.metric strong{font-size:1.55rem}}
@media(max-width:900px){.main-grid{grid-template-columns:1fr}.feature-grid{grid-template-columns:1fr}.feature-grid>.card:last-child{border-left:0;border-top:1px solid var(--line);border-radius:0 0 13px 13px}.feature-grid>.card:first-child{border-radius:13px 13px 0 0}.metrics .metric:nth-child(2){border-right:0}.metrics .metric:nth-child(-n+2){border-bottom:1px solid var(--line)}}
@media(max-width:680px){.sidebar{width:auto;padding:11px 14px}.workspace{margin:0}.top,.nav-heading{display:none}main{padding:13px}.page-head h1{font-size:1.65rem}.page-head p{font-size:.8rem}.banner{align-items:flex-start}.filter-card .filters label{min-width:125px}.metric strong{font-size:1.18rem}.sidebar .nav{padding:6px 5px;font-size:.82rem}.filters-title{flex-wrap:wrap}}
"""
js=read(ui/"reference-ui.js")
js=js.replace('window.updateVisualReference();','window.updateVisualReference(data,range,result);')
page=page.replace("</head>","<style>\n"+light+"\n</style>\n</head>").replace("</body>","<script>\n"+js+"\n</script>\n</body>")

(work / "index.html").write_text(page, encoding="utf-8")
