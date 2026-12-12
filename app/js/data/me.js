// The signed-in person's own name, shown as "Added by Mom" on recipe cards in a family box.
// Stored on their own profile, users/{uid}.myName, and copied into the family box's member list.

import { auth, db } from '../firebase.js';
import { doc, getDoc, setDoc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

let cached = null; // { uid, promise }

export function myName() {
  const user = auth.currentUser;
  if (!user) return Promise.resolve('');
  if (cached?.uid !== user.uid) {
    const promise = getDoc(doc(db, 'users', user.uid))
      .then((snap) => (snap.exists() && snap.data().myName) || '')
      .catch(() => '');
    cached = { uid: user.uid, promise };
  }
  return cached.promise;
}

/** Saves the name; in a family box it also updates how the others see you in the member list. */
export async function saveMyName(name, boxUid) {
  const user = auth.currentUser;
  if (!user) return;
  const clean = String(name ?? '').trim().slice(0, 40);
  await setDoc(doc(db, 'users', user.uid), { myName: clean }, { merge: true });
  cached = { uid: user.uid, promise: Promise.resolve(clean) };
  if (boxUid) {
    try {
      await updateDoc(doc(db, 'households', boxUid), { [`memberInfo.${user.uid}.name`]: clean });
    } catch { /* not in a family box */ }
  }
}

/** Who's making a change: { uid, name }. Falls back to the start of the email address. */
export async function stamp() {
  const user = auth.currentUser;
  if (!user) return null;
  const name = (await myName()) || String(user.email || '').split('@')[0];
  return { uid: user.uid, name };
}
