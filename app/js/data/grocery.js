// The grocery list and the settings it uses.
//
// users/{uid}/groceryLists/current  = { items, recipes, signature, updatedAt }
// users/{uid}/settings/sections     = { overrides: { "<ingredient key>": "<section id>" } }
// users/{uid}/settings/staples      = { keys: ["salt", "olive oil", ...] }   // "always on hand"

import { db } from '../firebase.js';
import {
  doc, getDoc, setDoc, serverTimestamp, arrayUnion, arrayRemove, onSnapshot,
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

export function saveList(uid, list) {
  const rev = Math.random().toString(36).slice(2, 12);
  mySaves.add(rev);
  return setDoc(listRef(uid), { ...list, rev, updatedAt: serverTimestamp() });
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
