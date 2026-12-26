import React, { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  Plus,
  Printer,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  CurrencyCode,
  PaymentMethod,
  Product,
  Sale,
  SaleCartItem,
  SaleItem,
  UserProfile,
} from '../types';
import {
  PAYMENT_LABELS,
  downloadCsv,
  formatDateTime,
  formatMoney,
  formatNumber,
} from '../lib/format';
import { saleSchema } from '../lib/validation';
import { Modal } from './Modal';
import { ConfirmDialog } from './ConfirmDialog';

interface SalesViewProps {
  products: Product[];
  sales: Sale[];
  profile: UserProfile | null;
  currency: CurrencyCode;
  loading: boolean;
  externalCreateSignal: number;
  onCreateSale: (input: {
    customerName: string;
    customerContact: string;
    paymentMethod: PaymentMethod;
    discount: number;
    taxRate: number;
    notes: string;
    items: SaleCartItem[];
  }) => Promise<{ saleId: string; invoiceNumber: string } | undefined>;
  onLoadSaleItems: (saleId: string) => Promise<SaleItem[]>;
  onCancelSale: (saleId: string, invoiceNumber: string) => Promise<void>;
}

export function SalesView({
  products,
  sales,
  profile,
  currency,
  loading,
  externalCreateSignal,
  onCreateSale,
  onLoadSaleItems,
  onCancelSale,
}: SalesViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'cancelled'>('all');

  const [newOpen, setNewOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('card');
  const [discount, setDiscount] = useState('0');
  const [taxRate, setTaxRate] = useState(String(profile?.taxRate ?? 20));
  const [notes, setNotes] = useState('');
  const [cart, setCart] = useState<SaleCartItem[]>([]);
  const [pickerProductId, setPickerProductId] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastSignal, setLastSignal] = useState(externalCreateSignal);

  const [viewingSale, setViewingSale] = useState<Sale | null>(null);
  const [viewingItems, setViewingItems] = useState<SaleItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [cancellingSale, setCancellingSale] = useState<Sale | null>(null);

  const availableProducts = useMemo(
    () => products.filter((p) => p.quantity > 0),
    [products],
  );

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  function openNewSale() {
    setCustomerName('');
    setCustomerContact('');
    setPaymentMethod('card');
    setDiscount('0');
    setTaxRate(String(profile?.taxRate ?? 20));
    setNotes('');
    setCart([]);
    setPickerProductId(availableProducts[0]?.id ?? '');
    setFormError('');
    setNewOpen(true);
  }

  if (externalCreateSignal !== lastSignal) {
    setLastSignal(externalCreateSignal);
    openNewSale();
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (q) {
        const hay = `${s.invoiceNumber} ${s.customerName} ${s.customerContact}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sales, search, statusFilter]);

  const totals = useMemo(() => {
    const subtotal = cart.reduce((acc, item) => acc + item.quantity * item.unitPrice, 0);
    const numDiscount = Math.min(Math.max(0, Number(discount) || 0), subtotal);
    const numTaxRate = Math.min(Math.max(0, Number(taxRate) || 0), 100);
    const taxable = Math.max(0, subtotal - numDiscount);
    const taxAmount = (taxable * numTaxRate) / 100;
    const total = taxable + taxAmount;
    return { subtotal, discount: numDiscount, taxRate: numTaxRate, taxAmount, total };
  }, [cart, discount, taxRate]);

  function addToCart() {
    const pid = pickerProductId || availableProducts[0]?.id;
    if (!pid) return;
    const product = productMap.get(pid);
    if (!product || product.quantity <= 0) return;
    setFormError('');

    setCart((prev) => {
      const existing = prev.find((i) => i.productId === pid);
      if (existing) {
        if (existing.quantity + 1 > product.quantity) {
          setFormError(`Stock maximum atteint pour « ${product.name} ».`);
          return prev;
        }
        return prev.map((i) =>
          i.productId === pid ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [...prev, { productId: pid, quantity: 1, unitPrice: product.salePrice }];
    });
  }

  function updateCartItem(pid: string, patch: Partial<SaleCartItem>) {
    setCart((prev) =>
      prev.map((item) => (item.productId === pid ? { ...item, ...patch } : item)),
    );
  }

  function removeCartItem(pid: string) {
    setCart((prev) => prev.filter((item) => item.productId !== pid));
  }

  async function handleSubmitSale(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    if (cart.length === 0) {
      setFormError('Ajoutez au moins un produit au panier.');
      return;
    }

    for (const item of cart) {
      const p = productMap.get(item.productId);
      if (!p) {
        setFormError('Un article du panier n’existe plus.');
        return;
      }
      if (item.quantity <= 0) {
        setFormError(`Quantité invalide pour « ${p.name} ».`);
        return;
      }
      if (item.quantity > p.quantity) {
        setFormError(
          `Stock insuffisant pour « ${p.name} » (${p.quantity} disponible(s)).`,
        );
        return;
      }
    }

    const parsed = saleSchema.safeParse({
      customerName,
      customerContact,
      paymentMethod,
      discount,
      taxRate,
      notes,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Vérifiez les champs de la vente.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateSale({
        ...parsed.data,
        items: cart,
      });
      setNewOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de la vente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function openInvoice(sale: Sale) {
    setViewingSale(sale);
    setViewingItems([]);
    setLoadingItems(true);
    try {
      const items = await onLoadSaleItems(sale.id);
      setViewingItems(items);
    } finally {
      setLoadingItems(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancellingSale) return;
    setSubmitting(true);
    try {
      await onCancelSale(cancellingSale.id, cancellingSale.invoiceNumber);
      if (viewingSale?.id === cancellingSale.id) {
        setViewingSale({ ...cancellingSale, status: 'cancelled' });
      }
      setCancellingSale(null);
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `spectrezones-ventes-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Facture',
        'Date',
        'Client',
        'Paiement',
        'Statut',
        'Sous-total HT',
        'Remise',
        'TVA',
        'Total TTC',
        'Coût achat',
      ],
      filtered.map((s) => [
        s.invoiceNumber,
        formatDateTime(s.createdAt),
        s.customerName || 'Client comptoir',
        PAYMENT_LABELS[s.paymentMethod],
        s.status === 'completed' ? 'Validée' : 'Annulée',
        s.subtotal,
        s.discount,
        s.taxAmount,
        s.total,
        s.totalCost,
      ]),
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher n° facture, client…"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
            {(
              [
                ['all', 'Toutes'],
                ['completed', 'Validées'],
                ['cancelled', 'Annulées'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Exporter CSV
          </button>
          <button
            type="button"
            onClick={openNewSale}
            disabled={availableProducts.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Nouvelle vente
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3 animate-pulse">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">
              Aucune vente enregistrée
            </p>
            <p className="text-xs text-slate-500 mb-5">
              {availableProducts.length === 0
                ? 'Ajoutez d’abord des produits en stock pour enregistrer une vente.'
                : 'Créez votre première vente : le stock sera déduit automatiquement.'}
            </p>
            {availableProducts.length > 0 && sales.length === 0 && (
              <button
                type="button"
                onClick={openNewSale}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Enregistrer une vente
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="text-left px-5 py-3">Facture</th>
                  <th className="text-left px-3 py-3">Client</th>
                  <th className="text-left px-3 py-3">Paiement</th>
                  <th className="text-right px-3 py-3">Articles</th>
                  <th className="text-left px-3 py-3">Statut</th>
                  <th className="text-right px-3 py-3">Total TTC</th>
                  <th className="text-right px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => void openInvoice(s)}
                        className="text-left group cursor-pointer"
                      >
                        <div className="font-mono text-xs font-medium text-slate-900 group-hover:text-[#1E3A5F]">
                          {s.invoiceNumber}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDateTime(s.createdAt)}
                        </div>
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <div className="text-slate-900">
                        {s.customerName || 'Client comptoir'}
                      </div>
                      {s.customerContact && (
                        <div className="text-xs text-slate-500 truncate max-w-[160px]">
                          {s.customerContact}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                      {PAYMENT_LABELS[s.paymentMethod]}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatNumber(s.itemCount)}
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
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {formatMoney(s.total, currency)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openInvoice(s)}
                          title="Voir la facture"
                          aria-label={`Voir la facture ${s.invoiceNumber}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {s.status === 'completed' && (
                          <button
                            type="button"
                            onClick={() => setCancellingSale(s)}
                            title="Annuler la vente"
                            aria-label={`Annuler ${s.invoiceNumber}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* New Sale Modal */}
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Nouvelle vente"
        subtitle="Le stock de chaque article vendu est déduit de façon atomique."
        size="xl"
      >
        <form onSubmit={(e) => void handleSubmitSale(e)} className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Client
              </label>
              <input
                type="text"
                maxLength={140}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Client comptoir"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Contact (tél. / e-mail)
              </label>
              <input
                type="text"
                maxLength={140}
                value={customerContact}
                onChange={(e) => setCustomerContact(e.target.value)}
                placeholder="Optionnel"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mode de paiement
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              >
                {Object.entries(PAYMENT_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <label className="block text-xs font-medium text-slate-700 mb-2">
              Ajouter un article disponible en stock
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <select
                value={pickerProductId}
                onChange={(e) => setPickerProductId(e.target.value)}
                className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              >
                {availableProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — {formatMoney(p.salePrice, currency)} · Dispo :{' '}
                    {formatNumber(p.quantity)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={addToCart}
                disabled={availableProducts.length === 0}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#1E3A5F] bg-[#EEF3F8] hover:bg-[#DFE8F2] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Ajouter au panier
              </button>
            </div>

            {cart.length > 0 && (
              <div className="mt-4 border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="text-left px-4 py-2.5">Article</th>
                      <th className="text-right px-3 py-2.5 w-28">Quantité</th>
                      <th className="text-right px-3 py-2.5 w-32">Prix unit. HT</th>
                      <th className="text-right px-3 py-2.5 w-32">Total HT</th>
                      <th className="w-10 px-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cart.map((item) => {
                      const p = productMap.get(item.productId);
                      if (!p) return null;
                      return (
                        <tr key={item.productId}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900">{p.name}</div>
                            <div className="text-xs text-slate-500 font-mono">
                              {p.sku} · Max {formatNumber(p.quantity)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <input
                              type="number"
                              step="any"
                              min="0.01"
                              max={p.quantity}
                              value={item.quantity}
                              onChange={(e) =>
                                updateCartItem(item.productId, {
                                  quantity: Number(e.target.value) || 0,
                                })
                              }
                              className="w-20 px-2 py-1 text-right text-sm font-mono tabular-nums border border-slate-300 rounded focus:border-[#1E3A5F] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={item.unitPrice}
                              onChange={(e) =>
                                updateCartItem(item.productId, {
                                  unitPrice: Number(e.target.value) || 0,
                                })
                              }
                              className="w-24 px-2 py-1 text-right text-sm font-mono tabular-nums border border-slate-300 rounded focus:border-[#1E3A5F] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(item.quantity * item.unitPrice, currency)}
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => removeCartItem(item.productId)}
                              aria-label={`Retirer ${p.name}`}
                              className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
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

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-100">
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Remise HT ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Taux de TVA (%)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes internes / mentions facture
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none resize-none"
                />
              </div>
            </div>

            <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-sm h-fit">
              <div className="flex justify-between text-slate-600">
                <span>Sous-total HT</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(totals.subtotal, currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Remise</span>
                <span className="font-mono tabular-nums">
                  -{formatMoney(totals.discount, currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>TVA ({totals.taxRate} %)</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(totals.taxAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between text-base font-semibold text-slate-900 pt-2 border-t border-slate-200">
                <span>Total TTC</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(totals.total, currency)}
                </span>
              </div>
            </div>
          </div>

          {formError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setNewOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting || cart.length === 0}
              className="px-5 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Validation…' : 'Valider la vente'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable Invoice Detail Modal */}
      <Modal
        open={Boolean(viewingSale)}
        onClose={() => setViewingSale(null)}
        title={viewingSale ? `Facture ${viewingSale.invoiceNumber}` : 'Facture'}
        subtitle={
          viewingSale
            ? `${formatDateTime(viewingSale.createdAt)} · ${PAYMENT_LABELS[viewingSale.paymentMethod]}`
            : undefined
        }
        size="lg"
      >
        {viewingSale && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <p className="text-base font-semibold text-slate-900">
                  {profile?.businessName || 'SpectreZones'}
                </p>
                {profile?.address && (
                  <p className="text-xs text-slate-600 mt-0.5">{profile.address}</p>
                )}
                {(profile?.phone || profile?.businessEmail) && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {[profile.phone, profile.businessEmail].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs text-slate-500">Client</p>
                <p className="text-sm font-medium text-slate-900">
                  {viewingSale.customerName || 'Client comptoir'}
                </p>
                {viewingSale.customerContact && (
                  <p className="text-xs text-slate-600">{viewingSale.customerContact}</p>
                )}
                <p
                  className={`text-xs font-medium mt-1 ${
                    viewingSale.status === 'completed'
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {viewingSale.status === 'completed' ? 'Payée / Validée' : 'Facture annulée'}
                </p>
              </div>
            </div>

            {loadingItems ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Chargement des lignes de facture…
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="text-left py-2">Article</th>
                      <th className="text-right py-2">Qté</th>
                      <th className="text-right py-2">Prix unit. HT</th>
                      <th className="text-right py-2">Total HT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {viewingItems.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2.5">
                          <div className="font-medium text-slate-900">
                            {item.productName}
                          </div>
                          <div className="text-xs font-mono text-slate-500">
                            {item.productSku}
                          </div>
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {formatNumber(item.quantity)}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {formatMoney(item.unitPrice, currency)}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                          {formatMoney(item.lineTotal, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end">
              <div className="w-full sm:w-64 space-y-1.5 text-sm pt-3 border-t border-slate-200">
                <div className="flex justify-between text-slate-600">
                  <span>Sous-total HT</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(viewingSale.subtotal, currency)}
                  </span>
                </div>
                {viewingSale.discount > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Remise</span>
                    <span className="font-mono tabular-nums">
                      -{formatMoney(viewingSale.discount, currency)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <span>TVA ({viewingSale.taxRate} %)</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(viewingSale.taxAmount, currency)}
                  </span>
                </div>
                <div className="flex justify-between text-base font-semibold text-slate-900 pt-2 border-t border-slate-200">
                  <span>Total TTC</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(viewingSale.total, currency)}
                  </span>
                </div>
              </div>
            </div>

            {viewingSale.notes && (
              <p className="text-xs text-slate-600 pt-3 border-t border-slate-100">
                Note : {viewingSale.notes}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 no-print">
              {viewingSale.status === 'completed' ? (
                <button
                  type="button"
                  onClick={() => setCancellingSale(viewingSale)}
                  className="text-sm font-medium text-red-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Annuler et réintégrer le stock
                </button>
              ) : (
                <span className="text-xs text-slate-500">
                  Cette vente a été annulée et les quantités restaurées.
                </span>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                Imprimer la facture
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(cancellingSale)}
        onClose={() => setCancellingSale(null)}
        onConfirm={handleConfirmCancel}
        title="Annuler la vente"
        message={
          cancellingSale
            ? `Confirmez-vous l’annulation de la facture ${cancellingSale.invoiceNumber} ? Les articles vendus seront immédiatement réintégrés au stock et journalisés.`
            : ''
        }
        confirmLabel="Annuler la vente"
        loading={submitting}
      />
    </div>
  );
}
