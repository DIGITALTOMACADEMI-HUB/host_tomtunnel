import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  ArrowLeftRight,
  Boxes,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  Settings,
  ShoppingBag,
  Tag,
  Truck,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signOutUser,
} from './lib/firebase';
import {
  cancelSale,
  createCategory,
  createProduct,
  createSale,
  createSupplier,
  deleteCategory,
  deleteProduct,
  deleteSupplier,
  ensureUserProfile,
  getSaleItems,
  recordStockMovement,
  seedStarterWorkspace,
  updateCategory,
  updateProduct,
  updateSupplier,
  updateUserProfile,
} from './lib/firestoreService';
import { toDate, getStockHealth } from './lib/format';
import type {
  AppTab,
  Category,
  Product,
  Sale,
  StockMovement,
  Supplier,
  UserProfile,
} from './types';
import { AuthScreen } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DashboardView } from './components/DashboardView';
import { ProductsView } from './components/ProductsView';
import { MovementsView } from './components/MovementsView';
import { SalesView } from './components/SalesView';
import { CategoriesView } from './components/CategoriesView';
import { SuppliersView } from './components/SuppliersView';
import { SettingsView } from './components/SettingsView';
import { ToastContainer, type ToastMessage } from './components/Toast';

const NAV_ITEMS: { id: AppTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
  { id: 'products', label: 'Produits', icon: Package },
  { id: 'movements', label: 'Mouvements', icon: ArrowLeftRight },
  { id: 'sales', label: 'Ventes', icon: ShoppingBag },
  { id: 'categories', label: 'Catégories', icon: Tag },
  { id: 'suppliers', label: 'Fournisseurs', icon: Truck },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

const TAB_TITLES: Record<AppTab, string> = {
  dashboard: 'Tableau de bord',
  products: 'Catalogue produits',
  movements: 'Entrées & sorties de stock',
  sales: 'Ventes et facturation',
  categories: 'Catégories',
  suppliers: 'Fournisseurs',
  settings: 'Paramètres',
};

function sortByCreatedDesc<T extends { createdAt: unknown }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const da = toDate(a.createdAt as Parameters<typeof toDate>[0])?.getTime() ?? 0;
    const db = toDate(b.createdAt as Parameters<typeof toDate>[0])?.getTime() ?? 0;
    return db - da;
  });
}

function WorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const [productCreateSignal, setProductCreateSignal] = useState(0);
  const [saleCreateSignal, setSaleCreateSignal] = useState(0);
  const [presetMovementProduct, setPresetMovementProduct] = useState<Product | null>(
    null,
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  function pushToast(type: 'success' | 'error', text: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }

  function dismissToast(id: string) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setProfile(null);
        setCategories([]);
        setSuppliers([]);
        setProducts([]);
        setMovements([]);
        setSales([]);
        setDataLoading(false);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !uid || !user) return;
    let active = true;
    setDataLoading(true);

    ensureUserProfile(uid, user.displayName || 'Mon Entreprise', user.email || '')
      .then((prof) => {
        if (active) setProfile(prof);
      })
      .catch((err) => {
        console.error(err);
      });

    let loadedCount = 0;
    const markLoaded = () => {
      loadedCount += 1;
      if (active && loadedCount >= 5) {
        setDataLoading(false);
      }
    };

    const unsubCats = onSnapshot(
      query(
        collection(db, `users/${uid}/categories`),
        where('ownerId', '==', uid),
        limit(200),
      ),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Category);
        rows.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        setCategories(rows);
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/categories`),
    );

    const unsubSups = onSnapshot(
      query(
        collection(db, `users/${uid}/suppliers`),
        where('ownerId', '==', uid),
        limit(200),
      ),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Supplier);
        rows.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        setSuppliers(rows);
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/suppliers`),
    );

    const unsubProds = onSnapshot(
      query(
        collection(db, `users/${uid}/products`),
        where('ownerId', '==', uid),
        limit(500),
      ),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Product);
        rows.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        setProducts(rows);
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/products`),
    );

    const unsubMovs = onSnapshot(
      query(
        collection(db, `users/${uid}/stockMovements`),
        where('ownerId', '==', uid),
        limit(250),
      ),
      (snap) => {
        const rows = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as StockMovement,
        );
        setMovements(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/stockMovements`),
    );

    const unsubSales = onSnapshot(
      query(
        collection(db, `users/${uid}/sales`),
        where('ownerId', '==', uid),
        limit(250),
      ),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Sale);
        setSales(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/sales`),
    );

    return () => {
      active = false;
      unsubCats();
      unsubSups();
      unsubProds();
      unsubMovs();
      unsubSales();
    };
  }, [authReady, uid, user]);

  const alertCount = useMemo(
    () => products.filter((p) => getStockHealth(p) !== 'ok').length,
    [products],
  );

  const currency = profile?.currency ?? 'EUR';

  function navigateTo(tab: AppTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  function triggerNewProduct() {
    setActiveTab('products');
    setMobileMenuOpen(false);
    setProductCreateSignal((n) => n + 1);
  }

  function triggerNewSale() {
    setActiveTab('sales');
    setMobileMenuOpen(false);
    setSaleCreateSignal((n) => n + 1);
  }

  function triggerQuickMovement(product: Product) {
    setPresetMovementProduct(product);
    setActiveTab('movements');
    setMobileMenuOpen(false);
  }

  async function handleSeedStarter() {
    if (!uid) return;
    setSeeding(true);
    try {
      await seedStarterWorkspace(uid);
      pushToast('success', 'Jeu d’exemples ajouté à votre catalogue.');
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Impossible de charger les exemples.',
      );
    } finally {
      setSeeding(false);
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <div className="w-5 h-5 border-2 border-slate-300 border-t-[#1E3A5F] rounded-full animate-spin" />
          <span>Chargement de SpectreZones…</span>
        </div>
      </div>
    );
  }

  if (!user || !uid) {
    return <AuthScreen />;
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => navigateTo('dashboard')}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="w-8 h-8 rounded-lg bg-[#1E3A5F] text-white flex items-center justify-center shrink-0">
            <Boxes className="w-4 h-4" aria-hidden="true" />
          </div>
          <span className="text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            SpectreZones
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Fermer le menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#EEF3F8] text-[#1E3A5F]'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                {item.label}
              </span>
              {item.id === 'products' && alertCount > 0 && (
                <span className="text-xs font-mono tabular-nums text-amber-700 font-semibold">
                  {alertCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 shrink-0 space-y-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 truncate">
            {profile?.businessName || user.displayName || 'Mon Entreprise'}
          </p>
          <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          Déconnexion
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Ouvrir le menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100 shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0 text-sm">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">
                {profile?.businessName || 'SpectreZones'}
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeTab === 'dashboard' && (
              <button
                type="button"
                onClick={triggerNewSale}
                disabled={products.filter((p) => p.quantity > 0).length === 0}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Nouvelle vente
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              products={products}
              categories={categories}
              sales={sales}
              currency={currency}
              loading={dataLoading}
              onNavigate={navigateTo}
              onOpenNewProduct={triggerNewProduct}
              onOpenNewSale={triggerNewSale}
              onQuickRestock={triggerQuickMovement}
              onSeedStarter={handleSeedStarter}
              seeding={seeding}
            />
          )}

          {activeTab === 'products' && (
            <ProductsView
              products={products}
              categories={categories}
              suppliers={suppliers}
              movements={movements}
              currency={currency}
              defaultLowStockThreshold={profile?.defaultLowStockThreshold ?? 5}
              loading={dataLoading}
              externalCreateSignal={productCreateSignal}
              onCreateProduct={async (data) => {
                await createProduct(uid, data);
                pushToast('success', `Produit « ${data.name} » ajouté.`);
              }}
              onUpdateProduct={async (id, data) => {
                await updateProduct(uid, id, data);
                pushToast('success', 'Produit mis à jour.');
              }}
              onDeleteProduct={async (id) => {
                await deleteProduct(uid, id);
                pushToast('success', 'Produit supprimé.');
              }}
              onQuickMovement={triggerQuickMovement}
            />
          )}

          {activeTab === 'movements' && (
            <MovementsView
              products={products}
              movements={movements}
              currency={currency}
              loading={dataLoading}
              presetProduct={presetMovementProduct}
              onClearPreset={() => setPresetMovementProduct(null)}
              onRecordMovement={async (input) => {
                await recordStockMovement(uid, input);
                pushToast('success', 'Mouvement de stock enregistré.');
              }}
            />
          )}

          {activeTab === 'sales' && (
            <SalesView
              products={products}
              sales={sales}
              profile={profile}
              currency={currency}
              loading={dataLoading}
              externalCreateSignal={saleCreateSignal}
              onCreateSale={async (input) => {
                const res = await createSale(uid, input);
                pushToast(
                  'success',
                  `Vente ${res?.invoiceNumber ?? ''} validée et stock mis à jour.`,
                );
                return res;
              }}
              onLoadSaleItems={(saleId) => getSaleItems(uid, saleId)}
              onCancelSale={async (saleId, invoiceNumber) => {
                await cancelSale(uid, saleId, invoiceNumber);
                pushToast(
                  'success',
                  `Vente ${invoiceNumber} annulée et stock réintégré.`,
                );
              }}
            />
          )}

          {activeTab === 'categories' && (
            <CategoriesView
              categories={categories}
              products={products}
              loading={dataLoading}
              onCreate={async (input) => {
                await createCategory(uid, input);
                pushToast('success', `Catégorie « ${input.name} » créée.`);
              }}
              onUpdate={async (id, input) => {
                await updateCategory(uid, id, input);
                pushToast('success', 'Catégorie mise à jour.');
              }}
              onDelete={async (id) => {
                await deleteCategory(uid, id);
                pushToast('success', 'Catégorie supprimée.');
              }}
            />
          )}

          {activeTab === 'suppliers' && (
            <SuppliersView
              suppliers={suppliers}
              products={products}
              loading={dataLoading}
              onCreate={async (input) => {
                await createSupplier(uid, input);
                pushToast('success', `Fournisseur « ${input.name} » ajouté.`);
              }}
              onUpdate={async (id, input) => {
                await updateSupplier(uid, id, input);
                pushToast('success', 'Fournisseur mis à jour.');
              }}
              onDelete={async (id) => {
                await deleteSupplier(uid, id);
                pushToast('success', 'Fournisseur supprimé.');
              }}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              key={profile?.updatedAt ? String(toDate(profile.updatedAt)?.getTime()) : 'init'}
              profile={profile}
              onSave={async (data) => {
                await updateUserProfile(uid, data);
                setProfile((prev) => (prev ? { ...prev, ...data } : prev));
                pushToast('success', 'Paramètres de l’entreprise enregistrés.');
              }}
            />
          )}
        </main>
      </div>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
