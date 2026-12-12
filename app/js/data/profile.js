// The account's profile: users/{uid}. Today it holds the family name.

import { db } from '../firebase.js';
import { doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

/** Returns { familyName } for the account. Reads the old site's `lastName` field too. */
export async function getProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  const data = snap.exists() ? snap.data() : {};
  return { familyName: (data.familyName ?? data.lastName ?? '').trim() };
}

/** Saves the family name. Also writes `lastName` so the old site keeps showing it. */
export function saveFamilyName(uid, name) {
  const clean = name.trim().slice(0, 60);
  return setDoc(doc(db, 'users', uid), { familyName: clean, lastName: clean }, { merge: true });
}
