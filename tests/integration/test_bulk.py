"""Bulk action integration tests (requires running API + 1M seeded database).

Usage:  python3 tests/integration/test_bulk.py [http://localhost:5050]
Note:   Mutates rows in orders; re-run db/002_seed_orders.sql to reset between runs.
"""
import json
import sys
import unittest
import urllib.error
import urllib.request
import uuid

ROOT = sys.argv.pop(1) if len(sys.argv) > 1 and sys.argv[1].startswith("http") else "http://localhost:5050"
BASE = ROOT + "/api/grids/orders"


def login(username, password):
    req = urllib.request.Request(
        ROOT + "/api/auth/login",
        method="POST",
        data=json.dumps({"username": username, "password": password}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


TOKENS = {
    "manager": login("manager", "manager123"),
    "operator": login("operator", "operator123"),
    "viewer": login("viewer", "viewer123"),
    "guest": login("guest", "guest123"),
}


def call(path, body=None, account="manager", method="POST", extra_headers=None):
    h = {"Content-Type": "application/json"}
    if account:
        h["Authorization"] = f"Bearer {TOKENS[account]}"
    if extra_headers:
        h.update(extra_headers)
    req = urllib.request.Request(
        BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers=h,
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def count(query):
    return call("/count", query)[1]["total"]


def ids(query, n):
    q = dict(query, page=1, pageSize=100, sort=[{"field": "id", "dir": "asc"}])
    return [r["id"] for r in call("/query", q)[1]["rows"]][:n]


class BulkTests(unittest.TestCase):
    def test_select_all_exclude_three_then_reserve(self):
        # Slice: Hepsiburada + Bekliyor + Düşük priority
        q = {"filters": [
            {"field": "channel", "op": "in", "values": ["Hepsiburada"]},
            {"field": "status", "op": "in", "values": ["Bekliyor"]},
            {"field": "priority", "op": "in", "values": ["Düşük"]},
        ]}
        n = count(q)
        self.assertGreater(n, 10, "test slice too small; re-seed with db/002_seed_orders.sql")
        excluded = ids(q, 3)
        body = {"selection": {"mode": "allMatching", "query": q, "excludedIds": excluded, "expectedCount": n - 3},
                "idempotencyKey": str(uuid.uuid4())}
        st, res = call("/bulk/reserve", body)
        self.assertEqual(st, 200, res)
        self.assertEqual(res["selected"], n - 3)
        self.assertEqual(res["updated"], n - 3)
        self.assertEqual(res["failed"], 0)
        # Exactly the 3 excluded records remain Bekliyor; all others moved to Tahsis edildi
        self.assertEqual(count(q), 3)
        self.assertEqual(sorted(ids(q, 10)), sorted(excluded))

    def test_idempotency_same_key_same_response(self):
        q = {"filters": [{"field": "channel", "op": "in", "values": ["Amazon"]},
                         {"field": "status", "op": "in", "values": ["Bekliyor"]},
                         {"field": "priority", "op": "in", "values": ["Yüksek"]}]}
        sel = ids(q, 5)
        key = str(uuid.uuid4())
        body = {"selection": {"mode": "ids", "ids": sel}, "idempotencyKey": key}
        s1, r1 = call("/bulk/reserve", body)
        s2, r2 = call("/bulk/reserve", body)
        self.assertEqual((s1, s2), (200, 200))
        self.assertEqual(r1, r2)
        self.assertEqual(r1["updated"], 5)

    def test_partial_failure_reported(self):
        # 2 eligible (Bekliyor) + 1 ineligible (İptal) => 2 updated, 1 failed
        a = {"filters": [{"field": "channel", "op": "in", "values": ["Shopify"]}, {"field": "status", "op": "in", "values": ["Bekliyor"]}]}
        b = {"filters": [{"field": "channel", "op": "in", "values": ["Shopify"]}, {"field": "status", "op": "in", "values": ["İptal"]}]}
        sel = ids(a, 2) + ids(b, 1)
        st, res = call("/bulk/reserve", {"selection": {"mode": "ids", "ids": sel}, "idempotencyKey": str(uuid.uuid4())})
        self.assertEqual(st, 200)
        self.assertEqual((res["selected"], res["updated"], res["failed"]), (3, 2, 1))

    def test_count_mismatch_requires_confirmation(self):
        q = {"filters": [{"field": "channel", "op": "in", "values": ["n11"]}, {"field": "status", "op": "in", "values": ["İptal"]}]}
        n = count(q)
        body = {"selection": {"mode": "allMatching", "query": q, "excludedIds": [], "expectedCount": n + 1},
                "idempotencyKey": str(uuid.uuid4())}
        st, res = call("/bulk/cancel", body)
        self.assertEqual(st, 409)
        self.assertEqual(res["actual"], n)

    def test_permission_checked_on_server(self):
        # Unauthenticated request must return 401 even if client spoofs X-Roles
        st, _ = call("/bulk/cancel", {"selection": {"mode": "ids", "ids": [1]}, "idempotencyKey": "x"},
                     account=None, extra_headers={"X-Roles": "wms.manager,wms.operator"})
        self.assertEqual(st, 401)
        # Operator cannot cancel even with spoofed X-Roles header
        st, _ = call("/bulk/cancel", {"selection": {"mode": "ids", "ids": [1]}, "idempotencyKey": "x"},
                     account="operator", extra_headers={"X-Roles": "wms.manager"})
        self.assertEqual(st, 403)
        # Viewer cannot reserve
        st, _ = call("/bulk/reserve", {"selection": {"mode": "ids", "ids": [1]}, "idempotencyKey": "x"}, account="viewer")
        self.assertEqual(st, 403)
        # Guest (no wms.viewer) cannot list, export, or access layout
        self.assertEqual(call("/query", {"page": 1, "pageSize": 10}, account="guest")[0], 403)
        self.assertEqual(call("/layout", method="GET", account="guest")[0], 403)
        self.assertEqual(call("/export", {"scope": "filtered", "query": {}, "columns": [{"field": "orderNo", "header": "No"}]}, account="guest")[0], 403)

    def test_cell_patch_whitelist(self):
        rid = ids({"filters": []}, 1)[0]
        self.assertEqual(call(f"/{rid}", {"field": "priority", "value": "Normal"}, method="PATCH")[0], 200)
        self.assertEqual(call(f"/{rid}", {"field": "status", "value": "İptal"}, method="PATCH")[0], 400)
        self.assertEqual(call(f"/{rid}", {"field": "priority", "value": "x'; drop"}, method="PATCH")[0], 400)

    def test_form_bulk_action_applies_values_and_rejects_invalid(self):
        q = {"filters": [{"field": "channel", "op": "in", "values": ["Trendyol"]},
                         {"field": "status", "op": "in", "values": ["Bekliyor"]}]}
        sel = ids(q, 2)
        st, res = call("/bulk/set-priority", {
            "selection": {"mode": "ids", "ids": sel},
            "idempotencyKey": str(uuid.uuid4()),
            "values": {"priority": "Yüksek", "note": "Toplu form testi"},
        })
        self.assertEqual(st, 200, res)
        self.assertEqual((res["selected"], res["updated"], res["failed"]), (2, 2, 0))
        # Invalid form payload must be rejected with 400
        st_bad, _ = call("/bulk/set-priority", {
            "selection": {"mode": "ids", "ids": sel},
            "idempotencyKey": str(uuid.uuid4()),
            "values": {"priority": "Geçersiz"},
        })
        self.assertEqual(st_bad, 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
