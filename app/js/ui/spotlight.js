// Spotlight tips (M001): the page dims a little, one control stays bright, and a one-sentence bubble
// with "Got it" points at it. Each tip shows once per person, at most one message per visit, and never
// blocks anything: tapping anywhere closes it (tapping the bright control also does what it normally does).
//
// Seen tips: users/{uid}.notices.tips.{id} (per person). Measurement: the household's milestones,
// onboarding.tips.{id} { version, shownAt, action: 'tap' | 'close', actionAt }.

import { db } from '../firebase.js';
import { doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { markOnce } from '../data/milestones.js';

const VISIT_KEY = 'rebzlist.messageThisVisit';
let open = null;

/** True once any tip, guide or card has had this visit's one message. */
export function visitHasMessage() {
  try { return sessionStorage.getItem(VISIT_KEY) === '1'; } catch { return false; }
}
export function markVisitMessage() {
  try { sessionStorage.setItem(VISIT_KEY, '1'); } catch { /* private mode */ }
}

/** Counts a tip as seen without showing it (e.g. its sentence was already shown another way). */
export function markTipSeen(uid, id) {
  return setDoc(doc(db, 'users', uid), { notices: { tips: { [id]: new Date() } } }, { merge: true });
}

export async function tipSeen(uid, id) {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return !!snap.data()?.notices?.tips?.[id];
  } catch {
    return true; // can't tell: don't show
  }
}

/**
 * Shows the tip if this person hasn't seen it and this visit has had no other message.
 * { id, version, uid, box, target: Element, text, note?: string } → true when shown.
 */
export async function showTip({ id, version = '1', uid, box, target, text, note = '' }) {
  if (open || !target || visitHasMessage() || !target.isConnected) return false;
  if (await tipSeen(uid, id)) return false;
  if (open || visitHasMessage() || !target.offsetParent) return false; // something else got there first, or it's hidden
  markVisitMessage();
  setDoc(doc(db, 'users', uid), { notices: { tips: { [id]: new Date() } } }, { merge: true }).catch(() => {});
  markOnce(box, `onboarding.tips.${id}.shownAt`, { [`onboarding.tips.${id}.version`]: version }).catch(() => {});

  target.scrollIntoView({ block: 'center', behavior: 'instant' });
  const layer = document.createElement('div');
  layer.className = 'spotlight';
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-live', 'polite');
  layer.setAttribute('aria-label', 'Tip');
  const hole = document.createElement('div');
  hole.className = 'spotlight-hole';
  const bubble = document.createElement('div');
  bubble.className = 'spotlight-bubble';
  const p = document.createElement('p');
  p.textContent = text;
  bubble.append(p);
  if (note) {
    const small = document.createElement('p');
    small.className = note === 'Plus' ? 'plus-tag' : 'spotlight-note';
    small.textContent = note;
    bubble.append(small);
  }
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn-link spotlight-ok';
  ok.textContent = 'Got it';
  bubble.append(ok);
  layer.append(hole, bubble);
  document.body.append(layer);

  const place = () => {
    const r = target.getBoundingClientRect();
    const pad = 6;
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const below = r.bottom + 14 + bubble.offsetHeight < innerHeight;
    const left = Math.max(12, Math.min(r.left, innerWidth - bubble.offsetWidth - 12));
    Object.assign(bubble.style, { left: `${left}px`, top: below ? `${r.bottom + 14}px` : `${Math.max(12, r.top - 14 - bubble.offsetHeight)}px` });
    bubble.classList.toggle('above', !below);
  };
  place();
  const close = (action) => {
    if (!open) return;
    open = null;
    layer.remove();
    removeEventListener('resize', place);
    removeEventListener('scroll', place, true);
    removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onPointer, true);
    markOnce(box, `onboarding.tips.${id}.actionAt`, { [`onboarding.tips.${id}.action`]: action }).catch(() => {});
  };
  const onKey = (e) => { if (e.key === 'Escape') close('close'); };
  addEventListener('resize', place);
  addEventListener('scroll', place, true);
  addEventListener('keydown', onKey);
  // The dimmed layer lets every tap through: the tip just closes, and the tap does what it always does.
  const onPointer = (event) => {
    if (bubble.contains(event.target)) return; // "Got it" handles itself
    close(target.contains(event.target) ? 'tap' : 'close');
  };
  document.addEventListener('pointerdown', onPointer, true);
  ok.addEventListener('click', () => close('close'));
  open = { close };
  ok.focus({ preventScroll: true });
  return true;
}

export function closeTip() { open?.close('close'); }
