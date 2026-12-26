import React, { useMemo, useState } from 'react';
import { Download, Plus, Search } from 'lucide-react';
import type {
  CurrencyCode,
  MovementType,
  Product,
  StockMovement,
} from '../types';
import {
  MOVEMENT_LABELS,
  downloadCsv,
  formatDateTime,
  formatMoney,
  formatNumber,
} from '../lib/format';
import { stockMovementSchema } from '../lib/validation';
import { Modal } from './Modal';

interface MovementsViewProps {
  products: Product[];
  movements: StockMovement[];
  currency: CurrencyCode;
  loading: boolean;
  presetProduct: Product | null;
  onClearPreset: () => void;
  onRecordMovement: (input: {
    productId: string;
    type: 'in' | 'out' | 'adjustment';
    quantity: number;
    unitCost: number;
    reason: string;
    reference: string;
  }) => Promise<void>;
}

export function MovementsView({
  products,
  movements,
  currency,
  loading,
  presetProduct,
  onClearPreset,
  onRecordMovement,
}: MovementsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | MovementType>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [productId, setProductId] = useState('');
  const [type, setType] = useState<'in' | 'out' | 'adjustment'>('in');
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [reason, setReason] = useState('Réapprovisionnement fournisseur');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [handledPresetId, setHandledPresetId] = useState<string | null>(null);

  if (presetProduct && presetProduct.id !== handledPresetId) {
    setHandledPresetId(presetProduct.id);
    setProductId(presetProduct.id);
    setType('in');
    setQuantity('10');
    setUnitCost(String(presetProduct.purchasePrice));
    setReason('Réapprovisionnement');
    setReference('');
    setError('');
    setModalOpen(true);
  }

  function openNew() {
    const first = products[0];
    setProductId(first?.id ?? '');
    setType('in');
    setQuantity('1');
    setUnitCost(String(first?.purchasePrice ?? 0));
    setReason('Réapprovisionnement fournisseur');
    setReference('');
    setError('');
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setHandledPresetId(null);
    onClearPreset();
  }

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? null,
    [products, productId],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movements.filter((m) => {
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (q) {
        const hay = `${m.productName} ${m.productSku} ${m.reason} ${m.reference}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [movements, search, typeFilter]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const parsed = stockMovementSchema.safeParse({
      productId,
      type,
      quantity,
      unitCost,
      reason,
      reference,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Vérifiez les champs saisis.');
      return;
    }

    setSubmitting(true);
    try {
      await onRecordMovement(parsed.data);
      closeModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du mouvement.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `spectrezones-mouvements-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Date',
        'Type',
        'Produit',
        'SKU',
        'Quantité',
        'Stock avant',
        'Stock après',
        'Coût unitaire',
        'Référence',
        'Motif',
      ],
      filtered.map((m) => [
        formatDateTime(m.createdAt),
        MOVEMENT_LABELS[m.type],
        m.productName,
        m.productSku,
        m.quantity,
        m.previousStock,
        m.newStock,
        m.unitCost,
        m.reference,
        m.reason,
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
              placeholder="Rechercher produit, SKU, référence…"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['all', 'Tous'],
                ['in', 'Entrées'],
                ['out', 'Sorties'],
                ['sale', 'Ventes'],
                ['adjustment', 'Ajustements'],
              ] as ['all' | MovementType, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTypeFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  typeFilter === key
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
            onClick={openNew}
            disabled={products.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Nouveau mouvement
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
              Aucun mouvement enregistré
            </p>
            <p className="text-xs text-slate-500">
              Les entrées, sorties, ventes et ajustements d’inventaire apparaîtront ici de manière immuable.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="text-left px-5 py-3">Date</th>
                  <th className="text-left px-3 py-3">Type</th>
                  <th className="text-left px-3 py-3">Produit</th>
                  <th className="text-right px-3 py-3">Variation</th>
                  <th className="text-right px-3 py-3">Avant → Après</th>
                  <th className="text-right px-3 py-3">Coût unit.</th>
                  <th className="text-left px-5 py-3">Motif / Référence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3 text-xs text-slate-600 whitespace-nowrap">
                      {formatDateTime(m.createdAt)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          m.type === 'in'
                            ? 'text-emerald-700'
                            : m.type === 'out'
                              ? 'text-amber-700'
                              : m.type === 'sale'
                                ? 'text-[#1E3A5F]'
                                : 'text-slate-700'
                        }`}
                      >
                        {MOVEMENT_LABELS[m.type]}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-slate-900">
                        {m.productName}
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        {m.productSku}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                      {m.type === 'in' ? (
                        <span className="text-emerald-700">+{formatNumber(m.quantity)}</span>
                      ) : m.type === 'out' || m.type === 'sale' ? (
                        <span className="text-red-700">-{formatNumber(m.quantity)}</span>
                      ) : (
                        <span className="text-slate-700">±{formatNumber(m.quantity)}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatNumber(m.previousStock)} →{' '}
                      <span className="font-semibold text-slate-900">
                        {formatNumber(m.newStock)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatMoney(m.unitCost, currency)}
                    </td>
                    <td className="px-5 py-3">
                      <div className="text-slate-800 truncate max-w-[220px]">
                        {m.reason}
                      </div>
                      {m.reference && (
                        <div className="text-xs font-mono text-slate-500">
                          Réf. {m.reference}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={closeModal}
        title="Enregistrer un mouvement de stock"
        subtitle="La quantité du produit sera mise à jour de façon atomique."
        size="md"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Type de mouvement *
            </label>
            <div className="grid grid-cols-3 gap-2 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['in', 'Entrée', 'Réapprovisionnement fournisseur'],
                  ['out', 'Sortie', 'Perte, casse ou usage interne'],
                  ['adjustment', 'Ajustement', 'Comptage inventaire physique'],
                ] as const
              ).map(([val, label, defaultReason]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setType(val);
                    setReason(defaultReason);
                    if (val === 'adjustment' && selectedProduct) {
                      setQuantity(String(selectedProduct.quantity));
                    }
                  }}
                  className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    type === val
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Produit concerné *
            </label>
            <select
              required
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                const p = products.find((item) => item.id === e.target.value);
                if (p) {
                  setUnitCost(String(p.purchasePrice));
                  if (type === 'adjustment') setQuantity(String(p.quantity));
                }
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}) — {formatNumber(p.quantity)} {p.unit}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {type === 'adjustment' ? 'Nouveau stock compté *' : 'Quantité *'}
              </label>
              <input
                type="number"
                step="any"
                min={type === 'adjustment' ? '0' : '0.01'}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
              {selectedProduct && (
                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  Actuel : {formatNumber(selectedProduct.quantity)} {selectedProduct.unit}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Coût unitaire HT ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Motif *
            </label>
            <input
              type="text"
              required
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Référence (bon de livraison, n° lot…)
            </label>
            <input
              type="text"
              maxLength={80}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Optionnel"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Validation…' : 'Valider le mouvement'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
