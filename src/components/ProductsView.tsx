import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Download,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  Category,
  CurrencyCode,
  Product,
  StockMovement,
  Supplier,
} from '../types';
import {
  MOVEMENT_LABELS,
  downloadCsv,
  formatDateTime,
  formatMoney,
  formatNumber,
  getStockHealth,
} from '../lib/format';
import { productSchema } from '../lib/validation';
import { Modal } from './Modal';
import { ConfirmDialog } from './ConfirmDialog';

interface ProductsViewProps {
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  movements: StockMovement[];
  currency: CurrencyCode;
  defaultLowStockThreshold: number;
  loading: boolean;
  externalCreateSignal: number;
  onCreateProduct: (data: {
    name: string;
    sku: string;
    description: string;
    categoryId: string;
    supplierId: string;
    unit: string;
    purchasePrice: number;
    salePrice: number;
    quantity: number;
    minStock: number;
  }) => Promise<void>;
  onUpdateProduct: (
    id: string,
    data: {
      name: string;
      sku: string;
      description: string;
      categoryId: string;
      supplierId: string;
      unit: string;
      purchasePrice: number;
      salePrice: number;
      minStock: number;
    },
  ) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
  onQuickMovement: (product: Product) => void;
}

type HealthFilter = 'all' | 'ok' | 'low' | 'out';

interface ProductFormState {
  name: string;
  sku: string;
  description: string;
  categoryId: string;
  supplierId: string;
  unit: string;
  purchasePrice: string;
  salePrice: string;
  quantity: string;
  minStock: string;
}

