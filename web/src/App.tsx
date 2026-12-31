import { useEffect, useState } from 'react';
import { ClipboardList, Package, ShieldCheck, Table2 } from 'lucide-react';
import { OrdersScreen } from './screens/OrdersScreen';
import { ProductCatalogScreen } from './screens/ProductCatalogScreen';
import { DEMO_USERS, loadStoredSession, loginDemo, verifySession, type AuthSession } from './auth';

type Screen = 'orders' | 'catalog';

/** Demo shell hosting the two configuration-driven DataGrid screens with server-verified Bearer auth. */
export default function App() {
  const [screen, setScreen] = useState<Screen>('orders');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const stored = loadStoredSession();
        if (stored) {
          const verified = await verifySession(stored.token);
          if (verified && active) {
            setSession({ ...stored, user: verified.user, roles: verified.roles });
            return;
          }
        }
        const s = await loginDemo(DEMO_USERS[0].username, DEMO_USERS[0].password);
        if (active) setSession(s);
      } catch (e) {
        if (active) setAuthError((e as Error).message || 'Oturum başlatılamadı');
      }
    })();
    return () => { active = false; };
  }, []);

  const switchAccount = async (username: string) => {
    const u = DEMO_USERS.find((x) => x.username === username);
    if (!u) return;
    setAuthError(null);
    try {
      const s = await loginDemo(u.username, u.password);
      setSession(s);
    } catch (e) {
      setAuthError((e as Error).message || 'Hesap değiştirilemedi');
    }
  };

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900">
      <aside className="flex w-56 shrink-0 flex-col bg-slate-900 text-slate-100">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-5 py-4">
          <div className="rounded-lg bg-indigo-500 p-1.5">
            <Table2 className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold leading-tight">Data-Grid</h1>
            <p className="text-[11px] text-slate-400">React + .NET 10 + PG</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Demo ekranları">
          <button
            type="button"
            onClick={() => setScreen('orders')}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
              screen === 'orders' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            Siparişler (1M)
          </button>

          <button
            type="button"
            onClick={() => setScreen('catalog')}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
              screen === 'catalog' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Package className="h-4 w-4" />
            Ürün Kataloğu (1M)
          </button>
        </nav>

        <div className="border-t border-slate-800 px-4 py-3 text-[11px] text-slate-300">
          <label className="mb-1 flex items-center gap-1.5 font-medium text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Oturum (JWT)
          </label>
          <select
            aria-label="Demo hesabı seç"
            value={session?.user ?? 'manager'}
            onChange={(e) => void switchAccount(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 outline-none focus:border-indigo-400"
          >
            {DEMO_USERS.map((u) => (
              <option key={u.username} value={u.username}>{u.label}</option>
            ))}
          </select>
          <p className="mt-2 text-slate-400">
            API: <span className="text-slate-200">localhost:5050</span>
          </p>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col p-5">
        <header className="mb-3 flex items-baseline justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {screen === 'orders' ? 'Siparişler' : 'Ürün Kataloğu'}
            </h2>
            <p className="text-xs text-slate-500">
              {screen === 'orders'
                ? '1.000.000 kayıtlık sentetik sipariş tablosu — ana demo ekranı'
                : '1.000.000 kayıtlık sentetik ürün kataloğu — yalnızca konfigürasyonla kurulmuş ikinci demo'}
            </p>
          </div>
          {session && (
            <span className="text-xs text-slate-500">
              Kullanıcı: <strong className="text-slate-700">{session.displayName}</strong> ({session.roles.join(', ')})
            </span>
          )}
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          {authError ? (
            <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
              Oturum başlatılamadı: {authError}
            </div>
          ) : !session ? (
            <div role="status" className="p-6 text-sm text-slate-500">Oturum doğrulanıyor…</div>
          ) : screen === 'orders' ? (
            <OrdersScreen key={session.user} authToken={session.token} roles={session.roles} />
          ) : (
            <ProductCatalogScreen key={session.user} authToken={session.token} roles={session.roles} />
          )}
        </div>
      </main>
    </div>
  );
}
