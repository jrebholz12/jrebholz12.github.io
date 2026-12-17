// The RebzList Plus window: why this needs Plus, what Plus includes, and the two ways to pay.
// In a family box only the owner pays; others see who to ask.

import { planFor, startCheckout, FREE_RECIPE_LIMIT } from '../data/plan.js';
import { currentUser } from '../auth.js';
import { boxFor } from '../data/family.js';

const CLOSE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const REASONS = {
  recipes: `The Free plan holds up to ${FREE_RECIPE_LIMIT} recipe cards. Every card you have stays yours; Plus makes room for as many as you like.`,
  photos: 'Taking and uploading photos is part of RebzList Plus. A link to a picture from the web still works on the Free plan.',
  themes: 'Themes are part of RebzList Plus. Classic is always free.',
  cards: 'Snapping a photo of a recipe card and having it typed up for you is part of RebzList Plus.',
  import: 'Filling in a card from a recipe’s web link is part of RebzList Plus. You can always type or paste a recipe in yourself.',
  family: 'Sharing one recipe box, menu and grocery list with family is part of RebzList Plus.',
  plan: 'Unlock everything RebzList can do for your family.',
};

const PERKS = [
  'Unlimited recipe cards',
  'Take or upload photos for every card',
  'Snap a photo of an old recipe card and have it typed up',
  'Fill in a card from any recipe’s web link',
  'Family box: one recipe box, menu and live grocery list for up to 6 people',
  'All six themes, plus new ones as they arrive',
];

let dialog = null;

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'upgrade-dialog';
  dialog.setAttribute('aria-labelledby', 'upgrade-title');
  dialog.innerHTML = `
    <div class="dialog-head">
      <h2 id="upgrade-title">RebzList Plus</h2>
      <button type="button" class="close-x" data-upgrade-close aria-label="Close">${CLOSE_ICON}</button>
    </div>
    <p class="upgrade-reason" data-upgrade-reason></p>
    <div class="upgrade-founding" data-upgrade-founding hidden>
      <p><strong>You’re one of our founding families.</strong></p>
      <p>You already have lifetime access to RebzList Plus. There’s no subscription to purchase.</p>
      <p>Thank you for being part of our story.</p>
    </div>
    <ul class="upgrade-perks" data-upgrade-perks>${PERKS.map((p) => `<li>${p}</li>`).join('')}</ul>
    <div class="upgrade-choices" data-upgrade-choices>
      <button class="upgrade-choice" type="button" data-plan="yearly">
        <span class="upgrade-price">$29 <small>a year</small></span>
        <span class="upgrade-note">Best value: about $2.42 a month</span>
      </button>
      <button class="upgrade-choice" type="button" data-plan="monthly">
        <span class="upgrade-price">$3.99 <small>a month</small></span>
        <span class="upgrade-note">Cancel anytime</span>
      </button>
    </div>
    <p class="upgrade-owner" data-upgrade-owner hidden></p>
    <p class="upgrade-trial-note" data-upgrade-trial hidden>No payment details are required for your free trial. You won’t be charged unless you choose a subscription. If you choose Plus during your free trial, billing starts that day.</p>
    <p class="upgrade-fine" data-upgrade-fine>One price covers your whole family box, plus tax where applicable. Secure checkout by Stripe. Cancel anytime from Account. <a href="../pricing.html" target="_blank" rel="noopener">See plans</a></p>
    <p class="message" data-upgrade-message role="status"></p>
    <button class="btn-link" type="button" data-upgrade-later>Not now</button>`;
  document.body.append(dialog);
  dialog.querySelector('[data-upgrade-close]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-upgrade-later]').addEventListener('click', () => dialog.close());
  dialog.querySelectorAll('[data-plan]').forEach((b) => b.addEventListener('click', () => choose(b.dataset.plan)));
}

const $ = (sel) => dialog.querySelector(sel);

/** Opens the Plus window. reason: 'recipes' | 'photos' | 'themes' | 'family' | 'plan'. */
export async function openUpgrade(reason = 'plan') {
  if (!dialog) build();
  const user = currentUser();
  $('[data-upgrade-reason]').textContent = REASONS[reason] || REASONS.plan;
  message('');
  dialog.querySelectorAll('[data-plan]').forEach((b) => { b.disabled = false; });
  const plan = user ? await planFor(user) : null;
  // Founding families (owners and members of their family box) already have Plus for life:
  // no prices, no checkout (the server refuses it too).
  const founding = plan?.kind === 'founding';
  const member = plan && !plan.isOwner && !founding;
  $('[data-upgrade-founding]').hidden = !founding;
  $('[data-upgrade-reason]').hidden = founding;
  $('[data-upgrade-perks]').hidden = founding;
  $('[data-upgrade-fine]').hidden = founding;
  $('[data-upgrade-trial]').hidden = founding || plan?.kind !== 'trial' || member;
  $('[data-upgrade-choices]').hidden = member || founding;
  $('[data-upgrade-owner]').hidden = !member;
  if (member) {
    const box = await boxFor(user);
    const owner = box.household?.memberInfo?.[box.boxUid];
    const who = owner?.name || owner?.email || 'the person who invited you';
    $('[data-upgrade-owner]').textContent = `Your family box is on the Free plan. Plus is paid by the box’s owner, so ask ${who} to upgrade; it then covers everyone in the box.`;
  }
  if (!dialog.open) dialog.showModal();
}

async function choose(plan) {
  dialog.querySelectorAll('[data-plan]').forEach((b) => { b.disabled = true; });
  message('Opening secure checkout…');
  try {
    await startCheckout(plan);
  } catch (error) {
    console.error(error);
    dialog.querySelectorAll('[data-plan]').forEach((b) => { b.disabled = false; });
    const said = ['functions/already-exists', 'functions/failed-precondition'].includes(error?.code);
    message(said ? error.message : 'Checkout couldn’t open just now. Check your connection and try again.', 'error');
  }
}

function message(text, kind = '') {
  const el = $('[data-upgrade-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
}

/** For locked features: true when Plus is there; otherwise opens the Plus window and returns false. */
export async function requirePlus(reason) {
  const user = currentUser();
  const plan = user ? await planFor(user) : null;
  if (!plan || plan.plus) return true;
  openUpgrade(reason);
  return false;
}