export function ProductsView({
  products,
  categories,
  suppliers,
  movements,
  currency,
  defaultLowStockThreshold,
  loading,
  externalCreateSignal,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onQuickMovement,
}: ProductsViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [sortBy, setSortBy] = useState<'name' | 'stock_asc' | 'value_desc' | 'price_desc'>('name');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [viewing, setViewing] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [lastSignal, setLastSignal] = useState(externalCreateSignal);

  const emptyForm = (): ProductFormState => ({
    name: '',
    sku: '',
    description: '',
    categoryId: '',
    supplierId: '',
    unit: 'unité',
    purchasePrice: '0',
    salePrice: '0',
    quantity: '0',
    minStock: String(defaultLowStockThreshold ?? 5),
  });

  const [form, setForm] = useState<ProductFormState>(emptyForm);

  // Sync external "Ajouter un produit" trigger without cascading effects
  if (externalCreateSignal !== lastSignal) {
    setLastSignal(externalCreateSignal);
    setEditing(null);
    setFormError('');
    setForm(emptyForm());
    setFormOpen(true);
  }

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const supplierMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.name])),
    [suppliers],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (categoryFilter !== 'all') {
        if (categoryFilter === 'none' ? p.categoryId !== '' : p.categoryId !== categoryFilter) {
          return false;
        }
      }
      if (healthFilter !== 'all' && getStockHealth(p) !== healthFilter) {
        return false;
      }
      if (q) {
        const hay = `${p.name} ${p.sku} ${p.description} ${categoryMap.get(p.categoryId) ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'stock_asc') return a.quantity - b.quantity;
      if (sortBy === 'value_desc')
        return b.quantity * b.purchasePrice - a.quantity * a.purchasePrice;
      if (sortBy === 'price_desc') return b.salePrice - a.salePrice;
      return a.name.localeCompare(b.name, 'fr');
    });
  }, [products, search, categoryFilter, healthFilter, sortBy, categoryMap]);

  const productMovements = useMemo(() => {
    if (!viewing) return [];
    return movements.filter((m) => m.productId === viewing.id).slice(0, 12);
  }, [movements, viewing]);

  function openCreate() {
    setEditing(null);
    setFormError('');
    setForm(emptyForm());
    setFormOpen(true);
  }

  function openEdit(product: Product) {
    setEditing(product);
    setFormError('');
    setForm({
      name: product.name,
      sku: product.sku,
      description: product.description,
      categoryId: product.categoryId,
      supplierId: product.supplierId,
      unit: product.unit,
      purchasePrice: String(product.purchasePrice),
      salePrice: String(product.salePrice),
      quantity: String(product.quantity),
      minStock: String(product.minStock),
    });
    setFormOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    const parsed = productSchema.safeParse(form);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Vérifiez les champs saisis.');
      return;
    }

    // Check duplicate SKU within client catalog
    const normalizedSku = parsed.data.sku.toLowerCase();
    const conflict = products.find(
      (p) => p.sku.toLowerCase() === normalizedSku && p.id !== editing?.id,
    );
    if (conflict) {
      setFormError(`La référence SKU « ${parsed.data.sku} » est déjà utilisée.`);
      return;
    }

    setSubmitting(true);
    try {
      if (editing) {
        const { quantity: _ignored, ...updateData } = parsed.data;
        await onUpdateProduct(editing.id, updateData);
      } else {
        await onCreateProduct(parsed.data);
      }
      setFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleting) return;
    setSubmitting(true);
    try {
      await onDeleteProduct(deleting.id);
      if (viewing?.id === deleting.id) setViewing(null);
      setDeleting(null);
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `spectrezones-produits-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'SKU',
        'Nom',
        'Catégorie',
        'Fournisseur',
        'Unité',
        'Quantité',
        'Seuil alerte',
        'Prix achat',
        'Prix vente',
        'Valeur stock',
      ],
      filtered.map((p) => [
        p.sku,
        p.name,
        categoryMap.get(p.categoryId) ?? 'Sans catégorie',
        supplierMap.get(p.supplierId) ?? 'Aucun',
        p.unit,
        p.quantity,
        p.minStock,
        p.purchasePrice,
        p.salePrice,
        Number((p.quantity * p.purchasePrice).toFixed(2)),
      ]),
    );
  }

  const healthCounts = useMemo(() => {
    let ok = 0;
    let low = 0;
    let out = 0;
    for (const p of products) {
      const h = getStockHealth(p);
      if (h === 'ok') ok += 1;
      else if (h === 'low') low += 1;
      else out += 1;
    }
    return { all: products.length, ok, low, out };
  }, [products]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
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
              placeholder="Rechercher par nom, SKU…"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrer par catégorie"
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
          >
            <option value="all">Toutes les catégories</option>
            <option value="none">Sans catégorie</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Trier les produits"
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
          >
            <option value="name">Trier : Nom (A-Z)</option>
            <option value="stock_asc">Trier : Stock croissant</option>
            <option value="value_desc">Trier : Valeur stock</option>
            <option value="price_desc">Trier : Prix de vente</option>
          </select>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Exporter CSV
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Nouveau produit
          </button>
        </div>
      </div>

      {/* Health Segmented Filter */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit overflow-x-auto max-w-full">
        {(
          [
            ['all', `Tous (${healthCounts.all})`],
            ['ok', `En stock (${healthCounts.ok})`],
            ['low', `Stock faible (${healthCounts.low})`],
            ['out', `Rupture (${healthCounts.out})`],
          ] as [HealthFilter, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setHealthFilter(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              healthFilter === key
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3 animate-pulse">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">
              Aucun produit trouvé
            </p>
            <p className="text-xs text-slate-500 mb-5">
              {products.length === 0
                ? 'Commencez par ajouter votre premier article au catalogue.'
                : 'Modifiez vos filtres ou votre recherche pour voir davantage de résultats.'}
            </p>
            {products.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Ajouter un produit
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="text-left px-5 py-3">Produit</th>
                  <th className="text-left px-3 py-3">Catégorie</th>
                  <th className="text-right px-3 py-3">Prix achat</th>
                  <th className="text-right px-3 py-3">Prix vente</th>
                  <th className="text-right px-3 py-3">Stock</th>
                  <th className="text-left px-3 py-3">État</th>
                  <th className="text-right px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => {
                  const health = getStockHealth(p);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3">
                        <button
                          type="button"
                          onClick={() => setViewing(p)}
                          className="text-left group cursor-pointer"
                        >
                          <div className="font-medium text-slate-900 group-hover:text-[#1E3A5F]">
                            {p.name}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            {p.sku} · {supplierMap.get(p.supplierId) || 'Sans fournisseur'}
                          </div>
                        </button>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {categoryMap.get(p.categoryId) || 'Sans catégorie'}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatMoney(p.purchasePrice, currency)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatMoney(p.salePrice, currency)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatNumber(p.quantity)}{' '}
                        <span className="text-xs text-slate-400 font-sans">
                          {p.unit}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            health === 'out'
                              ? 'text-red-700'
                              : health === 'low'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {health === 'out'
                            ? 'Rupture'
                            : health === 'low'
                              ? 'Stock faible'
                              : 'En stock'}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onQuickMovement(p)}
                            title="Mouvement de stock"
                            aria-label={`Mouvement de stock pour ${p.name}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-[#1E3A5F] hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <ArrowUpDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewing(p)}
                            title="Consulter"
                            aria-label={`Consulter ${p.name}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            title="Modifier"
                            aria-label={`Modifier ${p.name}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleting(p)}
                            title="Supprimer"
                            aria-label={`Supprimer ${p.name}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Modifier le produit' : 'Ajouter un produit'}
        subtitle={
          editing
            ? `Référence ${editing.sku} · Ajustez les quantités depuis l’onglet Mouvements`
            : 'Le stock initial sera automatiquement journalisé.'
        }
        size="lg"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nom du produit *
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex. Clavier mécanique sans fil"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Référence SKU *
              </label>
              <input
                type="text"
                required
                maxLength={64}
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                placeholder="Ex. PRD-001"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Unité *
              </label>
              <input
                type="text"
                required
                maxLength={30}
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                placeholder="unité, kg, boîte, litre…"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Catégorie
              </label>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              >
                <option value="">Sans catégorie</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Fournisseur
              </label>
              <select
                value={form.supplierId}
                onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              >
                <option value="">Aucun fournisseur</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Prix d’achat HT ({currency}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.purchasePrice}
                onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Prix de vente HT ({currency}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.salePrice}
                onChange={(e) => setForm({ ...form, salePrice: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>

            {!editing && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Stock initial *
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
                />
              </div>
            )}

            <div className={editing ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Seuil d’alerte de stock *
              </label>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={form.minStock}
                onChange={(e) => setForm({ ...form, minStock: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Description
              </label>
              <textarea
                rows={3}
                maxLength={600}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Caractéristiques, conditionnement, emplacement en rayonnage…"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none resize-none"
              />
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
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting
                ? 'Enregistrement…'
                : editing
                  ? 'Enregistrer les modifications'
                  : 'Créer le produit'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Product Detail Consultation Modal */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing?.name ?? 'Fiche produit'}
        subtitle={viewing ? `SKU ${viewing.sku}` : undefined}
        size="lg"
      >
        {viewing && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-100">
              <div>
                <p className="text-xs text-slate-500">Stock actuel</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatNumber(viewing.quantity)} {viewing.unit}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Seuil d’alerte</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatNumber(viewing.minStock)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Prix d’achat HT</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatMoney(viewing.purchasePrice, currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Prix de vente HT</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatMoney(viewing.salePrice, currency)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Catégorie</p>
                <p className="text-slate-900 mt-0.5">
                  {categoryMap.get(viewing.categoryId) || 'Sans catégorie'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Fournisseur</p>
                <p className="text-slate-900 mt-0.5">
                  {supplierMap.get(viewing.supplierId) || 'Aucun fournisseur'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Marge unitaire brute</p>
                <p className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatMoney(viewing.salePrice - viewing.purchasePrice, currency)}
                  {viewing.salePrice > 0
                    ? ` (${(((viewing.salePrice - viewing.purchasePrice) / viewing.salePrice) * 100).toFixed(1)} %)`
                    : ''}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Valeur en stock (achat)</p>
                <p className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatMoney(viewing.quantity * viewing.purchasePrice, currency)}
                </p>
              </div>
            </div>

            {viewing.description && (
              <div>
                <p className="text-xs text-slate-500 mb-1">Description</p>
                <p className="text-sm text-slate-700 leading-relaxed">
                  {viewing.description}
                </p>
              </div>
            )}

            <div className="pt-4 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-900 mb-3">
                Derniers mouvements sur ce produit
              </h3>
              {productMovements.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Aucun mouvement enregistré pour cet article.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="text-left py-2">Date</th>
                        <th className="text-left py-2">Type</th>
                        <th className="text-right py-2">Quantité</th>
                        <th className="text-right py-2">Stock résultant</th>
                        <th className="text-left pl-4 py-2">Motif</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {productMovements.map((m) => (
                        <tr key={m.id}>
                          <td className="py-2 text-slate-600 whitespace-nowrap">
                            {formatDateTime(m.createdAt)}
                          </td>
                          <td className="py-2 font-medium text-slate-800 whitespace-nowrap">
                            {MOVEMENT_LABELS[m.type]}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {m.type === 'in'
                              ? `+${formatNumber(m.quantity)}`
                              : m.type === 'out' || m.type === 'sale'
                                ? `-${formatNumber(m.quantity)}`
                                : formatNumber(m.quantity)}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatNumber(m.newStock)}
                          </td>
                          <td className="py-2 pl-4 text-slate-600 truncate max-w-[180px]">
                            {m.reason}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleting(viewing)}
                className="text-sm font-medium text-red-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Supprimer ce produit
              </button>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const target = viewing;
                    setViewing(null);
                    onQuickMovement(target);
                  }}
                  className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Mouvement de stock
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = viewing;
                    setViewing(null);
                    openEdit(target);
                  }}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Modifier
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleConfirmDelete}
        title="Supprimer le produit"
        message={
          deleting
            ? `Voulez-vous vraiment supprimer « ${deleting.name} » (${deleting.sku}) ? L’historique des mouvements passés et des ventes déjà enregistrées restera conservé.`
            : ''
        }
        confirmLabel="Supprimer"
        loading={submitting}
      />
    </div>
  );
}
