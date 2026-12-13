import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import URLError

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "auctions.json"

OFFICIAL_SOURCES = [
    {
        "name": "BAANKNET",
        "url": "https://www.baanknet.com/",
    },
    {
        "name": "IBAPI",
        "url": "https://ibapi.in/",
    },
]


def source_is_available(url):
    request = Request(url, headers={"User-Agent": "Hammer-Auction-Aggregator/1.0"})
    try:
        with urlopen(request, timeout=20) as response:
            return response.status in range(200, 400)
    except (URLError, TimeoutError, OSError):
        return False


def main():
    source_status = [
        {"name": source["name"], "url": source["url"], "available": source_is_available(source["url"])}
        for source in OFFICIAL_SOURCES
    ]
    try:
        current = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        current = {"auctions": []}

    current["checkedAt"] = datetime.now(timezone.utc).isoformat()
    current["sources"] = source_status
    current.setdefault("isDemo", True)
    if current["isDemo"]:
        current["note"] = (
            "DEMO ONLY: Every property, price, date, borrower and notice in this dataset is fictional. "
            "These are not real bank auctions and cannot be used to bid. No live bank auction feed is connected yet."
        )
    DATA_FILE.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(source_status))


if __name__ == "__main__":
    main()
