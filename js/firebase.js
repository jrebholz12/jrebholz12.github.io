// The one place the site connects to Firebase. Every other file imports from here.
// The web config below is meant to be public; access is controlled by Firestore security rules.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyBnAzn18yGCVuWLUCx3KVC9Sf656MicZ38',
  authDomain: 'rebzlist.firebaseapp.com',
  projectId: 'rebzlist',
  storageBucket: 'rebzlist.firebasestorage.app',
  messagingSenderId: '319668133045',
  appId: '1:319668133045:web:bf7bc4fc3d1781db75f2fc',
  measurementId: 'G-48186NQYRC',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Keeps a copy of your data in the browser, shared across open tabs, so pages load fast
// and still show something if the connection drops.
export const db = initializeFirestore(app, {
  // Skip empty (undefined) values instead of refusing the whole save.
  ignoreUndefinedProperties: true,
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
