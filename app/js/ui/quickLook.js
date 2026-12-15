// Quick look: a small window with a recipe's basics (photo, cuisine and servings, ingredients),
// so people can check a recipe without leaving their spot. Used by the Cookbook and the Grocery List.
// Each page can add its own buttons (the Cookbook adds Add to menu) next to "Open full card".

import { unitLabel } from '../lib/units.js';
import { safeUrl } from '../data/recipes.js';
import { samplePhotoFor } from '../data/samples.js';

const CLOSE_X = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

let dialog = null;
let shown = null;     // the recipe being shown
let onClose = null;

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'quick-look';
  dialog.setAttribute('aria-labelledby', 'quick-title');
  dialog.innerHTML = `
    <div class="dialog-head">
      <h2 id="quick-title" data-quick-title></h2>
      <button type="button" class="close-x" data-quick-close aria-label="Close">${CLOSE_X}</button>
    </div>
    <div class="quick-photo" data-quick-photo hidden></div>
    <p class="label" data-quick-meta></p>
    <ul class="quick-ingredients" data-quick-ingredients></ul>
    <div class="quick-actions">
      <span data-quick-extra></span>
      <a class="btn btn-outline" href="#" data-quick-open>Open full card</a>
    </div>`;
  document.body.append(dialog);
  dialog.querySelector('[data-quick-close]').addEventListener('click', () => dialog.close());
  // Tapping outside the window closes it too.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    shown = null;
    onClose?.();
  });
}

/**
 * Opens the quick look for a recipe.
 * options.fullCardHref: where "Open full card" goes (default recipe.html?id=…)
 * options.extra(box, recipe): fills in extra buttons; called again by refreshQuickLook
 * options.stars: the family's rating, such as "★4.5" (the Cookbook passes it)
 */
export function openQuickLook(recipe, options = {}) {
  if (!dialog) build();
  shown = { recipe, options };
  const $ = (sel) => dialog.querySelector(sel);
  $('[data-quick-title]').textContent = recipe.title || 'Recipe';
  $('[data-quick-meta]').textContent = [options.stars || '', recipe.cuisine, recipe.servings ? `Serves ${recipe.servings}` : '', recipe.source ? `From ${recipe.source}` : '']
    .filter(Boolean).join(' · ');
  const photo = $('[data-quick-photo]');
  const url = safeUrl(samplePhotoFor(recipe));
  photo.hidden = !url;
  if (url) {
    const img = new Image();
    img.referrerPolicy = 'no-referrer'; // some recipe sites block their pictures on other sites
    img.src = url;
    img.alt = '';
    img.onerror = () => { photo.hidden = true; };
    photo.replaceChildren(img);
  } else {
    photo.replaceChildren();
  }
  $('[data-quick-ingredients]').replaceChildren(...(recipe.ingredients || []).map((ing) => {
    const line = document.createElement('li');
    const unit = ing.unit ? unitLabel(ing.unit, ing.amount) : '';
    line.textContent = [ing.amountText, unit, ing.name].filter(Boolean).join(' ');
    return line;
  }));
  const extra = $('[data-quick-extra]');
  extra.replaceChildren();
  options.extra?.(extra, recipe);
  $('[data-quick-open]').href = options.fullCardHref || `recipe.html?id=${encodeURIComponent(recipe.id)}`;
  onClose = options.onClose || null;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

/** The recipe in the open quick look, or null. */
export function quickLookRecipe() {
  return shown?.recipe ?? null;
}

/** Redraws the page's extra buttons (after the menu changes, say). */
export function refreshQuickLook() {
  if (!shown || !dialog?.open) return;
  const extra = dialog.querySelector('[data-quick-extra]');
  extra.replaceChildren();
  shown.options.extra?.(extra, shown.recipe);
}
