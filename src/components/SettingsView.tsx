import React, { useState } from 'react';
import { Globe, Save } from 'lucide-react';
import type { CurrencyCode, UserProfile } from '../types';
import { CURRENCY_LABELS } from '../lib/format';
import { CURRENCIES, profileSchema } from '../lib/validation';
import type { ProfileInput } from '../lib/firestoreService';

interface SettingsViewProps {
  profile: UserProfile | null;
  onSave: (data: ProfileInput) => Promise<void>;
}

export function SettingsView({ profile, onSave }: SettingsViewProps) {
  const [businessName, setBusinessName] = useState(profile?.businessName ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>(profile?.currency ?? 'EUR');
  const [taxRate, setTaxRate] = useState(String(profile?.taxRate ?? 20));
  const [defaultLowStockThreshold, setDefaultLowStockThreshold] = useState(
    String(profile?.defaultLowStockThreshold ?? 5),
  );
  const [address, setAddress] = useState(profile?.address ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [businessEmail, setBusinessEmail] = useState(profile?.businessEmail ?? '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const parsed = profileSchema.safeParse({
      businessName,
      currency,
      taxRate,
      defaultLowStockThreshold,
      address,
      phone,
      businessEmail,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Vérifiez vos paramètres.');
      return;
    }
    setSubmitting(true);
    try {
      await onSave(parsed.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la mise à jour.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Informations de l’entreprise
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ces informations figurent sur vos factures imprimables et définissent vos valeurs par défaut.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nom de l’entreprise *
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Devise principale
            </label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            >
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {CURRENCY_LABELS[code]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              TVA par défaut (%)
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

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Seuil d’alerte stock par défaut
            </label>
            <input
              type="number"
              min="0"
              max="100000"
              value={defaultLowStockThreshold}
              onChange={(e) => setDefaultLowStockThreshold(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Téléphone commercial
            </label>
            <input
              type="tel"
              maxLength={40}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              E-mail de contact (factures)
            </label>
            <input
              type="email"
              maxLength={160}
              value={businessEmail}
              onChange={(e) => setBusinessEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Adresse du siège / magasin
            </label>
            <input
              type="text"
              maxLength={240}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#1E3A5F] focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex justify-end pt-4 border-t border-slate-100">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            {submitting ? 'Enregistrement…' : 'Enregistrer les paramètres'}
          </button>
        </div>
      </form>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-slate-900">
          <Globe className="w-4 h-4 text-[#1E3A5F]" aria-hidden="true" />
          <h2 className="text-sm font-semibold">
            Publication HTTPS &amp; adresse personnalisée
          </h2>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Cette application est configurée pour le déploiement Cloud Run intégré à
          Google AI Studio avec accès HTTPS public, en-têtes de sécurité et détection
          automatique de l’URL d’origine (aucune URL codée en dur).
        </p>
        <div className="pt-2 text-xs">
          <p className="text-slate-500">Origine active actuelle</p>
          <p className="font-mono text-slate-900 mt-0.5 truncate">
            {currentOrigin || '—'}
          </p>
        </div>
        <p className="text-[11px] text-slate-500 pt-1">
          L’adresse publique HTTPS est configurable directement depuis le panneau
          Publier sans aucune modification du code.
        </p>
      </section>
    </div>
  );
}
