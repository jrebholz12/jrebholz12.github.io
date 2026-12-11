// The grocery list and the settings it uses.
//
// users/{uid}/groceryLists/current  = { items, recipes, signature, updatedAt }
// users/{uid}/settings/sections     = { overrides: { "<ingredient key>": "<section id>" } }
// users/{uid}/settings/staples      = { keys: ["salt", "olive oil", ...] }   // "always on hand"
// users/{uid}/settings/aliases      = { map: { "parmesan cheese": "parmesan" } } // "combine with"

import { db } from '../firebase.js';
import {
  doc, getDoc, setDoc, serverTimestamp, arrayUnion, arrayRemove, deleteField,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const listRef = (uid) => doc(db, 'users', uid, 'groceryLists', 'current');
const sectionsRef = (uid) => doc(db, 'users', uid, 'settings', 'sections');
const staplesRef = (uid) => doc(db, 'users', uid, 'settings', 'staples');
const aliasesRef = (uid) => doc(db, 'users', uid, 'settings', 'aliases');

export async function getList(uid) {
  const snap = await getDoc(listRef(uid));
  return snap.exists() ? snap.data() : null;
}

export function saveList(uid, list) {
  return setDoc(listRef(uid), { ...list, updatedAt: serverTimestamp() });
}

/** { overrides, staples } for building the list. */
export async function getListSettings(uid) {
  const [sections, staples, aliases] = await Promise.all([
    getDoc(sectionsRef(uid)), getDoc(staplesRef(uid)), getDoc(aliasesRef(uid)),
  ]);
  return {
    overrides: (sections.exists() && sections.data().overrides) || {},
    staples: (staples.exists() && staples.data().keys) || [],
    aliases: (aliases.exists() && aliases.data().map) || {},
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

/** Saves "combine these" choices: { fromKey: toKey } to add, { fromKey: null } to separate again. */
export function saveAliases(uid, changes) {
  const map = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v ?? deleteField()]));
  return setDoc(aliasesRef(uid), { map }, { merge: true });
}
