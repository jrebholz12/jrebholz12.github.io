// The grocery list and the settings it uses.
//
// users/{uid}/groceryLists/current  = { items, recipes, signature, updatedAt }
// users/{uid}/settings/sections     = { overrides: { "<ingredient key>": "<section id>" } }
// users/{uid}/settings/staples      = { keys: ["salt", "olive oil", ...] }   // "always on hand"

import { db } from '../firebase.js';
import {
  doc, getDoc, setDoc, serverTimestamp, arrayUnion, arrayRemove, onSnapshot, runTransaction,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const listRef = (uid) => doc(db, 'users', uid, 'groceryLists', 'current');
const sectionsRef = (uid) => doc(db, 'users', uid, 'settings', 'sections');
const staplesRef = (uid) => doc(db, 'users', uid, 'settings', 'staples');

export async function getList(uid) {
  const snap = await getDoc(listRef(uid));
  return snap.exists() ? snap.data() : null;
}

// Each save is tagged, so this device can tell its own changes from someone else's.
const mySaves = new Set();

/**
 * Saves the list. Two people can shop the same list: only what changed on this phone since it
 * last saw the list (`base`) is written over what's saved now, so a check-off made on another
 * phone a moment ago isn't undone. Returns the list as saved.
 */
export async function saveList(uid, list, base = null) {
  const rev = Math.random().toString(36).slice(2, 12);
  mySaves.add(rev);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(listRef(uid));
    const theirs = snap.exists() ? snap.data() : null;
    // A list rebuilt here from a new menu replaces the old one; otherwise merge the changes.
    const merged = theirs && base && list.signature === base.signature
      ? mergeLists(base, list, theirs)
      : { signature: list.signature, recipes: list.recipes, items: list.items };
    tx.set(listRef(uid), { ...merged, rev, updatedAt: serverTimestamp() });
    return merged;
  });
}

/**
 * Three-way merge of the grocery list. base: what this phone last saw; mine: this phone now;
 * theirs: what's saved now. For each item, a field changed here wins; everything else comes
 * from theirs. Items added here are kept, items taken off here are dropped.
 */
export function mergeLists(base, mine, theirs) {
  // If someone rebuilt the list from a new menu, theirs decides which items are on it; a change
  // made here (a check-off, say) still carries over to an item that's still there.
  const byId = (items) => new Map((items || []).map((i) => [i.id, i]));
  const b = byId(base.items);
  const m = byId(mine.items);
  const t = byId(theirs.items);
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const items = [];
  for (const [id, their] of t) {
    const before = b.get(id);
    const now = m.get(id);
    if (before && !now) continue; // taken off here
    if (!now) { items.push(their); continue; } // added on another phone
    const out = { ...their };
    for (const key of new Set([...Object.keys(now), ...Object.keys(before || {})])) {
      if (!before || !same(now[key], before[key])) out[key] = now[key];
    }
    items.push(out);
  }
  for (const [id, now] of m) if (!t.has(id) && !b.has(id)) items.push(now); // added here
  return { signature: theirs.signature, recipes: theirs.recipes || mine.recipes, items };
}

/** Calls back with the list whenever someone else (another phone, a family member) changes it. */
export function watchList(uid, onChange) {
  return onSnapshot(listRef(uid), (snap) => {
    if (!snap.exists()) return;
    const data = snap.data();
    if (mySaves.has(data.rev)) return;
    onChange(data);
  }, (error) => console.warn('Live list updates paused', error));
}

/** { overrides, staples } for building the list. */
export async function getListSettings(uid) {
  const [sections, staples] = await Promise.all([getDoc(sectionsRef(uid)), getDoc(staplesRef(uid))]);
  return {
    overrides: (sections.exists() && sections.data().overrides) || {},
    staples: (staples.exists() && staples.data().keys) || [],
  };
}

/** Remembers that this ingredient goes in this section, for every future list. */
export function saveSectionOverride(uid, key, section) {
  return setDoc(sectionsRef(uid), { overrides: { [key]: section } }, { merge: true });
}

/** Marks an ingredient as always on hand (or not). */
export function setStaple(uid, key, on) {
  return setDoc(staplesRef(uid), { keys: on ? arrayUnion(key) : arrayRemove(key) }, { merge: true });
}
