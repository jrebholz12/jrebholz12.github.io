// Recipe card page: read a recipe, scale its servings, add it to the menu, print it.

import { initHeader, openSignIn } from '../ui/header.js';
import { onUser } from '../auth.js';
import { getRecipe, safeUrl } from '../data/recipes.js';
import { getMenu, saveMenu } from '../data/menu.js';
import { formatAmount, parseAmount } from '../lib/quantity.js';
import { unitLabel, unitKind } from '../lib/units.js';
import { combine } from '../lib/grocery.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const id = new URLSearchParams(location.search).get('id');

let uid = null;
let recipe = null;
let servings = null; // what the person picked; starts at the recipe's own servings
let menu = [];

$('[data-sign-in]').addEventListener('click', openSignIn);

onUser(async (user) => {
  uid = user?.uid ?? null;
  $('[data-loading]').hidden = true;
  if (!user) return showMessage('Recipe card', 'Sign in to see this recipe.', true);
  if (!id) return showMessage('No recipe picked', 'Go back to the cookbook and choose a recipe.');
  try {
    [recipe, menu] = await Promise.all([getRecipe(uid, id), getMenu(uid)]);
  } catch (error) {
    console.error(error);
    return showMessage('Couldn’t open this recipe', 'Check your connection and reload the page.');
  }
  if (!recipe) return showMessage('Recipe not found', 'It may have been deleted. Go back to the cookbook to pick another.');
  // Start at the serving size already on the menu, if one was picked there.
  servings = menu.find((m) => m.recipeId === recipe.id)?.servings ?? recipe.servings ?? null;
  render();
});

function showMessage(title, text, signIn = false) {
  $('[data-recipe]').hidden = true;
  $('[data-message]').hidden = false;
  $('[data-message-title]').textContent = title;
  $('[data-message-text]').textContent = text;
  $('[data-sign-in]').hidden = !signIn;
}

// ---------- Drawing ----------

function render() {
  $('[data-message]').hidden = true;
  $('[data-recipe]').hidden = false;
  document.title = `${recipe.title} · RebzList`;

  // Photo
  const photo = $('[data-photo]');
  const url = safeUrl(recipe.photoUrl);
  const fallback = () => {
    const div = document.createElement('div');
    div.className = 'photo-fallback';
    div.textContent = recipe.title;
    return div;
  };
  if (url) {
    const img = new Image();
    img.alt = `Photo of ${recipe.title}`;
    img.onerror = () => photo.replaceChildren(fallback());
    img.src = url;
    photo.replaceChildren(img);
  } else {
    photo.replaceChildren(fallback());
  }

  $('[data-recipe-title]').textContent = recipe.title;

  // Meta line: cuisine · from source (linked when there's an original)
  const meta = $('[data-meta]');
  meta.replaceChildren();
  const bits = [];
  if (recipe.cuisine) bits.push(document.createTextNode(recipe.cuisine));
  if (recipe.source || recipe.sourceUrl) {
    const from = document.createElement('span');
    from.append('from ');
    const link = safeUrl(recipe.sourceUrl);
    if (link) {
      const a = document.createElement('a');
      a.href = link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = recipe.source || 'the original';
      from.append(a);
    } else {
      from.append(recipe.source);
    }
    bits.push(from);
  }
  bits.forEach((b, i) => meta.append(...(i ? [' · ', b] : [b])));

  // Servings
  $('[data-servings-wrap]').hidden = !recipe.servings;
  $('[data-edit]').href = `box.html?id=${encodeURIComponent(recipe.id)}`;

  // Notes
  $('[data-notes-wrap]').hidden = !recipe.notes;
  $('[data-notes]').textContent = recipe.notes || '';

  renderAmounts();
  renderMenuControl();
}

