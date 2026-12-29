import { useState } from 'react';
import { ClipboardList, Package, Table2 } from 'lucide-react';
import { OrdersScreen } from './screens/OrdersScreen';
import { ProductCatalogScreen } from './screens/ProductCatalogScreen';

type Screen = 'orders' | 'catalog';

/** Demo shell hosting the two configuration-driven DataGrid screens. */
export default function App() {
  const [screen, setScreen] = useState<Screen>('orders');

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

        <div className="border-t border-slate-800 px-4 py-3 text-[11px] text-slate-400">
          API: <span className="text-slate-200">localhost:5050</span>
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
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          {screen === 'orders' ? <OrdersScreen /> : <ProductCatalogScreen />}
        </div>
      </main>
    </div>
  );
}
