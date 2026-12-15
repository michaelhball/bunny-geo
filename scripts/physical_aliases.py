"""The other names a typed answer may give for a river, mountain range or desert, from
data/physical-aliases.json. The build scripts write them into server/physical-places.json.
Run on its own to rewrite only the names in that file:
python3 -B scripts/physical_aliases.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TABLE = json.loads((ROOT / "data/physical-aliases.json").read_text())


def apply(places):
    """Sets each river's, range's and desert's other names from the table, and returns the places."""
    for place in places:
        if place["kind"] in ("river", "range", "desert"):
            place["aliases"] = TABLE.get(place["id"], [])
    return places


if __name__ == "__main__":
    path = ROOT / "server/physical-places.json"
    path.write_text(json.dumps(apply(json.loads(path.read_text())), separators=(",", ":")))
