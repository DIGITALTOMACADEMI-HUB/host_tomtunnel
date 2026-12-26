# Spécification de Sécurité — SpectreZones

## 1. Invariants de Données (Architecture Multi-Tenant Strict)
1. **Isolation stricte par propriétaire (`userId`)** : Toutes les données métier (profil, catégories, fournisseurs, produits, mouvements de stock, ventes et lignes de vente) sont stockées sous `/users/{userId}/...`. Seul l'utilisateur authentifié avec `request.auth.uid == userId` et `request.auth.token.email_verified == true` peut y accéder.
2. **Intégrité des identifiants** : Chaque ID de document (`userId`, `categoryId`, `supplierId`, `productId`, `movementId`, `saleId`, `itemId`) doit respecter `^[a-zA-Z0-9_\-]+$` et mesurer au plus 128 caractères.
3. **Zéro champ fantôme (`hasOnly`)** : Toutes les créations exigent exactement les clés déclarées dans `firebase-blueprint.json` ; toutes les mises à jour restreignent les clés modifiées avec `affectedKeys().hasOnly(...)`.
4. **Horodatage serveur** : `createdAt` et `updatedAt` doivent valoir `request.time`. `createdAt` et `ownerId` sont strictement immuables après création.
5. **Journal de stock immuable** : Les documents `stockMovements` ne peuvent ni être modifiés ni être supprimés par le client (seule la création liée à un produit existant est autorisée).
6. **Verrouillage d'état terminal sur les ventes** : Une vente créée à l'état `completed` ne peut passer qu'à `cancelled` une seule fois. Aucune mise à jour n'est autorisée après annulation.
7. **Sous-collection pour les lignes de vente** : Aucune liste illimitée d'articles dans un document `sales` ; chaque ligne est stockée sous `/users/{userId}/sales/{saleId}/items/{itemId}` avec vérification d'existence de la vente parente.
8. **Protection PII** : Les adresses, emails et téléphones de l'entreprise et des fournisseurs sont strictement réservés au propriétaire (`isOwner(userId)`). Aucune lecture publique ou transversale entre comptes.

## 2. Les 12 Payloads Malveillants ("Dirty Dozen")
1. **Usurpation d'identité à la création** : `ownerId: "autre_utilisateur"` dans `/users/alice/products/p1`.
2. **Email non vérifié** : Utilisateur authentifié avec `email_verified: false` tentant de créer un produit.
3. **Accès croisé** : `bob` tentant `get` ou `list` sur `/users/alice/suppliers`.
4. **Champ fantôme (Shadow Update)** : Création ou mise à jour d'un produit contenant `isAdmin: true` ou `extra: "hack"`.
5. **Falsification d'horodatage** : `createdAt: "2020-01-01T00:00:00Z"` au lieu de `request.time`.
6. **Modification d'un champ immortel** : Changement de `ownerId` ou `createdAt` lors d'un `update` sur `/users/alice/products/p1`.
7. **Stock ou prix négatif** : `quantity: -5` ou `salePrice: -10` sur un produit.
8. **Empoisonnement d'ID / chaîne géante** : `productId` de 200 caractères ou `name` de 5000 caractères.
9. **Mouvement orphelin** : Création dans `stockMovements` pointant vers un `productId` inexistant.
10. **Altération d'historique** : Tentative de `update` ou `delete` sur `/users/alice/stockMovements/m1`.
11. **Contournement d'état terminal** : Tentative de repasser une vente `cancelled` vers `completed` ou de modifier son `total`.
12. **Ligne de vente orpheline** : Création dans `/users/alice/sales/s_inexistant/items/i1` ou suppression d'une ligne de vente.

## 3. Suite de Tests
Voir `/firestore.rules.test.ts`.
