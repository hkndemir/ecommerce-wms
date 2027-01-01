"""Acceptance criteria integration tests (Orders + second demo screen Product Catalog).
Usage:  python3 tests/integration/test_acceptance.py [http://localhost:5050]
"""
import json
import sys
import unittest
import urllib.error
import urllib.request

ROOT = sys.argv.pop(1) if len(sys.argv) > 1 and sys.argv[1].startswith("http") else "http://localhost:5050"


def login(username, password):
    req = urllib.request.Request(
        ROOT + "/api/auth/login",
        method="POST",
        data=json.dumps({"username": username, "password": password}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


TOKEN = login("manager", "manager123")


def post(path, body, token=TOKEN, extra_headers=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    if extra_headers:
        h.update(extra_headers)
    req = urllib.request.Request(ROOT + path, method="POST", data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


class AcceptanceTests(unittest.TestCase):
    def test_consecutive_pages_have_no_duplicates_or_skips(self):
        # Sorting on a low-cardinality column (status) must still be deterministic via ID tie-breaker
        p1 = post("/api/grids/orders/query", {"page": 1, "pageSize": 50, "sort": [{"field": "status", "dir": "asc"}]})["rows"]
        p2 = post("/api/grids/orders/query", {"page": 2, "pageSize": 50, "sort": [{"field": "status", "dir": "asc"}]})["rows"]
        p3 = post("/api/grids/orders/query", {"page": 3, "pageSize": 50, "sort": [{"field": "status", "dir": "asc"}]})["rows"]
        ids = [r["id"] for r in p1 + p2 + p3]
        self.assertEqual(len(ids), 150)
        self.assertEqual(len(set(ids)), 150, "Duplicate rows detected across consecutive pages")

    def test_find_record_located_on_deep_page_by_search_and_filter(self):
        # Pick a record from page 10,000, then retrieve it on page 1 using search + column filter
        deep = post("/api/grids/orders/query", {"page": 10000, "pageSize": 50, "sort": [{"field": "orderDate", "dir": "desc"}]})["rows"][0]
        found = post("/api/grids/orders/query", {
            "page": 1, "pageSize": 50, "search": deep["orderNo"],
            "filters": [{"field": "channel", "op": "in", "values": [deep["channel"]]}],
        })["rows"]
        self.assertTrue(any(r["id"] == deep["id"] for r in found), "Deep-page record was not found via search + filter")

    def test_turkish_case_insensitive_search(self):
        c_upper = post("/api/grids/orders/count", {"search": "İstanbul"})["total"]
        c_lower = post("/api/grids/orders/count", {"search": "istanbul"})["total"]
        self.assertGreater(c_upper, 0)
        self.assertEqual(c_upper, c_lower)

        i_upper = post("/api/grids/orders/count", {"search": "ISPARTA"})["total"]
        i_lower = post("/api/grids/orders/count", {"search": "ısparta"})["total"]
        self.assertGreater(i_upper, 0)
        self.assertEqual(i_upper, i_lower)

    def test_second_demo_screen_catalog_products_works_with_1m_rows(self):
        total = post("/api/grids/catalog-products/count", {})["total"]
        self.assertEqual(total, 1_000_000)
        tabs = post("/api/grids/catalog-products/tab-counts", {})
        self.assertEqual(tabs["all"], 1_000_000)
        self.assertEqual(tabs["active"] + tabs["inactive"], 1_000_000)
        q = post("/api/grids/catalog-products/query", {
            "page": 1, "pageSize": 25, "search": "İstanbul",
            "filters": [{"field": "category", "op": "in", "values": ["Elektronik"]}],
            "sort": [{"field": "unitPrice", "dir": "desc"}],
        })
        self.assertGreater(len(q["rows"]), 0)
        self.assertTrue(all(r["category"] == "Elektronik" for r in q["rows"]))

    def test_decimal_comma_number_filter_matches_dot_decimal(self):
        c_comma = post("/api/grids/catalog-products/count", {
            "filters": [{"field": "unitPrice", "op": "lte", "value": "100,50"}],
        })["total"]
        c_dot = post("/api/grids/catalog-products/count", {
            "filters": [{"field": "unitPrice", "op": "lte", "value": "100.50"}],
        })["total"]
        self.assertEqual(c_comma, c_dot)
        self.assertGreater(c_comma, 0)
        self.assertLess(c_comma, 100_000, "100,50 must be parsed as 100.50, not 10050")
        # Turkish dotted thousands ("1.250") must be parsed as 1250, NOT 1.25
        c_thousands = post("/api/grids/catalog-products/count", {
            "filters": [{"field": "stockQty", "op": "gte", "value": "1.250"}],
        })["total"]
        self.assertEqual(c_thousands, 0, "stockQty >= 1.250 must be 0 (not 914k via 1.25)")

    def test_list_column_sorting_uses_turkish_collation(self):
        # In Turkish alphabetical order, "İptal" must come BEFORE "Yüklendi"
        rows = post("/api/grids/orders/query", {
            "page": 1, "pageSize": 50,
            "filters": [{"field": "status", "op": "in", "values": ["İptal", "Yüklendi"]}],
            "sort": [{"field": "status", "dir": "asc"}],
        })["rows"]
        self.assertGreater(len(rows), 0)
        self.assertEqual(rows[0]["status"], "İptal", "Expected 'İptal' before 'Yüklendi' under tr_icu collation")

    def test_order_row_detail_endpoint_auth_and_totals(self):
        # Fetch one real order row and verify /detail matches its lineCount and quantity
        order = post("/api/grids/orders/query", {"page": 1, "pageSize": 10})["rows"][0]
        req = urllib.request.Request(
            f"{ROOT}/api/grids/orders/{order['id']}/detail",
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        with urllib.request.urlopen(req) as r:
            self.assertEqual(r.status, 200)
            detail = json.loads(r.read())
        self.assertEqual(len(detail["items"]), order["lineCount"])
        self.assertEqual(sum(x["quantity"] for x in detail["items"]), order["quantity"])

        # Unauthenticated request must return 401
        with self.assertRaises(urllib.error.HTTPError) as ctx401:
            urllib.request.urlopen(f"{ROOT}/api/grids/orders/{order['id']}/detail")
        self.assertEqual(ctx401.exception.code, 401)

        # Guest (no wms.viewer) must return 403
        guest_tok = login("guest", "guest123")
        with self.assertRaises(urllib.error.HTTPError) as ctx403:
            urllib.request.urlopen(urllib.request.Request(
                f"{ROOT}/api/grids/orders/{order['id']}/detail",
                headers={"Authorization": f"Bearer {guest_tok}"},
            ))
        self.assertEqual(ctx403.exception.code, 403)


if __name__ == "__main__":
    unittest.main(verbosity=2)