function renderAmounts() {
  const factor = recipe.servings && servings ? servings / recipe.servings : 1;
  $('[data-servings]').textContent = servings ?? '';
  $('[data-fewer]').disabled = !servings || servings <= 1;
  $('[data-reset]').hidden = factor === 1;
  $('[data-scaled-note]').hidden = factor === 1;
  $('[data-scaled-note]').textContent = 'Amounts are changed for the servings you picked. Your saved card is unchanged.';
  $('[data-print-servings]').textContent = servings ? `Serves ${servings}` : '';

  $('[data-ingredients]').replaceChildren(...(recipe.ingredients || []).map((ing) => {
    const li = document.createElement('li');
    const amt = document.createElement('span');
    amt.className = `amt${factor !== 1 && ing.amount != null ? ' changed' : ''}`;
    amt.textContent = scaledAmount(ing, factor);
    const name = document.createElement('span');
    name.textContent = ing.name;
    li.append(amt, name);
    return li;
  }));
}

/** The amount to show: as typed when unscaled; otherwise multiplied, as a fraction, in a sensible unit. */
export function scaledAmount(ing, factor) {
  if (factor === 1 || ing.amount == null) {
    return [ing.amountText, unitLabel(ing.unit, ing.amount ?? parseAmount(ing.amountText).amount)].filter(Boolean).join(' ');
  }
  // A range like "2-3" scales both ends.
  const range = String(ing.amountText).match(/^(.+?)\s*(?:-|–|to)\s*(.+)$/);
  if (range) {
    const low = parseAmount(range[1]).amount;
    const high = parseAmount(range[2]).amount;
    if (low != null && high != null) {
      return [`${formatAmount(low * factor)}–${formatAmount(high * factor)}`, unitLabel(ing.unit, high * factor)].filter(Boolean).join(' ');
    }
  }
  const kind = unitKind(ing.unit);
  // Volumes and weights switch to the handiest unit (6 tsp shows as 2 tbsp).
  const [part] = kind === 'volume' || kind === 'weight'
    ? combine([{ amount: ing.amount * factor, unit: ing.unit }])
    : [{ amount: ing.amount * factor, unit: ing.unit }];
  return [formatAmount(part.amount), unitLabel(part.unit, part.amount)].filter(Boolean).join(' ');
}

function setServings(next) {
  servings = next;
  renderAmounts();
  renderMenuControl();
}
$('[data-fewer]').addEventListener('click', () => setServings(Math.max(1, servings - 1)));
$('[data-more]').addEventListener('click', () => setServings(Math.min(99, servings + 1)));
$('[data-reset]').addEventListener('click', () => setServings(recipe.servings));
$('[data-print]').addEventListener('click', () => window.print());

// ---------- Menu ----------

function renderMenuControl() {
  const box = $('[data-menu-control]');
  const entry = menu.find((m) => m.recipeId === recipe.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-btn';
  button.setAttribute('aria-pressed', String(!!entry));
  button.textContent = entry ? (entry.times > 1 ? `On the menu ×${entry.times}` : 'On the menu') : 'Add to menu';
  button.setAttribute('aria-label', entry ? `Remove ${recipe.title} from the menu` : `Add ${recipe.title} to the menu`);
  button.addEventListener('click', () => setTimes(entry ? 0 : 1));
  box.replaceChildren(button);

  // On the menu at a different serving size than shown here? Offer to update it.
  const menuServings = entry?.servings ?? recipe.servings;
  if (entry && recipe.servings && servings !== menuServings) {
    const update = document.createElement('button');
    update.type = 'button';
    update.className = 'btn btn-outline';
    update.textContent = `Use ${servings} servings on the menu`;
    update.addEventListener('click', () => setTimes(entry.times));
    box.append(update);
  }
}

async function setTimes(times) {
  const before = menu.map((m) => ({ ...m }));
  const entry = menu.find((m) => m.recipeId === recipe.id);
  // The serving size shown on the card goes onto the menu (left off when it's the recipe's own).
  const picked = recipe.servings && servings !== recipe.servings ? servings : undefined;
  if (times <= 0) menu = menu.filter((m) => m.recipeId !== recipe.id);
  else if (entry) Object.assign(entry, { times, servings: picked });
  else menu.push({ recipeId: recipe.id, times, servings: picked });
  renderMenuControl();
  try {
    await saveMenu(uid, menu);
  } catch (error) {
    console.error(error);
    menu = before;
    renderMenuControl();
  }
}
