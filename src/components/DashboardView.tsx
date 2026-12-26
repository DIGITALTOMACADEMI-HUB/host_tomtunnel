import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  ArrowDownToLine,
  Plus,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import type {
  AppTab,
  Category,
  CurrencyCode,
  Product,
  Sale,
} from '../types';
import {
  PAYMENT_LABELS,
  formatDateTime,
  formatMoney,
  formatNumber,
  getStockHealth,
  toDate,
} from '../lib/format';

interface DashboardViewProps {
  products: Product[];
  categories: Category[];
  sales: Sale[];
  currency: CurrencyCode;
  loading: boolean;
  onNavigate: (tab: AppTab) => void;
  onOpenNewProduct: () => void;
  onOpenNewSale: () => void;
  onQuickRestock: (product: Product) => void;
  onSeedStarter: () => Promise<void>;
  seeding: boolean;
}

export function DashboardView({
  products,
  categories,
  sales,
  currency,
  loading,
  onNavigate,
  onOpenNewProduct,
  onOpenNewSale,
  onQuickRestock,
  onSeedStarter,
  seeding,
}: DashboardViewProps) {
  const [periodDays, setPeriodDays] = useState<7 | 30>(7);

  const metrics = useMemo(() => {
    let totalUnits = 0;
    let stockPurchaseValue = 0;
    let stockSaleValue = 0;
    let outOfStock = 0;
    let lowStock = 0;

    for (const p of products) {
      totalUnits += p.quantity;
      stockPurchaseValue += p.quantity * p.purchasePrice;
      stockSaleValue += p.quantity * p.salePrice;
      const health = getStockHealth(p);
      if (health === 'out') outOfStock += 1;
      else if (health === 'low') lowStock += 1;
    }

    const completedSales = sales.filter((s) => s.status === 'completed');
    const revenue = completedSales.reduce((acc, s) => acc + s.total, 0);
    const totalCost = completedSales.reduce((acc, s) => acc + s.totalCost, 0);
    const netRevenueExTax = completedSales.reduce(
      (acc, s) => acc + (s.subtotal - s.discount),
      0,
    );
    const grossMargin = netRevenueExTax - totalCost;

    return {
      productCount: products.length,
      totalUnits,
      stockPurchaseValue,
      stockSaleValue,
      outOfStock,
      lowStock,
      alertCount: outOfStock + lowStock,
      completedSalesCount: completedSales.length,
      revenue,
      grossMargin,
    };
  }, [products, sales]);

  const alertProducts = useMemo(() => {
    return products
      .filter((p) => getStockHealth(p) !== 'ok')
      .sort((a, b) => a.quantity - b.quantity)
      .slice(0, 6);
  }, [products]);

  const salesChartData = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const buckets = new Map<string, { label: string; total: number; count: number }>();

    for (let i = periodDays - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = new Intl.DateTimeFormat('fr-FR', {
        day: '2-digit',
        month: 'short',
      }).format(d);
      buckets.set(key, { label, total: 0, count: 0 });
    }

    for (const s of sales) {
      if (s.status !== 'completed') continue;
      const dt = toDate(s.createdAt);
      if (!dt) continue;
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.total = Number((bucket.total + s.total).toFixed(2));
        bucket.count += 1;
      }
    }

    return Array.from(buckets.values());
  }, [sales, periodDays]);

  const categoryChartData = useMemo(() => {
    const nameMap = new Map(categories.map((c) => [c.id, c.name]));
    const totals = new Map<string, number>();

    for (const p of products) {
      const label = (p.categoryId && nameMap.get(p.categoryId)) || 'Sans catégorie';
      totals.set(label, (totals.get(label) ?? 0) + p.quantity * p.purchasePrice);
    }

    return Array.from(totals.entries())
      .map(([name, value]) => ({ name, value: Number(value.toFixed(2)) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [products, categories]);

  const recentSales = useMemo(() => sales.slice(0, 6), [sales]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="bg-white border border-slate-200 rounded-xl p-5 h-28 animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 rounded mb-4" />
              <div className="h-7 w-32 bg-slate-200 rounded mb-2" />
              <div className="h-3 w-20 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="lg:col-span-4 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {products.length === 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="text-lg font-semibold text-slate-900 mb-1.5">
              Bienvenue dans votre espace SpectreZones
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Votre catalogue est actuellement vide. Ajoutez votre premier produit
              pour activer le suivi des stocks et les ventes, ou chargez un jeu
              d’exemples modifiables pour découvrir immédiatement les graphiques.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenNewProduct}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Ajouter un produit
            </button>
            <button
              type="button"
              onClick={() => void onSeedStarter()}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              {seeding ? 'Chargement…' : 'Charger des exemples'}
            </button>
          </div>
        </section>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Produits actifs</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatNumber(metrics.productCount, 0)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {formatNumber(metrics.totalUnits)} unités en stock
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Valeur du stock (achat)</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatMoney(metrics.stockPurchaseValue, currency)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            Potentiel vente : {formatMoney(metrics.stockSaleValue, currency)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Chiffre d’affaires TTC</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatMoney(metrics.revenue, currency)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {metrics.completedSalesCount} vente(s) · Marge HT :{' '}
            {formatMoney(metrics.grossMargin, currency)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Alertes de stock</p>
          <p
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              metrics.outOfStock > 0
                ? 'text-red-700'
                : metrics.lowStock > 0
                  ? 'text-amber-700'
                  : 'text-slate-900'
            }`}
          >
            {formatNumber(metrics.alertCount, 0)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {metrics.outOfStock} en rupture · {metrics.lowStock} stock faible
          </p>
        </div>
      </section>

      {/* Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Évolution des ventes
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Montant TTC des ventes validées sur la période
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setPeriodDays(7)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  periodDays === 7
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                7 jours
              </button>
              <button
                type="button"
                onClick={() => setPeriodDays(30)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  periodDays === 30
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                30 jours
              </button>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={salesChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1E3A5F" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#1E3A5F" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  interval={periodDays === 30 ? 4 : 0}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={60}
                  tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`)}
                />
                <Tooltip
                  formatter={(value: unknown) => [
                    formatMoney(Number(value ?? 0), currency),
                    'Ventes TTC',
                  ]}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15,23,42,0.06)',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="total"
                  stroke="#1E3A5F"
                  strokeWidth={2}
                  fill="url(#salesFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="mb-6">
            <h2 className="text-sm font-semibold text-slate-900">
              Valeur par catégorie
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Valorisation au prix d’achat HT
            </p>
          </div>
          {categoryChartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500 text-center">
              Ajoutez des produits pour afficher la répartition du stock.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={categoryChartData}
                  layout="vertical"
                  margin={{ top: 0, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`)}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={92}
                    tick={{ fontSize: 11, fill: '#334155' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value: unknown) => [
                      formatMoney(Number(value ?? 0), currency),
                      'Valeur stock',
                    ]}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="value" fill="#334155" radius={[0, 4, 4, 0]} barSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Alerts & Recent Sales */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Alertes de rupture et seuils bas
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Articles nécessitant un réapprovisionnement
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Tout voir
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          {alertProducts.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-sm font-medium text-slate-700">
                Aucune alerte active
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Tous vos produits sont au-dessus de leur seuil minimum.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                    <th className="text-left px-5 py-2.5">Produit</th>
                    <th className="text-right px-3 py-2.5">Stock</th>
                    <th className="text-left px-3 py-2.5">État</th>
                    <th className="text-right px-5 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {alertProducts.map((p) => {
                    const health = getStockHealth(p);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-5 py-3">
                          <div className="font-medium text-slate-900 truncate max-w-[190px]">
                            {p.name}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            {p.sku}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatNumber(p.quantity)} / {formatNumber(p.minStock)}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              health === 'out' ? 'text-red-700' : 'text-amber-700'
                            }`}
                          >
                            {health === 'out' ? 'Rupture' : 'Stock faible'}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onQuickRestock(p)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:text-[#162C49] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <ArrowDownToLine className="w-3.5 h-3.5" aria-hidden="true" />
                            Entrée
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Dernières ventes
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Transactions enregistrées récemment
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenNewSale}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
              Nouvelle vente
            </button>
          </div>

          {recentSales.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-sm font-medium text-slate-700">
                Aucune vente enregistrée
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Enregistrez votre première vente pour suivre votre chiffre d’affaires.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                    <th className="text-left px-5 py-2.5">Facture</th>
                    <th className="text-left px-3 py-2.5">Client</th>
                    <th className="text-left px-3 py-2.5">Statut</th>
                    <th className="text-right px-5 py-2.5">Total TTC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentSales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3">
                        <div className="font-mono text-xs font-medium text-slate-900">
                          {s.invoiceNumber}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDateTime(s.createdAt)}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="text-slate-900 truncate max-w-[140px]">
                          {s.customerName || 'Client comptoir'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {PAYMENT_LABELS[s.paymentMethod]}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            s.status === 'completed'
                              ? 'text-emerald-700'
                              : 'text-slate-500 line-through'
                          }`}
                        >
                          {s.status === 'completed' ? 'Validée' : 'Annulée'}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatMoney(s.total, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
