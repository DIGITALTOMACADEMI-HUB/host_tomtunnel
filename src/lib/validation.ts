import { z } from 'zod';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const SKU_PATTERN = /^[a-zA-Z0-9_.\-/]+$/;
export const INVOICE_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'CAD',
  'CHF',
  'XOF',
  'XAF',
  'MAD',
] as const;

export const PAYMENT_METHODS = ['cash', 'card', 'transfer', 'mobile'] as const;

export const categorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Le nom de la catégorie est requis.')
    .max(80, '80 caractères maximum.'),
  description: z.string().trim().max(240, '240 caractères maximum.'),
});

export const supplierSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'La raison sociale est requise.')
    .max(120, '120 caractères maximum.'),
  contactName: z.string().trim().max(100, '100 caractères maximum.'),
  email: z
    .string()
    .trim()
    .max(160, '160 caractères maximum.')
    .refine(
      (val) => val === '' || z.string().email().safeParse(val).success,
      'Adresse e-mail invalide.',
    ),
  phone: z.string().trim().max(40, '40 caractères maximum.'),
  address: z.string().trim().max(240, '240 caractères maximum.'),
  notes: z.string().trim().max(500, '500 caractères maximum.'),
});

export const productSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Le nom du produit est requis.')
    .max(140, '140 caractères maximum.'),
  sku: z
    .string()
    .trim()
    .min(1, 'La référence SKU est requise.')
    .max(64, '64 caractères maximum.')
    .regex(
      SKU_PATTERN,
      'Caractères autorisés : lettres, chiffres, tirets, points, slashes et underscores.',
    ),
  description: z.string().trim().max(600, '600 caractères maximum.'),
  categoryId: z.string().trim().max(128),
  supplierId: z.string().trim().max(128),
  unit: z
    .string()
    .trim()
    .min(1, "L'unité est requise.")
    .max(30, '30 caractères maximum.'),
  purchasePrice: z.coerce
    .number()
    .finite()
    .min(0, "Le prix d'achat doit être positif ou nul.")
    .max(100000000, 'Montant trop élevé.'),
  salePrice: z.coerce
    .number()
    .finite()
    .min(0, 'Le prix de vente doit être positif ou nul.')
    .max(100000000, 'Montant trop élevé.'),
  quantity: z.coerce
    .number()
    .finite()
    .min(0, 'La quantité doit être positive ou nulle.')
    .max(100000000, 'Quantité trop élevée.'),
  minStock: z.coerce
    .number()
    .finite()
    .min(0, "Le seuil d'alerte doit être positif ou nul.")
    .max(100000000, 'Seuil trop élevé.'),
});

export const stockMovementSchema = z.object({
  productId: z.string().trim().min(1, 'Sélectionnez un produit.').max(128),
  type: z.enum(['in', 'out', 'adjustment']),
  quantity: z.coerce
    .number()
    .finite()
    .min(0, 'La quantité ne peut pas être négative.')
    .max(100000000, 'Quantité trop élevée.'),
  unitCost: z.coerce
    .number()
    .finite()
    .min(0, 'Le coût unitaire doit être positif ou nul.')
    .max(100000000, 'Montant trop élevé.'),
  reason: z
    .string()
    .trim()
    .min(1, 'Indiquez le motif du mouvement.')
    .max(200, '200 caractères maximum.'),
  reference: z.string().trim().max(80, '80 caractères maximum.'),
});

export const saleSchema = z.object({
  customerName: z.string().trim().max(140, '140 caractères maximum.'),
  customerContact: z.string().trim().max(140, '140 caractères maximum.'),
  paymentMethod: z.enum(PAYMENT_METHODS),
  discount: z.coerce
    .number()
    .finite()
    .min(0, 'La remise doit être positive ou nulle.')
    .max(1000000000, 'Remise trop élevée.'),
  taxRate: z.coerce
    .number()
    .finite()
    .min(0, 'La TVA doit être entre 0 et 100 %.')
    .max(100, 'La TVA doit être entre 0 et 100 %.'),
  notes: z.string().trim().max(400, '400 caractères maximum.'),
});

export const profileSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(1, "Le nom de l'entreprise est requis.")
    .max(120, '120 caractères maximum.'),
  currency: z.enum(CURRENCIES),
  taxRate: z.coerce
    .number()
    .finite()
    .min(0, 'Taux invalide.')
    .max(100, 'Maximum 100 %.'),
  defaultLowStockThreshold: z.coerce
    .number()
    .finite()
    .min(0, 'Valeur invalide.')
    .max(100000, 'Maximum 100 000.'),
  address: z.string().trim().max(240, '240 caractères maximum.'),
  phone: z.string().trim().max(40, '40 caractères maximum.'),
  businessEmail: z
    .string()
    .trim()
    .max(160, '160 caractères maximum.')
    .refine(
      (val) => val === '' || z.string().email().safeParse(val).success,
      'Adresse e-mail invalide.',
    ),
});
