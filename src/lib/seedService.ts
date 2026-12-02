import {
  collection,
  doc,
  getCountFromServer,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { SEED_CATEGORIES, SEED_COUPONS, SEED_RESTAURANTS } from '../data/seedCatalog';

export async function isCatalogSeeded(): Promise<boolean> {
  try {
    const snap = await getCountFromServer(collection(db, 'restaurants'));
    return snap.data().count >= 20;
  } catch {
    return false;
  }
}

export async function seedCatalogToFirestore(ownerUid: string): Promise<{
  restaurantsSeeded: number;
  itemsSeeded: number;
}> {
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    for (const cat of SEED_CATEGORIES) {
      ops.push((batch) => {
        batch.set(doc(db, 'categories', cat.id), {
          ...cat,
        });
      });
    }

    for (const coupon of SEED_COUPONS) {
      ops.push((batch) => {
        batch.set(doc(db, 'coupons', coupon.id), {
          ...coupon,
          createdAt: serverTimestamp(),
        });
      });
    }

    let itemsCount = 0;
    for (const r of SEED_RESTAURANTS) {
      ops.push((batch) => {
        batch.set(doc(db, 'restaurants', r.id), {
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          categories: r.categories,
          description: r.description,
          imageUrl: r.imageUrl,
          rating: r.rating,
          reviewCount: r.reviewCount,
          deliveryTimeMins: r.deliveryTimeMins,
          deliveryFee: r.deliveryFee,
          minOrderAmount: r.minOrderAmount,
          isOpen: true,
          isVegOnly: r.isVegOnly,
          isDemo: true,
          city: r.city,
          area: r.area,
          ownerId: ownerUid,
          promoText: r.promoText,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      for (const item of r.items) {
        itemsCount += 1;
        ops.push((batch) => {
          batch.set(doc(db, 'food_items', item.id), {
            id: item.id,
            restaurantId: r.id,
            ownerId: ownerUid,
            name: item.name,
            description: item.description,
            price: item.price,
            isVeg: item.isVeg,
            category: item.category,
            imageUrl: item.imageUrl || r.imageUrl,
            isAvailable: true,
            isBestseller: Boolean(item.isBestseller),
            spiceLevel: item.spiceLevel,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
      }
    }

    // Commit in chunks of 400 operations (Firestore batch limit is 500)
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      const slice = ops.slice(i, i + 400);
      for (const fn of slice) fn(batch);
      await batch.commit();
    }

    return {
      restaurantsSeeded: SEED_RESTAURANTS.length,
      itemsSeeded: itemsCount,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'restaurants');
  }
}

export async function ensureRestaurantSeededInDb(restaurantId: string, uid: string): Promise<void> {
  const blueprint = SEED_RESTAURANTS.find((r) => r.id === restaurantId);
  if (!blueprint) return;
  try {
    const restRef = doc(db, 'restaurants', blueprint.id);
    const { getDoc, setDoc } = await import('firebase/firestore');
    const existing = await getDoc(restRef);
    if (!existing.exists()) {
      await setDoc(restRef, {
        id: blueprint.id,
        name: blueprint.name,
        cuisine: blueprint.cuisine,
        categories: blueprint.categories,
        description: blueprint.description,
        imageUrl: blueprint.imageUrl,
        rating: blueprint.rating,
        reviewCount: blueprint.reviewCount,
        deliveryTimeMins: blueprint.deliveryTimeMins,
        deliveryFee: blueprint.deliveryFee,
        minOrderAmount: blueprint.minOrderAmount,
        isOpen: true,
        isVegOnly: blueprint.isVegOnly,
        isDemo: true,
        city: blueprint.city,
        area: blueprint.area,
        ownerId: uid,
        promoText: blueprint.promoText,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const batch = writeBatch(db);
    let hasWrites = false;
    for (const item of blueprint.items) {
      const itemRef = doc(db, 'food_items', item.id);
      const itemSnap = await getDoc(itemRef);
      if (!itemSnap.exists()) {
        hasWrites = true;
        batch.set(itemRef, {
          id: item.id,
          restaurantId: blueprint.id,
          ownerId: existing.exists() ? String(existing.data()?.ownerId || uid) : uid,
          name: item.name,
          description: item.description,
          price: item.price,
          isVeg: item.isVeg,
          category: item.category,
          imageUrl: item.imageUrl || blueprint.imageUrl,
          isAvailable: true,
          isBestseller: Boolean(item.isBestseller),
          spiceLevel: item.spiceLevel,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    if (hasWrites) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}`);
  }
}

