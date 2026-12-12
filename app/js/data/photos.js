// Recipe photos: shrink a picture on the device, store it in Firebase Storage, delete it when it's replaced.
// Files live at users/{uid}/photos/{random}.jpg; storage rules only let the owner add or remove them.

import { app, auth } from '../firebase.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js';
const MAX_SIDE = 1600;   // pixels on the longest side: sharp on any screen, small to upload
const QUALITY = 0.82;    // JPEG quality: about 200–400 KB for a typical food photo
export const PHOTO_PATH = /^users\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+\.jpg$/;

// The Storage code is only fetched the first time someone adds a photo.
let sdkPromise;
function sdk() {
  sdkPromise ||= import(SDK).then((m) => ({ ...m, storage: m.getStorage(app) }));
  return sdkPromise;
}

/** True when a dragged or pasted item list holds a picture. */
export function findImageFile(files) {
  return [...(files || [])].find((f) => f.type.startsWith('image/')) || null;
}

/** Turns any picture the browser can open into a JPEG no bigger than 1600 px, upright. */
export async function shrinkPhoto(file) {
  const picture = await decode(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const width = Math.round(picture.width * scale);
  const height = Math.round(picture.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // see-through PNGs get a white background instead of black
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, width, height);
  picture.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  if (!blob) throw new PhotoError('That picture couldn’t be prepared. Try a different one.');
  return blob;
}

async function decode(file) {
  // createImageBitmap turns phone photos the right way up (from-image) and handles big files well.
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Older browsers: fall back to an <img>, which also respects photo orientation today.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch {
      throw new PhotoError('That picture type can’t be opened here. Try a JPEG or PNG photo.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Uploads a prepared JPEG to the signed-in person's own photo folder (in a family box, too).
 * Returns where it lives and the address used to show it.
 */
export async function uploadPhoto(blob) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new PhotoError('Sign in again, then add the photo.');
  const { storage, ref, uploadBytes, getDownloadURL } = await sdk();
  const id = (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replaceAll('-', '');
  const path = `users/${uid}/photos/${id}.jpg`;
  const fileRef = ref(storage, path);
  await uploadBytes(fileRef, blob, { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000' });
  return { path, url: await getDownloadURL(fileRef) };
}

/** Removes a stored photo. Quietly does nothing if it's already gone or isn't one of ours. */
export async function deletePhoto(path) {
  if (!path || !PHOTO_PATH.test(path)) return;
  try {
    const { storage, ref, deleteObject } = await sdk();
    await deleteObject(ref(storage, path));
  } catch (error) {
    if (error?.code !== 'storage/object-not-found') console.warn('Photo not deleted', path, error);
  }
}

export class PhotoError extends Error {}
