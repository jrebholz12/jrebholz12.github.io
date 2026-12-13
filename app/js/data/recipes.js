// Recipe cards: one Firestore document each, at users/{uid}/recipes/{recipeId}.
//
// Recipe shape:
// {
//   title, cuisine, source, sourceUrl, photoUrl, notes,   // text
//   photoPath,                                            // Storage file of an uploaded photo, or ''
//   servings,                                             // number or null
//   ingredients: [{ amountText, amount, unit, name }],    // see lib/quantity.js
//   directions: ['Preheat the oven…', …],                  // the steps, in order (cards made before Dec 2026 have none)
//   importedFrom,                                          // the website's name, if filled in from a link (else '')
//   createdAt, updatedAt                                  // Firestore timestamps
//   addedBy, editedBy: { uid, name }                      // who, for "Added by Mom" in a family box
// }
//
// Deleted cards wait 30 days at users/{uid}/trash/{recipeId} (same fields plus deletedAt, deletedBy)
// so they can be restored.

import { PHOTO_PATH } from './photos.js';
import { stamp } from './me.js';
import { db } from '../firebase.js';
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, deleteDoc, runTransaction,
  serverTimestamp, Timestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { parseAmount } from '../lib/quantity.js';
import { normalizeUnit } from '../lib/units.js';
import { getLegacyRecipes } from './legacy.js';
import { SAMPLE_RECIPES } from './samples.js';

const recipesOf = (uid) => collection(db, 'users', uid, 'recipes');
const trashOf = (uid) => collection(db, 'users', uid, 'trash');
export const KEEP_DELETED_DAYS = 30;

/** All of an account's recipes, A to Z by title. Each has its `id`. */
export async function listRecipes(uid) {
  const snap = await getDocs(recipesOf(uid));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}

