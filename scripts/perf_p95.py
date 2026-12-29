"""Repeated p50 / p95 server response-time benchmark against 1,000,000 rows.
Usage:  python3 scripts/perf_p95.py [http://localhost:5050] [N=20]
"""
import json
import math
import sys
import time
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5050") + "/api/grids/orders"
RUNS = int(sys.argv[2]) if len(sys.argv) > 2 else 20

CASES = [
    ("Initial load (query, 50 rows)", "/query", {"page": 1, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}, 1000),
    ("Page change (page 2)", "/query", {"page": 2, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}, 500),
    ("Jump to last page (page 20,000)", "/query", {"page": 20000, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}, 1000),
    ("Sort (customerName, Turkish ICU)", "/query", {"page": 1, "pageSize": 50, "sort": [{"field": "customerName", "dir": "asc"}]}, 1000),
    ("Column filter (status=Bekliyor)", "/query", {"page": 1, "pageSize": 50, "filters": [{"field": "status", "op": "in", "values": ["Bekliyor"]}]}, 1000),
    ("Full-table contains ('istanbul')", "/query", {"page": 1, "pageSize": 50, "search": "istanbul"}, 1000),
    ("Full-table contains ('SO-05')", "/query", {"page": 1, "pageSize": 50, "search": "SO-05"}, 1000),
    ("Total count (unfiltered)", "/count", {}, 1000),
    ("Total count ('İSTANBUL')", "/count", {"search": "İSTANBUL"}, 1000),
]


def post(path, body):
    req = urllib.request.Request(
        BASE + path, method="POST", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req) as r:
        r.read()
    return (time.perf_counter() - t0) * 1000


def pct(vals, p):
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, math.ceil(len(s) * p / 100) - 1))
    return s[idx]


print(f"{'Operation':<38} {'Target':>9} {'p50':>8} {'p95':>8} {'max':>8}  Status")
print("-" * 82)
all_ok = True
for name, path, body, target in CASES:
    post(path, body)  # 1 warm-up request
    times = [post(path, body) for _ in range(RUNS)]
    p50, p95, mx = pct(times, 50), pct(times, 95), max(times)
    ok = p95 <= target
    all_ok = all_ok and ok
    print(f"{name:<38} {f'<= {target} ms':>9} {p50:>6.1f}ms {p95:>6.1f}ms {mx:>6.1f}ms  {'PASS' if ok else 'FAIL'}")

sys.exit(0 if all_ok else 1)
