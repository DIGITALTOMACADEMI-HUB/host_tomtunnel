import type { Timestamp } from 'firebase/firestore';
import type { CurrencyCode, MovementType, PaymentMethod, Product } from '../types';

export const CURRENCY_LABELS: Record<CurrencyCode, string> = {
  EUR: 'EUR (€) — Euro',
  USD: 'USD ($) — Dollar US',
  GBP: 'GBP (£) — Livre sterling',
  CAD: 'CAD ($ CA) — Dollar canadien',
  CHF: 'CHF — Franc suisse',
  XOF: 'XOF (FCFA) — Franc CFA (UEMOA)',
  XAF: 'XAF (FCFA) — Franc CFA (CEMAC)',
  MAD: 'MAD (DH) — Dirham marocain',
};

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Espèces',
  card: 'Carte bancaire',
  transfer: 'Virement',
  mobile: 'Paiement mobile',
};

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  in: 'Entrée',
  out: 'Sortie',
  adjustment: 'Ajustement',
  sale: 'Vente',
};

export function formatMoney(amount: number, currency: CurrencyCode = 'EUR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'XOF' || currency === 'XAF' ? 0 : 2,
    }).format(safe);
  } catch {
    return `${safe.toFixed(2)} ${currency}`;
  }
}

export function formatNumber(value: number, maxDecimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: maxDecimals,
  }).format(safe);
}

export function toDate(ts: Timestamp | Date | string | null | undefined): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return ts;
  if (typeof ts === 'string') {
    const parsed = new Date(ts);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof ts === 'object' && 'toDate' in ts && typeof ts.toDate === 'function') {
    return ts.toDate();
  }
  return null;
}

export function formatDateTime(ts: Timestamp | Date | string | null | undefined): string {
  const date = toDate(ts);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatShortDate(ts: Timestamp | Date | string | null | undefined): string {
  const date = toDate(ts);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
  }).format(date);
}

export type StockHealth = 'out' | 'low' | 'ok';

export function getStockHealth(product: Pick<Product, 'quantity' | 'minStock'>): StockHealth {
  if (product.quantity <= 0) return 'out';
  if (product.quantity <= product.minStock) return 'low';
  return 'ok';
}

export function generateId(prefix = 'id'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}-${random}`;
}

export function generateInvoiceNumber(): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `FAC-${y}${m}${d}-${rand}`;
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  // Guard against spreadsheet formula injection
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[;"\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
) {
  const bom = '\uFEFF';
  const lines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((row) => row.map(escapeCsvCell).join(';')),
  ];
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
