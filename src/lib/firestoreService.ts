import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { generateId, generateInvoiceNumber } from './format';
import type {
  CurrencyCode,
  PaymentMethod,
  Product,
  SaleCartItem,
  SaleItem,
  UserProfile,
} from '../types';

export interface ProfileInput {
  businessName: string;
  currency: CurrencyCode;
  taxRate: number;
  defaultLowStockThreshold: number;
  address: string;
  phone: string;
  businessEmail: string;
}

export async function ensureUserProfile(
  uid: string,
  defaultName: string,
  email: string,
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const ref = doc(db, path);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const payload = {
      ownerId: uid,
      businessName: defaultName.slice(0, 120) || 'Mon Entreprise',
      currency: 'EUR' as CurrencyCode,
      taxRate: 20,
      defaultLowStockThreshold: 5,
      address: '',
      phone: '',
      businessEmail: email.slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    const created = await getDoc(ref);
    return created.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfile(uid: string, data: ProfileInput) {
  const path = `users/${uid}`;
  const ref = doc(db, path);
  try {
    await updateDoc(ref, {
      businessName: data.businessName.slice(0, 120),
      currency: data.currency,
      taxRate: data.taxRate,
      defaultLowStockThreshold: data.defaultLowStockThreshold,
      address: data.address.slice(0, 240),
      phone: data.phone.slice(0, 40),
      businessEmail: data.businessEmail.slice(0, 160),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createCategory(
  uid: string,
  input: { name: string; description: string },
) {
  const id = generateId('cat');
  const path = `users/${uid}/categories/${id}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name: input.name.slice(0, 80),
      description: input.description.slice(0, 240),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCategory(
  uid: string,
  id: string,
  input: { name: string; description: string },
) {
  const path = `users/${uid}/categories/${id}`;
  try {
    await updateDoc(doc(db, path), {
      name: input.name.slice(0, 80),
      description: input.description.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCategory(uid: string, id: string) {
  const catPath = `users/${uid}/categories/${id}`;
  try {
    const prodQuery = query(
      collection(db, `users/${uid}/products`),
      where('ownerId', '==', uid),
      where('categoryId', '==', id),
      limit(200),
    );
    const snap = await getDocs(prodQuery);
    const batch = writeBatch(db);
    snap.docs.forEach((pDoc) => {
      batch.update(pDoc.ref, {
        categoryId: '',
        updatedAt: serverTimestamp(),
      });
    });
    batch.delete(doc(db, catPath));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, catPath);
  }
}

export async function createSupplier(
  uid: string,
  input: {
    name: string;
    contactName: string;
    email: string;
    phone: string;
    address: string;
    notes: string;
  },
) {
  const id = generateId('sup');
  const path = `users/${uid}/suppliers/${id}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name: input.name.slice(0, 120),
      contactName: input.contactName.slice(0, 100),
      email: input.email.slice(0, 160),
      phone: input.phone.slice(0, 40),
      address: input.address.slice(0, 240),
      notes: input.notes.slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSupplier(
  uid: string,
  id: string,
  input: {
    name: string;
    contactName: string;
    email: string;
    phone: string;
    address: string;
    notes: string;
  },
) {
  const path = `users/${uid}/suppliers/${id}`;
  try {
    await updateDoc(doc(db, path), {
      name: input.name.slice(0, 120),
      contactName: input.contactName.slice(0, 100),
      email: input.email.slice(0, 160),
      phone: input.phone.slice(0, 40),
      address: input.address.slice(0, 240),
      notes: input.notes.slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSupplier(uid: string, id: string) {
  const supPath = `users/${uid}/suppliers/${id}`;
  try {
    const prodQuery = query(
      collection(db, `users/${uid}/products`),
      where('ownerId', '==', uid),
      where('supplierId', '==', id),
      limit(200),
    );
    const snap = await getDocs(prodQuery);
    const batch = writeBatch(db);
    snap.docs.forEach((pDoc) => {
      batch.update(pDoc.ref, {
        supplierId: '',
        updatedAt: serverTimestamp(),
      });
    });
    batch.delete(doc(db, supPath));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, supPath);
  }
}

export interface ProductInput {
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
}

export async function createProduct(uid: string, input: ProductInput) {
  const id = generateId('prd');
  const productPath = `users/${uid}/products/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, productPath), {
      ownerId: uid,
      name: input.name.slice(0, 140),
      sku: input.sku.slice(0, 64),
      description: input.description.slice(0, 600),
      categoryId: input.categoryId,
      supplierId: input.supplierId,
      unit: input.unit.slice(0, 30),
      purchasePrice: Number(input.purchasePrice),
      salePrice: Number(input.salePrice),
      quantity: Number(input.quantity),
      minStock: Number(input.minStock),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (input.quantity > 0) {
      const movId = generateId('mov');
      batch.set(doc(db, `users/${uid}/stockMovements/${movId}`), {
        ownerId: uid,
        productId: id,
        productName: input.name.slice(0, 140),
        productSku: input.sku.slice(0, 64),
        type: 'in',
        quantity: Number(input.quantity),
        previousStock: 0,
        newStock: Number(input.quantity),
        unitCost: Number(input.purchasePrice),
        reason: 'Stock initial à la création',
        reference: 'INIT',
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, productPath);
  }
}

export async function updateProduct(
  uid: string,
  id: string,
  input: Omit<ProductInput, 'quantity'>,
) {
  const path = `users/${uid}/products/${id}`;
  try {
    await updateDoc(doc(db, path), {
      name: input.name.slice(0, 140),
      sku: input.sku.slice(0, 64),
      description: input.description.slice(0, 600),
      categoryId: input.categoryId,
      supplierId: input.supplierId,
      unit: input.unit.slice(0, 30),
      purchasePrice: Number(input.purchasePrice),
      salePrice: Number(input.salePrice),
      minStock: Number(input.minStock),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProduct(uid: string, id: string) {
  const path = `users/${uid}/products/${id}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function recordStockMovement(
  uid: string,
  input: {
    productId: string;
    type: 'in' | 'out' | 'adjustment';
    quantity: number;
    unitCost: number;
    reason: string;
    reference: string;
  },
) {
  const productPath = `users/${uid}/products/${input.productId}`;
  const movId = generateId('mov');
  const movPath = `users/${uid}/stockMovements/${movId}`;

  try {
    await runTransaction(db, async (tx) => {
      const pRef = doc(db, productPath);
      const pSnap = await tx.get(pRef);
      if (!pSnap.exists()) {
        throw new Error('Produit introuvable.');
      }
      const product = pSnap.data() as Product;
      const previousStock = Number(product.quantity);
      let newStock = previousStock;
      let deltaQuantity = Number(input.quantity);

      if (input.type === 'in') {
        if (deltaQuantity <= 0) {
          throw new Error('La quantité entrante doit être supérieure à 0.');
        }
        newStock = Number((previousStock + deltaQuantity).toFixed(4));
      } else if (input.type === 'out') {
        if (deltaQuantity <= 0) {
          throw new Error('La quantité sortante doit être supérieure à 0.');
        }
        if (deltaQuantity > previousStock) {
          throw new Error(
            `Stock insuffisant (${previousStock} ${product.unit} disponible(s)).`,
          );
        }
        newStock = Number((previousStock - deltaQuantity).toFixed(4));
      } else {
        // adjustment: input.quantity represents the new counted stock
        newStock = Number(deltaQuantity.toFixed(4));
        const diff = Math.abs(newStock - previousStock);
        if (diff === 0) {
          throw new Error('Le nouveau stock est identique au stock actuel.');
        }
        deltaQuantity = Number(diff.toFixed(4));
      }

      tx.update(pRef, {
        quantity: newStock,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, movPath), {
        ownerId: uid,
        productId: input.productId,
        productName: product.name.slice(0, 140),
        productSku: product.sku.slice(0, 64),
        type: input.type,
        quantity: deltaQuantity,
        previousStock,
        newStock,
        unitCost: Number(input.unitCost),
        reason: input.reason.slice(0, 200),
        reference: input.reference.slice(0, 80),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, movPath);
  }
}

export async function createSale(
  uid: string,
  input: {
    customerName: string;
    customerContact: string;
    paymentMethod: PaymentMethod;
    discount: number;
    taxRate: number;
    notes: string;
    items: SaleCartItem[];
  },
) {
  if (input.items.length === 0) {
    throw new Error('Ajoutez au moins un produit à la vente.');
  }

  // Merge duplicate product rows to read/write cleanly once per product
  const merged = new Map<string, SaleCartItem>();
  for (const item of input.items) {
    if (item.quantity <= 0) {
      throw new Error('Les quantités doivent être supérieures à 0.');
    }
    const existing = merged.get(item.productId);
    if (existing) {
      existing.quantity += item.quantity;
      existing.unitPrice = item.unitPrice;
    } else {
      merged.set(item.productId, { ...item });
    }
  }
  const cartItems = Array.from(merged.values());

  const saleId = generateId('sal');
  const invoiceNumber = generateInvoiceNumber();
  const salePath = `users/${uid}/sales/${saleId}`;

  try {
    await runTransaction(db, async (tx) => {
      const productSnaps = [];
      for (const item of cartItems) {
        const pRef = doc(db, `users/${uid}/products/${item.productId}`);
        const snap = await tx.get(pRef);
        if (!snap.exists()) {
          throw new Error('Un produit sélectionné n’existe plus.');
        }
        productSnaps.push({ ref: pRef, data: snap.data() as Product, item });
      }

      let subtotal = 0;
      let totalCost = 0;
      let totalUnits = 0;

      for (const entry of productSnaps) {
        const available = Number(entry.data.quantity);
        if (entry.item.quantity > available) {
          throw new Error(
            `Stock insuffisant pour « ${entry.data.name} » (${available} disponible(s)).`,
          );
        }
        const lineTotal = Number((entry.item.quantity * entry.item.unitPrice).toFixed(2));
        subtotal += lineTotal;
        totalCost += entry.item.quantity * Number(entry.data.purchasePrice);
        totalUnits += entry.item.quantity;
      }

      subtotal = Number(subtotal.toFixed(2));
      totalCost = Number(totalCost.toFixed(2));
      const discount = Math.min(Number(input.discount.toFixed(2)), subtotal);
      const taxable = Math.max(0, subtotal - discount);
      const taxAmount = Number(((taxable * input.taxRate) / 100).toFixed(2));
      const total = Number((taxable + taxAmount).toFixed(2));

      tx.set(doc(db, salePath), {
        ownerId: uid,
        invoiceNumber,
        customerName: input.customerName.slice(0, 140),
        customerContact: input.customerContact.slice(0, 140),
        paymentMethod: input.paymentMethod,
        status: 'completed',
        subtotal,
        discount,
        taxRate: Number(input.taxRate),
        taxAmount,
        total,
        totalCost,
        itemCount: Number(totalUnits.toFixed(2)),
        notes: input.notes.slice(0, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const entry of productSnaps) {
        const previousStock = Number(entry.data.quantity);
        const newStock = Number((previousStock - entry.item.quantity).toFixed(4));
        const lineTotal = Number(
          (entry.item.quantity * entry.item.unitPrice).toFixed(2),
        );

        const itemId = generateId('itm');
        tx.set(doc(db, `${salePath}/items/${itemId}`), {
          ownerId: uid,
          productId: entry.item.productId,
          productName: entry.data.name.slice(0, 140),
          productSku: entry.data.sku.slice(0, 64),
          quantity: Number(entry.item.quantity),
          unitPrice: Number(entry.item.unitPrice),
          unitCost: Number(entry.data.purchasePrice),
          lineTotal,
          createdAt: serverTimestamp(),
        });

        tx.update(entry.ref, {
          quantity: newStock,
          updatedAt: serverTimestamp(),
        });

        const movId = generateId('mov');
        tx.set(doc(db, `users/${uid}/stockMovements/${movId}`), {
          ownerId: uid,
          productId: entry.item.productId,
          productName: entry.data.name.slice(0, 140),
          productSku: entry.data.sku.slice(0, 64),
          type: 'sale',
          quantity: Number(entry.item.quantity),
          previousStock,
          newStock,
          unitCost: Number(entry.data.purchasePrice),
          reason: input.customerName
            ? `Vente — ${input.customerName.slice(0, 120)}`
            : 'Vente comptoir',
          reference: invoiceNumber,
          createdAt: serverTimestamp(),
        });
      }
    });

    return { saleId, invoiceNumber };
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, salePath);
  }
}

export async function getSaleItems(uid: string, saleId: string): Promise<SaleItem[]> {
  const path = `users/${uid}/sales/${saleId}/items`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SaleItem);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function cancelSale(uid: string, saleId: string, invoiceNumber: string) {
  const salePath = `users/${uid}/sales/${saleId}`;
  try {
    const items = await getSaleItems(uid, saleId);
    await runTransaction(db, async (tx) => {
      const sRef = doc(db, salePath);
      const sSnap = await tx.get(sRef);
      if (!sSnap.exists()) {
        throw new Error('Vente introuvable.');
      }
      if (sSnap.data().status === 'cancelled') {
        throw new Error('Cette vente est déjà annulée.');
      }

      const productUpdates = [];
      for (const item of items) {
        const pRef = doc(db, `users/${uid}/products/${item.productId}`);
        const pSnap = await tx.get(pRef);
        if (pSnap.exists()) {
          productUpdates.push({ ref: pRef, data: pSnap.data() as Product, item });
        }
      }

      tx.update(sRef, {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });

      for (const entry of productUpdates) {
        const previousStock = Number(entry.data.quantity);
        const newStock = Number((previousStock + Number(entry.item.quantity)).toFixed(4));
        tx.update(entry.ref, {
          quantity: newStock,
          updatedAt: serverTimestamp(),
        });

        const movId = generateId('mov');
        tx.set(doc(db, `users/${uid}/stockMovements/${movId}`), {
          ownerId: uid,
          productId: entry.item.productId,
          productName: entry.data.name.slice(0, 140),
          productSku: entry.data.sku.slice(0, 64),
          type: 'in',
          quantity: Number(entry.item.quantity),
          previousStock,
          newStock,
          unitCost: Number(entry.item.unitCost),
          reason: `Annulation vente ${invoiceNumber}`,
          reference: invoiceNumber,
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, salePath);
  }
}

/**
 * Explicit user-triggered starter dataset (<= 10 documents total).
 * Never called automatically on mount or empty snapshot.
 */
export async function seedStarterWorkspace(uid: string) {
  const cat1 = generateId('cat');
  const cat2 = generateId('cat');
  const cat3 = generateId('cat');
  const sup1 = generateId('sup');
  const sup2 = generateId('sup');

  try {
    const batch = writeBatch(db);
    const categories = [
      { id: cat1, name: 'Informatique', description: 'Périphériques et accessoires de bureau' },
      { id: cat2, name: 'Papeterie', description: 'Fournitures quotidiennes et consommables' },
      { id: cat3, name: 'Éclairage', description: 'Lampes de travail et ampoules LED' },
    ];
    for (const c of categories) {
      batch.set(doc(db, `users/${uid}/categories/${c.id}`), {
        ownerId: uid,
        name: c.name,
        description: c.description,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const suppliers = [
      {
        id: sup1,
        name: 'Nordic Tech Distribution',
        contactName: 'Claire Moreau',
        email: 'commandes@nordictech.example',
        phone: '+33 1 42 00 11 22',
        address: '14 Rue de la République, 69002 Lyon',
        notes: 'Livraison 48h ouvrées',
      },
      {
        id: sup2,
        name: 'Maison Papetière de Loire',
        contactName: 'Antoine Lefèvre',
        email: 'contact@papeterie-loire.example',
        phone: '+33 2 40 18 55 00',
        address: '8 Avenue des Arts, 44000 Nantes',
        notes: 'Franco de port dès 300 €',
      },
    ];
    for (const s of suppliers) {
      batch.set(doc(db, `users/${uid}/suppliers/${s.id}`), {
        ownerId: uid,
        name: s.name,
        contactName: s.contactName,
        email: s.email,
        phone: s.phone,
        address: s.address,
        notes: s.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const products = [
      {
        name: 'Clavier mécanique sans fil',
        sku: 'INF-CLV-001',
        description: 'Format compact AZERTY, rétroéclairage blanc doux, autonomie 30 jours.',
        categoryId: cat1,
        supplierId: sup1,
        unit: 'unité',
        purchasePrice: 48,
        salePrice: 89,
        quantity: 18,
        minStock: 5,
      },
      {
        name: 'Souris ergonomique verticale',
        sku: 'INF-SR-002',
        description: 'Capteur optique 4000 DPI, connexion Bluetooth et USB-C.',
        categoryId: cat1,
        supplierId: sup1,
        unit: 'unité',
        purchasePrice: 24,
        salePrice: 49,
        quantity: 4,
        minStock: 6,
      },
      {
        name: 'Cahier relié A5 papier ivoire',
        sku: 'PAP-CAH-010',
        description: '192 pages pointillées, couverture rigide lin gris ardoise.',
        categoryId: cat2,
        supplierId: sup2,
        unit: 'unité',
        purchasePrice: 5.5,
        salePrice: 14,
        quantity: 42,
        minStock: 10,
      },
      {
        name: 'Ramette papier recyclé A4 80g',
        sku: 'PAP-RAM-014',
        description: '500 feuilles certifiées FSC, haute blancheur mate.',
        categoryId: cat2,
        supplierId: sup2,
        unit: 'ramette',
        purchasePrice: 3.8,
        salePrice: 7.5,
        quantity: 0,
        minStock: 12,
      },
      {
        name: 'Lampe de bureau articulée LED',
        sku: 'ECL-LMP-005',
        description: 'Bras en aluminium brossé, intensité et température réglables.',
        categoryId: cat3,
        supplierId: sup1,
        unit: 'unité',
        purchasePrice: 34,
        salePrice: 69,
        quantity: 9,
        minStock: 4,
      },
    ];
    for (const p of products) {
      const pid = generateId('prd');
      batch.set(doc(db, `users/${uid}/products/${pid}`), {
        ownerId: uid,
        ...p,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}
