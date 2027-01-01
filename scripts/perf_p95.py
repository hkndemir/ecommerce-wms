"""Repeated p50 / p95 server response-time benchmark against 1,000,000 rows,
including hard scenarios: last-page jumps across ascending columns, Turkish collation,
decimal comma filter, and concurrent 5/10-screen load.
Usage:  python3 scripts/perf_p95.py [http://localhost:5050] [N=20]
"""
import concurrent.futures
import json
import math
import sys
import time
import urllib.request

ROOT = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5050"
RUNS = int(sys.argv[2]) if len(sys.argv) > 2 else 20


def login():
    req = urllib.request.Request(
        ROOT + "/api/auth/login",
        method="POST",
        data=json.dumps({"username": "manager", "password": "manager123"}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


TOKEN = login()

CASES = [
    ("Initial load (orders, default sort)", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}, 1000),
    ("Page change (orders, page 2)", "/api/grids/orders/query", {"page": 2, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}, 500),
    ("Jump to last page (orderDate desc)", "/api/grids/orders/query", {"page": 20000, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}, 1000),
    ("Jump to last page (customerName asc)", "/api/grids/orders/query", {"page": 20000, "pageSize": 50, "sort": [{"field": "customerName", "dir": "asc"}]}, 1000),
    ("Jump to last page (quantity asc)", "/api/grids/orders/query", {"page": 20000, "pageSize": 50, "sort": [{"field": "quantity", "dir": "asc"}]}, 1000),
    ("Jump to last page (status asc, tr_icu)", "/api/grids/orders/query", {"page": 20000, "pageSize": 50, "sort": [{"field": "status", "dir": "asc"}]}, 1000),
    ("Jump to last page (catalog price asc)", "/api/grids/catalog-products/query", {"page": 20000, "pageSize": 50, "sort": [{"field": "unitPrice", "dir": "asc"}]}, 1000),
    ("Sort (customerName asc, tr_icu)", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "sort": [{"field": "customerName", "dir": "asc"}]}, 1000),
    ("Sort (status asc, tr_icu)", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "sort": [{"field": "status", "dir": "asc"}]}, 1000),
    ("Column filter (status=Bekliyor)", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "filters": [{"field": "status", "op": "in", "values": ["Bekliyor"]}]}, 1000),
    ("Sparse int filter (quantity > 999)", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}], "filters": [{"field": "quantity", "op": "gt", "value": "999"}]}, 1000),
    ("Sparse int filter (stockQty >= 1.250)", "/api/grids/catalog-products/query", {"page": 1, "pageSize": 50, "sort": [{"field": "updatedAt", "dir": "desc"}], "filters": [{"field": "stockQty", "op": "gte", "value": "1.250"}]}, 1000),
    ("Decimal comma filter (price <= 100,50)", "/api/grids/catalog-products/query", {"page": 1, "pageSize": 50, "filters": [{"field": "unitPrice", "op": "lte", "value": "100,50"}]}, 1000),
    ("Full-table contains ('istanbul')", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "search": "istanbul"}, 1000),
    ("Full-table contains ('SO-05')", "/api/grids/orders/query", {"page": 1, "pageSize": 50, "search": "SO-05"}, 1000),
    ("Total count (unfiltered)", "/api/grids/orders/count", {}, 1000),
    ("Total count ('İSTANBUL')", "/api/grids/orders/count", {"search": "İSTANBUL"}, 1000),
]


def post(path, body):
    req = urllib.request.Request(
        ROOT + path,
        method="POST",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {TOKEN}"},
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req) as r:
        r.read()
    return (time.perf_counter() - t0) * 1000


def get_timed(path):
    req = urllib.request.Request(ROOT + path, headers={"Authorization": f"Bearer {TOKEN}"})
    t0 = time.perf_counter()
    with urllib.request.urlopen(req) as r:
        r.read()
    return (time.perf_counter() - t0) * 1000


def pct(vals, p):
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, math.ceil(len(s) * p / 100) - 1))
    return s[idx]


print(f"{'Operation':<42} {'Target':>9} {'p50':>8} {'p95':>8} {'max':>8}  Status")
print("-" * 86)
all_ok = True
for name, path, body, target in CASES:
    post(path, body)  # 1 warm-up request
    times = [post(path, body) for _ in range(RUNS)]
    p50, p95, mx = pct(times, 50), pct(times, 95), max(times)
    ok = p95 <= target
    all_ok = all_ok and ok
    print(f"{name:<42} {f'<= {target} ms':>9} {p50:>6.1f}ms {p95:>6.1f}ms {mx:>6.1f}ms  {'PASS' if ok else 'FAIL'}")

# Row detail benchmark (target <= 500 ms)
get_timed("/api/grids/orders/1/detail")  # warm-up
detail_times = [get_timed(f"/api/grids/orders/{i + 1}/detail") for i in range(RUNS)]
dp50, dp95, dmx = pct(detail_times, 50), pct(detail_times, 95), max(detail_times)
dok = dp95 <= 500
all_ok = all_ok and dok
print(f"{'Row detail (GET /orders/{id}/detail)':<42} {'<= 500 ms':>9} {dp50:>6.1f}ms {dp95:>6.1f}ms {dmx:>6.1f}ms  {'PASS' if dok else 'FAIL'}")

# Concurrent screen-load test (5 and 10 simultaneous initial loads)
print("\nConcurrent initial-load benchmark (default sort, orders):")
default_body = {"page": 1, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]}
for concurrency in (5, 10):
    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as ex:
        times = list(ex.map(lambda _: post("/api/grids/orders/query", default_body), range(concurrency)))
    print(f"  {concurrency:>2} concurrent screens -> p50={pct(times, 50):.1f}ms  p95={pct(times, 95):.1f}ms  max={max(times):.1f}ms")

sys.exit(0 if all_ok else 1)
