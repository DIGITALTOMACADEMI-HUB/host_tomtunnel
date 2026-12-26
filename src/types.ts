import type { Timestamp } from 'firebase/firestore';

export type CurrencyCode = 'EUR' | 'USD' | 'GBP' | 'CAD' | 'CHF' | 'XOF' | 'XAF' | 'MAD';
export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'mobile';
export type SaleStatus = 'completed' | 'cancelled';
export type MovementType = 'in' | 'out' | 'adjustment' | 'sale';

export type AppTab =
  | 'dashboard'
  | 'products'
  | 'movements'
  | 'sales'
  | 'categories'
  | 'suppliers'
  | 'settings';

export interface UserProfile {
  ownerId: string;
  businessName: string;
  currency: CurrencyCode;
  taxRate: number;
  defaultLowStockThreshold: number;
  address?: string;
  phone?: string;
  businessEmail?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Category {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Supplier {
  id: string;
  ownerId: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Product {
  id: string;
  ownerId: string;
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
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface StockMovement {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  productSku: string;
  type: MovementType;
  quantity: number;
  previousStock: number;
  newStock: number;
  unitCost: number;
  reason: string;
  reference: string;
  createdAt: Timestamp;
}

export interface Sale {
  id: string;
  ownerId: string;
  invoiceNumber: string;
  customerName: string;
  customerContact: string;
  paymentMethod: PaymentMethod;
  status: SaleStatus;
  subtotal: number;
  discount: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  totalCost: number;
  itemCount: number;
  notes: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface SaleItem {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  productSku: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
  createdAt: Timestamp;
}

export interface SaleCartItem {
  productId: string;
  quantity: number;
  unitPrice: number;
}
