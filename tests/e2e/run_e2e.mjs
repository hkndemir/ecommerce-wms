/**
 * Real Headless Chrome End-to-End (E2E) test suite over Chrome DevTools Protocol (CDP).
 * Zero external npm dependencies (uses Node 22+ built-in WebSocket & fetch + local Chrome/Chromium).
 *
 * Usage:
 *   node tests/e2e/run_e2e.mjs [http://localhost:5173]
 *
 * Requires the live API (:5050), PostgreSQL 16 (1M rows), and Web UI (:5173) to be running.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WEB_URL = process.argv[2] || 'http://localhost:5173';
const CDP_PORT = 9229;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('Chrome/Chromium binary not found. Set CHROME_PATH env var.');
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description ?? ''}`);
    }
    return res.result?.value;
  }

  async waitFor(fnExpr, timeoutMs = 15000, label = fnExpr) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = await this.eval(fnExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
  }
}

async function connectTarget(url) {
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  const target = await res.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new CdpClient(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { cdp, ws, targetId: target.id };
}

async function closeTarget(ws, targetId) {
  try { ws.close(); } catch { /* ignore */ }
  try { await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${targetId}`); } catch { /* ignore */ }
}

async function main() {
  const chromePath = findChrome();
  const userDataDir = mkdtempSync(join(tmpdir(), 'dg-e2e-'));
  const chrome = spawn(chromePath, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=1440,900',
    'about:blank',
  ], { stdio: 'ignore' });

  // Wait for CDP endpoint to come up
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) break;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }

  let passed = 0;
  const runTest = async (name, fn) => {
    const t0 = Date.now();
    await fn();
    passed++;
    console.log(`  PASS  ${name} (${Date.now() - t0} ms)`);
  };

  let session;
  try {
    session = await connectTarget(WEB_URL);
    const { cdp } = session;

    await runTest('1. Orders 1M loads with JWT auth and renders 50 rows', async () => {
      const footer = await cdp.waitFor(
        `(() => {
          const t = document.body.innerText;
          return t.includes('1–50 / 1.000.000 kayıt') ? t : null;
        })()`,
        15000,
        '1–50 / 1.000.000 kayıt',
      );
      assert.ok(footer);
      const rowCount = await cdp.eval(`document.querySelectorAll('tbody tr').length`);
      assert.equal(rowCount, 50);
    });

    await runTest('2. Turkish search (İstanbul == istanbul) returns identical counts in browser', async () => {
      const setSearch = async (q) => {
        await cdp.eval(`(() => {
          const inp = document.querySelector('input[aria-label="Genel arama"]');
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(inp, ${JSON.stringify(q)});
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        return cdp.waitFor(
          `(() => {
            const m = document.body.innerText.match(/1–50 \\/ ([\\d.]+) kayıt/);
            return m && m[1] !== '1.000.000' ? m[1] : null;
          })()`,
          10000,
          `search count for ${q}`,
        );
      };
      const cUpper = await setSearch('İstanbul');
      await setSearch('');
      await cdp.waitFor(`document.body.innerText.includes('1–50 / 1.000.000 kayıt')`, 10000, 'reset count');
      const cLower = await setSearch('istanbul');
      assert.equal(cUpper, cLower, `Expected İstanbul (${cUpper}) === istanbul (${cLower})`);
      // Clear search
      await setSearch('');
      await cdp.waitFor(`document.body.innerText.includes('1–50 / 1.000.000 kayıt')`, 10000, 'reset count');
    });

    await runTest('3. First column filter popover is not clipped on the left edge', async () => {
      await cdp.eval(`document.querySelector('button[aria-haspopup="dialog"]').click()`);
      const rect = await cdp.waitFor(
        `(() => {
          const d = document.querySelector('body > div[role="dialog"]');
          if (!d) return null;
          const r = d.getBoundingClientRect();
          return { left: r.left, right: r.right, width: r.width, vw: window.innerWidth, text: d.innerText };
        })()`,
        5000,
        'first column popover',
      );
      assert.ok(rect.left >= 8, `Popover clipped on left: left=${rect.left}`);
      assert.ok(rect.right <= rect.vw - 8, `Popover clipped on right: right=${rect.right}`);
      assert.ok(rect.text.includes('İçerir'), 'Conditions must be visible');
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    });

    await runTest('4. DateFilter selecting "Önce" does not trigger error before date is entered', async () => {
      await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('thead tr:nth-child(2) button[aria-haspopup="dialog"]'));
        // OrderDate is the 4th data column filter button (after 3 text filter buttons)
        btns[3].click();
      })()`);
      await cdp.waitFor(`Array.from(document.querySelectorAll('div[role="dialog"] button')).some(b => b.textContent === 'Önce')`, 5000, 'Önce option');
      await cdp.eval(`Array.from(document.querySelectorAll('div[role="dialog"] button')).find(b => b.textContent === 'Önce').click()`);
      await new Promise((r) => setTimeout(r, 500));
      const hasAlert = await cdp.eval(`!!document.querySelector('[role="alert"]')`);
      assert.equal(hasAlert, false, 'DateFilter must not fire an invalid query before a date is entered');
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    });

    await runTest('5. Keyboard ArrowRight / ArrowDown / Space navigates cells and selects row', async () => {
      const result = await cdp.eval(`(() => {
        const c00 = document.querySelector('tbody td[data-r="0"][data-c="0"]');
        c00.focus();
        c00.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        const afterRight = document.activeElement?.getAttribute('data-r') + ',' + document.activeElement?.getAttribute('data-c');
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        const afterDown = document.activeElement?.getAttribute('data-r') + ',' + document.activeElement?.getAttribute('data-c');
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        return { afterRight, afterDown };
      })()`);
      assert.equal(result.afterRight, '0,1');
      assert.equal(result.afterDown, '1,2');
      await cdp.waitFor(
        `(document.querySelector('[data-testid="sel-count"]')?.textContent || '').includes('1 sipariş seçildi')`,
        5000,
        '1 sipariş seçildi',
      );
    });

    await runTest('5b. Row detail expands below row without changing selection and closes on catalog screen', async () => {
      const beforeSel = await cdp.eval(`document.querySelector('[data-testid="sel-count"]')?.textContent || ''`);
      await cdp.eval(`document.querySelector('button[aria-label^="Detayı aç:"]').click()`);
      const detailText = await cdp.waitFor(
        `(() => {
          const r = document.querySelector('tr[data-testid^="detail-row-"]');
          return r && r.innerText.includes('Sipariş satırları') ? r.innerText : null;
        })()`,
        5000,
        'expanded order detail table',
      );
      assert.ok(detailText.includes('Toplam'), `Expected totals in detail: ${detailText}`);
      const afterSel = await cdp.eval(`document.querySelector('[data-testid="sel-count"]')?.textContent || ''`);
      assert.equal(afterSel, beforeSel, 'Expanding detail must not change selection count');
      // Collapse back
      await cdp.eval(`document.querySelector('button[aria-label^="Detayı kapat:"]').click()`);
      await cdp.waitFor(`!document.querySelector('tr[data-testid^="detail-row-"]')`, 3000, 'detail collapsed');
    });

    await runTest('6. Second demo (Product Catalog 1M) has no row detail button + Turkish decimal comma filter (<= 100,50)', async () => {
      await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.textContent.includes('Ürün Kataloğu')).click()`);
      await cdp.waitFor(`document.body.innerText.includes('1–50 / 1.000.000 kayıt')`, 15000, 'catalog 1M loaded');
      const hasExpandOnCatalog = await cdp.eval(`!!document.querySelector('button[aria-label^="Detayı aç:"]')`);
      assert.equal(hasExpandOnCatalog, false, 'Product Catalog must not render row detail expand buttons');

      // Open Birim fiyat operator popover and pick ≤, then type 100,50
      await cdp.eval(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Birim fiyat koşulu'));
        btn.click();
      })()`);
      await cdp.waitFor(`Array.from(document.querySelectorAll('div[role="dialog"] button')).some(b => b.textContent === '≤')`, 5000, 'lte op');
      await cdp.eval(`Array.from(document.querySelectorAll('div[role="dialog"] button')).find(b => b.textContent === '≤').click()`);
      await cdp.eval(`(() => {
        const inp = document.querySelector('input[aria-label="Birim fiyat filtre"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(inp, '100,50');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);

      const filteredCount = await cdp.waitFor(
        `(() => {
          const m = document.body.innerText.match(/1–50 \\/ ([\\d.]+) kayıt/);
          return m && m[1] !== '1.000.000' ? Number(m[1].replace(/\\./g, '')) : null;
        })()`,
        10000,
        'filtered unitPrice <= 100,50 count',
      );
      assert.ok(filteredCount > 0 && filteredCount < 100_000, `Expected ~5,236 rows for <= 100,50, got ${filteredCount}`);
    });

    await runTest('7. Layout saved on server persists identically in a fresh browser session', async () => {
      // Switch back to Orders, change pageSize to 25, save layout
      await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.textContent.includes('Siparişler')).click()`);
      await cdp.waitFor(`document.body.innerText.includes('1–50 / 1.000.000 kayıt')`, 15000, 'orders loaded');
      await cdp.eval(`(() => {
        const sel = Array.from(document.querySelectorAll('select')).find(s => Array.from(s.options).some(o => o.value === '25'));
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, '25');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await cdp.waitFor(`document.body.innerText.includes('1–25 / 1.000.000 kayıt')`, 10000, 'pageSize 25');
      await cdp.eval(`document.querySelector('button[aria-label="Düzeni kaydet"]').click()`);
      await cdp.waitFor(`document.body.innerText.includes('Düzen kaydedildi')`, 5000, 'layout saved toast');

      // Open a brand new browser tab (clean sessionStorage) and verify layout loads with pageSize 25
      const session2 = await connectTarget(WEB_URL);
      try {
        await session2.cdp.waitFor(`document.body.innerText.includes('1–25 / 1.000.000 kayıt')`, 15000, 'saved pageSize 25 in new session');
        // Clean up by resetting layout to default
        await session2.cdp.eval(`document.querySelector('button[aria-label="Varsayılana dön"]').click()`);
        await session2.cdp.waitFor(`document.body.innerText.includes('Varsayılan düzene dönüldü')`, 5000, 'layout reset');
      } finally {
        await closeTarget(session2.ws, session2.targetId);
      }
    });

    await runTest('8. Switching to Viewer role via JWT login hides operator/manager bulk buttons', async () => {
      await cdp.eval(`(() => {
        const sel = document.querySelector('select[aria-label="Demo hesabı seç"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, 'viewer');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await cdp.waitFor(`document.body.innerText.includes('Kullanıcı: İzleyici')`, 10000, 'viewer session');
      const hasReserveBtn = await cdp.eval(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Stok Rezerve Et'))`);
      assert.equal(hasReserveBtn, false, 'Viewer must not see operator bulk buttons');
    });

    console.log(`\nAll ${passed} real Chrome E2E tests PASSED!`);
  } finally {
    if (session) await closeTarget(session.ws, session.targetId);
    chrome.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore temp cleanup race */ }
  }
}

main().catch((err) => {
  console.error('\nE2E FAILED:', err);
  process.exit(1);
});
