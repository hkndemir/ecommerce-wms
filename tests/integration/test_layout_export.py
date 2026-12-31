"""User layout persistence and streaming CSV export integration tests.
Usage:  python3 tests/integration/test_layout_export.py [http://localhost:5050]
"""
import csv
from datetime import datetime
import io
import json
import sys
import unittest
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

ISTANBUL = ZoneInfo("Europe/Istanbul")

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
    "layout-a": login("layout-a", "layout123"),
    "layout-b": login("layout-b", "layout123"),
}


def raw(path, body=None, method="POST", account="manager", headers=None):
    h = {"Content-Type": "application/json"}
    if account:
        h["Authorization"] = f"Bearer {TOKENS[account]}"
    h.update(headers or {})
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers=h)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def count(q):
    return json.loads(raw("/count", q)[1])["total"]


class LayoutTests(unittest.TestCase):
    def test_layout_roundtrip_per_user_and_reset(self):
        lay = {"order": ["status", "orderNo"], "widths": {"status": 200}, "hidden": ["note"], "pinned": ["orderNo"],
               "sort": [{"id": "orderDate", "dir": "desc"}], "filters": {"channel": {"op": "in", "values": ["Amazon"]}}, "pageSize": 25}
        raw("/layout", method="DELETE", account="layout-a")
        self.assertEqual(raw("/layout", method="GET", account="layout-a")[0], 404)
        self.assertEqual(raw("/layout", lay, "PUT", account="layout-a")[0], 204)
        # Simulated second browser/device for the same authenticated user receives the identical layout
        st, body = raw("/layout", method="GET", account="layout-a")
        self.assertEqual((st, json.loads(body)), (200, lay))
        # Different authenticated user remains isolated even when attempting to spoof X-User
        self.assertEqual(raw("/layout", method="GET", account="layout-b", headers={"X-User": "layout-a"})[0], 404)
        raw("/layout", method="DELETE", account="layout-a")
        self.assertEqual(raw("/layout", method="GET", account="layout-a")[0], 404)


class ExportTests(unittest.TestCase):
    COLS = [{"field": "orderNo", "header": "Sipariş no"}, {"field": "customerName", "header": "Müşteri"},
            {"field": "orderDate", "header": "Sipariş tarihi"}, {"field": "quantity", "header": "Adet"}]

    def export(self, body):
        st, data = raw("/export", body)
        self.assertEqual(st, 200, data[:200])
        return data

    def test_filtered_export_matches_grid_count_and_format(self):
        q = {"search": "istanbul", "filters": [{"field": "channel", "op": "in", "values": ["Trendyol"]}],
             "sort": [{"field": "orderNo", "dir": "asc"}]}
        n = count({k: v for k, v in q.items() if k != "sort"})
        data = self.export({"scope": "filtered", "query": q, "columns": self.COLS})
        self.assertTrue(data.startswith(b"\xef\xbb\xbf"), "Missing UTF-8 BOM")
        rows = list(csv.reader(io.StringIO(data.decode("utf-8-sig")), delimiter=";"))
        self.assertEqual(rows[0], ["Sipariş no", "Müşteri", "Sipariş tarihi", "Adet"])
        self.assertEqual(len(rows) - 1, n, "CSV row count must equal filtered grid count")
        self.assertTrue(any("İstanbul" in r[1] for r in rows[1:]), "Turkish characters must be preserved")
        self.assertRegex(rows[1][2], r"^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$")
        # Verify exact timestamp value matches grid /query formatted in Europe/Istanbul (not UTC)
        st_q, body_q = raw("/query", {**q, "page": 1, "pageSize": 10})
        self.assertEqual(st_q, 200)
        grid_rows = json.loads(body_q)["rows"]
        for i, gr in enumerate(grid_rows):
            iso_no_frac = gr["orderDate"].split(".")[0].rstrip("Z") + "+00:00"
            dt_utc = datetime.fromisoformat(iso_no_frac)
            expected_tr = dt_utc.astimezone(ISTANBUL).strftime("%d.%m.%Y %H:%M")
            self.assertEqual(rows[i + 1][0], gr["orderNo"])
            self.assertEqual(rows[i + 1][2], expected_tr, f"CSV timestamp mismatch for {gr['orderNo']}")
        nos = [r[0] for r in rows[1:]]
        self.assertEqual(nos, sorted(nos), "Display sort order must be preserved")
        self.assertEqual(len(set(nos)), len(nos), "No duplicate rows")

    def test_selected_export_only_selected_rows(self):
        st, d = raw("/query", {"page": 1, "pageSize": 10, "sort": [{"field": "id", "dir": "asc"}]})
        ids = [r["id"] for r in json.loads(d)["rows"]][:4]
        data = self.export({"scope": "selected", "selection": {"mode": "ids", "ids": ids}, "query": {}, "columns": self.COLS})
        rows = list(csv.reader(io.StringIO(data.decode("utf-8-sig")), delimiter=";"))
        self.assertEqual(len(rows) - 1, 4)

    def test_rejects_unknown_column(self):
        st, _ = raw("/export", {"scope": "filtered", "query": {}, "columns": [{"field": "x; drop table orders", "header": "x"}]})
        self.assertEqual(st, 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