export async function getRecipe(uid, id) {
  const snap = await getDoc(doc(recipesOf(uid), id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/** Saves a recipe. Without an `id` it's created; returns the id either way. */
export async function saveRecipe(uid, recipe) {
  const data = cleanRecipe(recipe);
  const by = await stamp();
  const who = by ? { editedBy: by } : {};
  if (recipe.id) {
    // Editing a sample card makes it one of your own, so it loses its "Sample" label.
    await setDoc(doc(recipesOf(uid), recipe.id), { ...data, ...who, sample: false, updatedAt: serverTimestamp() }, { merge: true });
    return recipe.id;
  }
  const ref = await addDoc(recipesOf(uid), {
    ...data, ...who, ...(by ? { addedBy: by } : {}), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/** Adds the three example cards, marked as samples. They can be edited or deleted like any card. */
export async function addSampleRecipes(uid) {
  const now = Date.now();
  await Promise.all(SAMPLE_RECIPES.map((r, i) => {
    const created = Timestamp.fromMillis(now - (SAMPLE_RECIPES.length - i) * 1000);
    return addDoc(recipesOf(uid), { ...cleanRecipe(r), sample: true, createdAt: created, updatedAt: created });
  }));
  return SAMPLE_RECIPES.length;
}

/** Moves a card to Recently deleted, where it can be restored for 30 days. */
export async function deleteRecipe(uid, id) {
  const snap = await getDoc(doc(recipesOf(uid), id));
  if (!snap.exists()) return;
  const by = await stamp();
  await setDoc(doc(trashOf(uid), id), { ...snap.data(), deletedAt: serverTimestamp(), deletedBy: by || null });
  await deleteDoc(doc(recipesOf(uid), id));
}

/** Recently deleted cards, newest first. */
export async function listDeleted(uid) {
  const snap = await getDocs(trashOf(uid));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.deletedAt?.toMillis?.() ?? 0) - (a.deletedAt?.toMillis?.() ?? 0));
}

/** Puts a deleted card back, as it was. Its old share link stays off. */
export async function restoreRecipe(uid, id) {
  const snap = await getDoc(doc(trashOf(uid), id));
  if (!snap.exists()) return null;
  const { deletedAt, deletedBy, ...card } = snap.data();
  await setDoc(doc(recipesOf(uid), id), { ...card, shareId: '', updatedAt: serverTimestamp() });
  await deleteDoc(doc(trashOf(uid), id));
  return id;
}

/** Clears cards deleted more than 30 days ago. Returns them, so their photos can be removed too. */
export async function clearOldDeleted(uid) {
  const cutoff = Date.now() - KEEP_DELETED_DAYS * 24 * 60 * 60 * 1000;
  const old = (await listDeleted(uid)).filter((r) => (r.deletedAt?.toMillis?.() ?? Date.now()) < cutoff);
  await Promise.all(old.map((r) => deleteDoc(doc(trashOf(uid), r.id))));
  return old;
}

/** Keeps only the fields we store, trimmed, with amounts and units tidied. */
export function cleanRecipe(recipe) {
  const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
  const servings = parseInt(recipe.servings, 10);
  return {
    title: text(recipe.title, 120),
    cuisine: text(recipe.cuisine, 60),
    source: text(recipe.source, 120),
    sourceUrl: safeUrl(recipe.sourceUrl),
    photoUrl: safeUrl(recipe.photoUrl),
    // Set only for photos uploaded to RebzList, so the file can be removed when it's replaced.
    photoPath: safeUrl(recipe.photoUrl) && PHOTO_PATH.test(recipe.photoPath || '') ? recipe.photoPath : '',
    directions: directionLines(recipe.directions),
    notes: text(recipe.notes, 5000),
    importedFrom: text(recipe.importedFrom, 120),
    servings: Number.isFinite(servings) && servings > 0 ? servings : null,
    ingredients: (recipe.ingredients || [])
      .map((ing) => {
        const { amount, amountText } = parseAmount(ing.amountText);
        return { amountText, amount, unit: normalizeUnit(ing.unit), name: text(ing.name, 120) };
      })
      .filter((ing) => ing.name),
  };
}

/**
 * Steps from the editor's text box (one per line) or a saved list. Blank lines are dropped,
 * and typed numbering ("1.", "2)", "Step 3:") or bullets are removed, since steps are numbered for you.
 */
export function directionLines(value) {
  const lines = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/);
  return lines
    .map((line) => String(line ?? '')
      .replace(/^\s*(?:step\s*)?\d{1,2}(?:[.)](?!\d)|\s*:|\s+-\s)\s*/i, '')
      .replace(/^\s*[-*•]\s+/, '')
      .trim()
      .slice(0, 1000))
    .filter(Boolean)
    .slice(0, 60);
}

/** Only web addresses (http/https) are kept, so a stored link can never run code. */
export function safeUrl(value) {
  const t = String(value ?? '').trim();
  if (!t) return '';
  try {
    const url = new URL(t);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

// ---------- Copying recipes from the old site ----------

/**
 * The first time an account opens the new site, copies each old recipe into its own card.
 * The old list is only read, never changed. A marker on the profile stops it running twice.
 * Returns how many recipes were copied (0 if already done or nothing to copy).
 */
export async function copyLegacyRecipesOnce(uid) {
  const profileRef = doc(db, 'users', uid);
  const first = await getDoc(profileRef);
  if (first.exists() && first.data().v2CopiedAt) return 0;

  const old = (await getLegacyRecipes(uid)).filter((r) => r && String(r.title ?? '').trim());
  const now = Date.now();

  // A transaction makes this all-or-nothing, and stops two open tabs from copying twice.
  return runTransaction(db, async (tx) => {
    const profile = await tx.get(profileRef);
    if (profile.exists() && profile.data().v2CopiedAt) return 0;
    old.forEach((r, i) => {
      // Keep the old order (oldest first) by spacing creation times a second apart.
      const created = Timestamp.fromMillis(now - (old.length - i) * 1000);
      tx.set(doc(recipesOf(uid)), { ...fromLegacy(r), createdAt: created, updatedAt: created });
    });
    tx.set(profileRef, { v2CopiedAt: serverTimestamp() }, { merge: true });
    return old.length;
  });
}

function fromLegacy(r) {
  const looksLikeUrl = /^https?:\/\//i.test(String(r.website ?? '').trim());
  return cleanRecipe({
    title: titleCase(r.title),
    cuisine: titleCase(r.cuisine),
    source: looksLikeUrl ? '' : titleCase(r.website),
    sourceUrl: looksLikeUrl ? r.website : '',
    photoUrl: r.picture,
    notes: r.notes,
    servings: r.servings,
    ingredients: (r.ingredients || []).map((i) => ({
      amountText: String(i.quantity ?? ''),
      unit: String(i.unit ?? ''),
      name: String(i.ingredient ?? ''),
    })),
  });
}

// The old site saved everything in lower case.
function titleCase(value) {
  return String(value ?? '').trim().replace(/(^|[\s\-/(])([a-z])/g, (_, before, c) => before + c.toUpperCase());
}
