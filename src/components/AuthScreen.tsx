import { useState } from 'react';
import { Boxes, ShieldCheck } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';

const HERO_IMAGE = '/src/assets/images/spectrezones_warehouse_hero_1797718674837.jpg';

export function AuthScreen() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [imgError, setImgError] = useState(false);

  async function handleLogin() {
    setError('');
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Connexion annulée.');
      } else if (code === 'auth/popup-blocked') {
        setError(
          'La fenêtre de connexion a été bloquée par votre navigateur. Autorisez les pop-ups puis réessayez.',
        );
      } else {
        setError('Impossible de vous connecter pour le moment. Réessayez.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-[#1E3A5F] text-white flex items-center justify-center">
              <Boxes className="w-4 h-4" aria-hidden="true" />
            </div>
            <span className="text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              SpectreZones
            </span>
          </div>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#presentation" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              Présentation
            </a>
            <a href="#modules" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              Modules
            </a>
          </nav>
          <button
            type="button"
            onClick={() => void handleLogin()}
            disabled={loading}
            className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            {loading ? 'Connexion…' : 'Se connecter'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-12 lg:py-16">
        <section
          id="presentation"
          className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch"
        >
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#1E3A5F] mb-3">
              Gestion commerciale &amp; inventaire · Cloud HTTPS
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance] mb-5">
              Pilotez votre stock et vos ventes avec une rigueur absolue.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl mb-8">
              Centralisez votre catalogue produits, vos catégories, vos fournisseurs,
              chaque entrée ou sortie de stock et vos ventes dans un espace privé,
              synchronisé en temps réel et prêt pour la production.
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <button
                type="button"
                onClick={() => void handleLogin()}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
                  />
                </svg>
                {loading ? 'Ouverture de session…' : 'Continuer avec Google'}
              </button>
              <span className="text-xs text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                Données isolées par entreprise
              </span>
            </div>

            {error && (
              <p
                role="alert"
                className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 max-w-md"
              >
                {error}
              </p>
            )}
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-72 sm:h-96 lg:h-full min-h-[340px] rounded-xl overflow-hidden border border-slate-200 bg-slate-200">
              {!imgError ? (
                <img
                  src={HERO_IMAGE}
                  alt="Entrepôt organisé et rayonnages d'inventaire SpectreZones"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-8 text-center">
                  <Boxes className="w-10 h-10 text-[#1E3A5F] mb-3" aria-hidden="true" />
                  <p className="text-sm font-medium text-slate-700">
                    Espace inventaire SpectreZones
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        <section
          id="modules"
          className="mt-16 pt-12 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-8"
        >
          <div>
            <p className="text-xs font-mono text-slate-500 mb-2">01</p>
            <h2 className="text-base font-semibold text-slate-900 mb-1.5">
              Catalogue &amp; alertes de rupture
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Créez, consultez, modifiez et supprimez vos articles avec SKU, prix
              d’achat, prix de vente, marge et seuils d’alerte automatiques.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-slate-500 mb-2">02</p>
            <h2 className="text-base font-semibold text-slate-900 mb-1.5">
              Mouvements tracés &amp; atomiques
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Enregistrez chaque entrée fournisseur, sortie ou ajustement
              d’inventaire dans un journal immuable synchronisé avec vos quantités.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-slate-500 mb-2">03</p>
            <h2 className="text-base font-semibold text-slate-900 mb-1.5">
              Ventes, factures &amp; marges
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Validez vos paniers multi-articles avec remise, TVA, impression de
              facture et annulation sécurisée avec réintégration automatique en stock.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
