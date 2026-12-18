// Recipe Box page: pick a card from the A–Z index, edit it, save it.

import { initHeader, openSignIn } from '../ui/header.js';
import { onUser, callServer } from '../auth.js';
import { listRecipes, saveRecipe, deleteRecipe, cleanRecipe, safeUrl, copyLegacyRecipesOnce, listDeleted, restoreRecipe, clearOldDeleted } from '../data/recipes.js';
import { parseIngredientLines } from '../lib/quantity.js';
import { parseRecipeText } from '../lib/recipeText.js';
import { UNIT_SUGGESTIONS } from '../lib/units.js';
import { shrinkPhoto, uploadPhoto, deletePhoto as deleteStoredPhoto, findImageFile, PhotoError } from '../data/photos.js';
import { sharedPhotoPaths, sendRecipes, looksLikeEmail, normalEmail, MAX_BATCH } from '../data/sharing.js';
import { getProfile } from '../data/profile.js';
import { showTip, visitHasMessage } from '../ui/spotlight.js';
import { planFor } from '../data/plan.js';
import { boxFor } from '../data/family.js';
import { canAddRecipe, FREE_RECIPE_LIMIT as FREE_LIMIT_FOR_MEASURE } from '../data/plan.js';
import { requirePlus, openUpgrade } from '../ui/upgrade.js';
import { currentUser } from '../auth.js';
import { updateSharedPage, removeSharedPage } from '../data/publicRecipes.js';
import { getMenu, saveMenu } from '../data/menu.js';
import { reachMilestone, notePlusUse, noteSharedAction } from '../data/milestones.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const form = $('[data-editor]');
const fields = ['title', 'cuisine', 'servings', 'source', 'sourceUrl', 'photoUrl', 'directions', 'notes'];
const REMOVE_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

let uid = null;
let recipes = [];          // every card, A to Z
let current = blankRecipe(); // the card in the editor
let savedSnapshot = JSON.stringify(cleanRecipe(current)); // what `current` looked like when last loaded or saved (blank at first, so nothing counts as unsaved before the box loads)
let unsavedUploads = new Set(); // photos uploaded for the open card but not saved with it yet
let photoBusy = false;
let needsReview = false; // the card was filled in from a photo, a link or pasted text and not checked yet
let inFamily = false; // several people share this box: show who added and edited cards
let keepPhotos = new Set(); // photos also showing in someone else's box (sent to them), never deleted

/** Deletes a stored photo unless it was sent to someone along with a recipe. */
function deletePhoto(path) {
  if (path && !keepPhotos.has(path)) deleteStoredPhoto(path);
}

// Unit suggestions under every unit box
$('#unit-options').append(...UNIT_SUGGESTIONS.map((u) => new Option(u)));

// ---------- Signing in ----------

$('[data-sign-in]').addEventListener('click', openSignIn);

onUser(async (user) => {
  uid = user?.uid ?? null;
  $('[data-signed-out]').hidden = !!user;
  if (!user) {
    $('[data-loading]').hidden = true;
    $('[data-signed-in]').hidden = true;
    return;
  }
  // The box appears all at once when the cards have loaded, so nothing jumps around.
  $('[data-loading]').hidden = false;
  $('[data-signed-in]').hidden = true;
  const startNew = new URLSearchParams(location.search).has('new'); // read before the address is tidied
  try {
    await openBox(user);
  } finally {
    $('[data-loading]').hidden = true;
    $('[data-signed-in]').hidden = false;
  }
  // Opened to edit a card (from the Cookbook's "Edit card"), to start a new one, or with an empty
  // box: show the card. Otherwise phones start on the list.
  if (current.id || startNew || !recipes.length) showCard({ push: false });
  else showList({ push: false });
  if (startNew) setTimeout(snapTip, 300); // "Add a favorite recipe" and other links to a new card
});

// ---------- Phones: the list and the card are two screens ----------

const layout = $('.box-layout');
const narrow = matchMedia('(max-width: 720px)');

/** Shows the card being edited (full screen on a phone; beside the list on a computer). */
function showCard({ push = true } = {}) {
  const wasList = layout.dataset.screen !== 'card';
  layout.dataset.screen = 'card';
  if (narrow.matches) {
    // The phone's back gesture returns to the list.
    if (push && wasList) history.pushState({ card: true }, '', location.href);
    window.scrollTo(0, 0);
  } else if (push) {
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/** Back to the list of cards (phones). */
function showList({ push = true } = {}) {
  layout.dataset.screen = 'list';
  if (!push) return;
  const item = $(`[data-index] .index-item[data-id="${CSS.escape(current.id || '')}"]`);
  if (item) item.scrollIntoView({ block: 'center' });
  else window.scrollTo(0, 0);
}

async function leaveCard() {
  if (isDirty() && !(await confirmDialog({
    title: 'Leave without saving?',
    text: 'You have changes on this card that aren’t saved yet.',
    yes: 'Leave without saving',
  }))) return false;
  load(current.id ? recipes.find((r) => r.id === current.id) || blankRecipe() : blankRecipe());
  return true;
}

$('[data-back]').addEventListener('click', async () => {
  if (!(await leaveCard())) return;
  if (history.state?.card) history.back(); // popstate shows the list
  else showList();
});

window.addEventListener('popstate', async () => {
  if (layout.dataset.screen !== 'card' || !narrow.matches) return;
  if (isDirty()) {
    history.pushState({ card: true }, '', location.href); // stay put until they decide
    if (!(await leaveCard())) return;
    history.back();
    return;
  }
  showList();
});

async function openBox(user) {
  try {
    const copied = await copyLegacyRecipesOnce(user.uid);
    if (copied) toast(`Copied ${copied} recipes from your old recipe box. The old one is unchanged.`);
  } catch (error) {
    console.error('Copying old recipes failed', error);
    toast('Your old recipes couldn’t be copied over yet. They’re safe; try reloading.');
  }
  const box = await boxFor(user);
  uid = box.boxUid; // in a family box, the shared box
  inFamily = (box.household?.members?.length || 0) > 1;
  boxOwner = box.role === 'owner';
  keepPhotos = await sharedPhotoPaths(uid);
  await refreshList();
  tidyDeleted();
  const params = new URLSearchParams(location.search);
  const wanted = params.get('id') && recipes.find((r) => r.id === params.get('id'));
  load(wanted || blankRecipe());
}

// ---------- The A–Z index ----------

async function refreshList() {
  try {
    recipes = await listRecipes(uid);
  } catch (error) {
    console.error(error);
    showMessage('Your recipes couldn’t be loaded. Check your connection and reload.', 'error');
    recipes = [];
  }
  renderIndex();
  const cuisines = [...new Set(recipes.map((r) => r.cuisine).filter(Boolean))].sort();
  $('#cuisine-options').replaceChildren(...cuisines.map((c) => new Option(c)));
}

function renderIndex() {
  const list = $('[data-index]');
  const query = $('#box-search').value.trim().toLowerCase();
  const shown = recipes.filter((r) => r.title.toLowerCase().includes(query));
  const nodes = [];
  let letter = '';
  for (const r of shown) {
    const first = (r.title[0] || '#').toUpperCase();
    if (first !== letter) {
      letter = first;
      const tag = document.createElement('span');
      tag.className = 'index-letter';
      tag.textContent = /[A-Z]/.test(letter) ? letter : '#';
      nodes.push(tag);
    }
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'index-item';
    item.dataset.id = r.id;
    item.textContent = r.title;
    if (r.id === current.id) item.setAttribute('aria-current', 'true');
    if (selecting) {
      item.classList.toggle('is-picked', picked.has(r.id));
      item.setAttribute('aria-pressed', String(picked.has(r.id)));
    }
    item.addEventListener('click', (event) => {
      if (selecting) return togglePick(r, item);
      if (pressedOpen) { // the press-and-hold menu just opened; this is the end of that press
        pressedOpen = false;
        event.preventDefault();
        return;
      }
      switchTo(r);
    });
    holdToOpen(item, r);
    nodes.push(item);
  }
  if (!shown.length) {
    const empty = document.createElement('p');
    empty.className = 'index-empty';
    empty.textContent = recipes.length ? 'No cards match that.' : 'No recipe cards yet. Start one with the button above.';
    nodes.push(empty);
  }
  list.replaceChildren(...nodes);
}

$('#box-search').addEventListener('input', renderIndex);

// ---------- Press and hold (or right-click) a card: Share, Edit, Delete ----------

const HOLD_MS = 500;
let pressedOpen = false;
let actionRecipe = null;
let actionsOpenedAt = 0;
const actionsDialog = $('[data-card-actions]');

function holdToOpen(item, recipe) {
  let timer = null;
  let start = null;
  const cancel = () => {
    clearTimeout(timer);
    timer = null;
    item.classList.remove('pressing');
  };
  item.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return; // a mouse uses right-click instead
    start = { x: event.clientX, y: event.clientY };
    item.classList.add('pressing');
    if (selecting) return; // choosing cards to send: a tap just ticks it
    timer = setTimeout(() => {
      cancel();
      pressedOpen = true;
      navigator.vibrate?.(10);
      openCardActions(recipe);
    }, HOLD_MS);
  });
  item.addEventListener('pointermove', (event) => {
    if (timer && start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel(); // scrolling
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => item.addEventListener(type, () => {
    cancel();
    if (pressedOpen) setTimeout(() => { pressedOpen = false; }, 400);
  }));
  // Right-click on a computer; Android's long-press also lands here.
  item.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    cancel();
    if (!actionsDialog.open) openCardActions(recipe);
  });
}

function openCardActions(recipe) {
  actionRecipe = recipe;
  $('[data-card-actions-title]').textContent = recipe.title;
  $('[data-card-share]').href = `recipe.html?id=${encodeURIComponent(recipe.id)}&from=box&open=share`;
  if (!actionsDialog.open) actionsDialog.showModal();
  actionsOpenedAt = Date.now();
}

$('[data-card-actions-close]').addEventListener('click', () => actionsDialog.close());
// Tapping outside closes it, but not the tap that ends the press that opened it.
actionsDialog.addEventListener('click', (event) => {
  if (event.target === actionsDialog && Date.now() - actionsOpenedAt > 600) actionsDialog.close();
});
$('[data-card-edit]').addEventListener('click', () => {
  actionsDialog.close();
  if (actionRecipe) switchTo(actionRecipe);
});
$('[data-card-delete]').addEventListener('click', () => {
  actionsDialog.close();
  if (actionRecipe) deleteCard(actionRecipe);
});
$('[data-new]').addEventListener('click', async () => {
  await switchTo(blankRecipe());
  snapTip();
});

// ---------- Spotlight tip (M001): "Snap a card", the first time someone opens a new, empty card ----------
let boxOwner = false;
async function snapTip() {
  const user = currentUser();
  if (!user || !boxOwner || current.id || visitHasMessage() || selecting) return; // owners only; a new card only
  if (JSON.stringify(cleanRecipe(current)) !== savedSnapshot) return; // never over unsaved changes
  const target = $('[data-snap-add]');
  if (!target || target.offsetParent === null) return;
  const plan = await planFor(user).catch(() => null);
  const note = !plan?.live ? '' : plan.kind === 'trial' ? 'Included in your Plus trial.' : plan.kind === 'free' ? 'Plus' : '';
  await showTip({ id: 'snap', uid: user.uid, box: uid, target,
    text: 'Have a handwritten recipe? Snap a photo and we’ll type it up.', note });
}

// ---------- Loading a card into the editor ----------

function blankRecipe() {
  return { id: null, title: '', cuisine: '', servings: '', source: '', sourceUrl: '', photoUrl: '', photoPath: '', directions: '', notes: '',
    ingredients: [blankRow(), blankRow(), blankRow()] };
}
function blankRow() {
  return { amountText: '', unit: '', name: '' };
}

async function switchTo(recipe) {
  if (isDirty() && !(await confirmDialog({
    title: 'Leave without saving?',
    text: 'You have changes on this card that aren’t saved yet.',
    yes: 'Leave without saving',
  }))) return;
  showCard(); // first, so the list keeps its own address in the history
  load(recipe);
}

// Lifecycle measurement (A009): how this card was filled in, and whether a photo was uploaded to
// it, counted only once the card is actually saved.
let filledBy = null;     // 'link' | 'paste' | 'card'
let photoUploaded = false;

function load(recipe) {
  discardUnsavedUploads();
  needsReview = false;
  filledBy = null;
  photoUploaded = false;
  current = structuredClone({
    ...blankRecipe(),
    ...recipe,
    servings: recipe.servings ?? '',
    // Edited as text, one step per line; saved as a list.
    directions: Array.isArray(recipe.directions) ? recipe.directions.join('\n') : (recipe.directions ?? ''),
    ingredients: recipe.ingredients?.length
      ? recipe.ingredients.map((i) => ({ amountText: i.amountText ?? '', unit: i.unit ?? '', name: i.name ?? '' }))
      : blankRecipe().ingredients,
  });
  for (const f of fields) form.elements[f].value = current[f] ?? '';
  $('[data-editor-title]').textContent = current.id ? current.title : 'New recipe card';
  $('[data-edited]').textContent = editedText(recipe);
  $('[data-delete]').hidden = !current.id;
  $('[data-view]').hidden = !current.id;
  if (current.id) $('[data-view]').href = `recipe.html?id=${encodeURIComponent(current.id)}`;
  $('#r-quick').value = '';
  fitDirections();
  // Filling in from a link is for new cards, so it can't overwrite a saved one.
  $('[data-import]').hidden = Boolean(current.id);
  if (!importing) openFill(null);
  showQuick(false);
  showImportMessage('');
  clearSnap();
  showMessage('');
  renderRows();
  $('[data-photo-link]').open = false;
  renderPhoto();
  renderIndex();
  history.replaceState(history.state, '', current.id ? `?id=${encodeURIComponent(current.id)}` : location.pathname);
  savedSnapshot = snapshot();
  updateDirty();
}

function editedText(recipe) {
  const date = recipe.updatedAt?.toDate?.();
  const when = date ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  if (!inFamily) return when ? `Last edited ${when}` : '';
  // In a family box: who added the card, and who changed it last.
  const added = recipe.addedBy?.name ? `Added by ${recipe.addedBy.name}` : '';
  const edited = recipe.editedBy?.name && recipe.editedBy.uid !== recipe.addedBy?.uid
    ? `edited by ${recipe.editedBy.name}${when ? ` ${when}` : ''}`
    : when ? `last edited ${when}` : '';
  const text = [added, edited].filter(Boolean).join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------- Fields ----------

form.addEventListener('input', (event) => {
  const name = event.target.name;
  if (fields.includes(name)) current[name] = event.target.value;
  if (name === 'directions') fitDirections();
  if (name === 'photoUrl') {
    current.photoPath = ''; // a web link replaces any uploaded photo
    renderPhoto();
  }
});

function renderPhoto(status = '') {
  const frame = $('[data-photo-frame]');
  updateDirty();
  const url = safeUrl(current.photoUrl);
  $('[data-photo-remove]').hidden = !url || photoBusy;
  frame.classList.toggle('busy', photoBusy);
  // Uploaded photos aren't shown in the web-link box; a web link opens the box so it can be edited.
  const linkValue = current.photoPath ? '' : current.photoUrl;
  if (form.elements.photoUrl.value !== linkValue) form.elements.photoUrl.value = linkValue;
  if (url && !current.photoPath) $('[data-photo-link]').open = true;
  if (status) {
    frame.classList.remove('has-photo');
    frame.textContent = status;
    return;
  }
  frame.classList.toggle('has-photo', !!url);
  // No photo yet: a small "Add photo" square beside the title, which grows into the photo.
  $('.editor-top').classList.toggle('no-photo', !url);
  if (!url) {
    frame.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/></svg><span>Add photo</span>';
    frame.setAttribute('role', 'button');
    frame.tabIndex = 0;
    frame.setAttribute('aria-label', 'Add a photo');
    return;
  }
  frame.removeAttribute('role');
  frame.removeAttribute('tabindex');
  frame.removeAttribute('aria-label');
  const img = new Image();
  img.referrerPolicy = 'no-referrer'; // some recipe sites block their pictures on other sites
  img.alt = current.title ? `Photo of ${current.title}` : 'Recipe photo';
  img.onerror = () => {
    frame.classList.remove('has-photo');
    frame.textContent = current.photoPath
      ? 'The photo couldn’t be shown. Check your connection.'
      : 'That link doesn’t open as a picture. Try copying the image address again.';
  };
  img.src = url;
  frame.replaceChildren(img);
}

// ---------- Adding a photo: camera, file, drag and drop, paste ----------

// Taking and uploading photos is part of Plus (a web link works on every plan).
$('[data-photo-camera]').addEventListener('click', async () => {
  if (await requirePlus('photos')) $('[data-photo-camera-input]').click();
});
$('[data-photo-choose]').addEventListener('click', async () => {
  if (await requirePlus('photos')) $('[data-photo-file-input]').click();
});
// The empty "Add photo" square opens the same picker (phones offer the camera there too).
const photoFrame = $('[data-photo-frame]');
const pickFromSquare = async () => {
  if (!$('.editor-top').classList.contains('no-photo') || photoBusy) return;
  if (await requirePlus('photos')) $('[data-photo-file-input]').click();
};
photoFrame.addEventListener('click', pickFromSquare);
photoFrame.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pickFromSquare(); }
});
for (const input of [$('[data-photo-camera-input]'), $('[data-photo-file-input]')]) {
  input.addEventListener('change', () => {
    const file = findImageFile(input.files);
    input.value = ''; // so picking the same picture again still counts
    if (file) addPhoto(file);
  });
}

$('[data-photo-remove]').addEventListener('click', () => {
  current.photoUrl = '';
  current.photoPath = '';
  renderPhoto();
});

const frameEl = $('[data-photo-frame]');
frameEl.addEventListener('dragover', (event) => {
  if (![...event.dataTransfer.types].includes('Files')) return;
  event.preventDefault();
  frameEl.classList.add('drag-over');
});
frameEl.addEventListener('dragleave', () => frameEl.classList.remove('drag-over'));
frameEl.addEventListener('drop', (event) => {
  event.preventDefault();
  frameEl.classList.remove('drag-over');
  const file = findImageFile(event.dataTransfer.files);
  if (file) requirePlus('photos').then((ok) => ok && addPhoto(file));
  else showMessage('Drop a picture file here (JPEG, PNG or a phone photo).', 'error');
});

// Pasting a copied picture anywhere on the page puts it on the card.
document.addEventListener('paste', (event) => {
  if (!uid || $('[data-signed-in]').hidden) return;
  const file = findImageFile(event.clipboardData?.files);
  if (!file) return;
  event.preventDefault();
  requirePlus('photos').then((ok) => ok && addPhoto(file));
});

async function addPhoto(file) {
  if (photoBusy || !uid) return;
  photoBusy = true;
  showMessage('');
  const cardAtStart = current;
  try {
    renderPhoto('Getting your photo ready…');
    const blob = await shrinkPhoto(file);
    renderPhoto('Uploading…');
    const { path, url } = await uploadPhoto(blob);
    if (current !== cardAtStart) { // they moved to another card meanwhile
      deletePhoto(path);
      return;
    }
    unsavedUploads.add(path);
    current.photoUrl = url;
    current.photoPath = path;
    photoUploaded = true;
    showMessage('Photo added. Save the card to keep it.', 'success');
  } catch (error) {
    console.error(error);
    showMessage(error instanceof PhotoError ? error.message : 'The photo couldn’t be uploaded. Check your connection and try again.', 'error');
  } finally {
    photoBusy = false;
    if (current === cardAtStart) renderPhoto();
  }
}

// Photos uploaded for a card that was then left without saving aren't kept.
function discardUnsavedUploads(keep = '') {
  for (const path of unsavedUploads) if (path !== keep) deletePhoto(path);
  unsavedUploads = new Set();
}

// ---------- Ingredient rows ----------

function renderRows() {
  const box = $('[data-ingredients]');
  box.replaceChildren(...current.ingredients.map((row, index) => rowElement(row, index)));
  updateDirty();
}

function rowElement(row, index) {
  const example = index === 0 && !row.name && !row.amountText && !row.unit;
  const wrap = document.createElement('div');
  wrap.className = 'ing-row';
  const make = (key, label, extra = {}) => {
    // The ingredient name wraps onto more lines instead of being cut off.
    const input = document.createElement(key === 'name' ? 'textarea' : 'input');
    input.className = key === 'name' ? 'field ing-name' : 'field';
    if (key === 'name') {
      input.rows = 1;
      // Enter moves on instead of starting a new line inside the name.
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey) return;
        event.preventDefault();
        const next = wrap.nextElementSibling?.querySelector('input');
        if (next) next.focus();
        else $('[data-add-row]').click();
      });
      input.addEventListener('input', () => fitName(input));
      requestAnimationFrame(() => fitName(input));
    }
    input.value = row[key];
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `${label}, row ${index + 1}`);
    const { list, ...props } = extra;
    Object.assign(input, props);
    if (list) input.setAttribute('list', list);
    input.addEventListener('input', () => { row[key] = key === 'name' ? input.value.replace(/\s*\n\s*/g, ' ') : input.value; });
    return input;
  };
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-btn';
  remove.innerHTML = REMOVE_ICON;
  remove.setAttribute('aria-label', `Remove ${row.name || `row ${index + 1}`}`);
  remove.addEventListener('click', () => {
    current.ingredients.splice(index, 1);
    if (!current.ingredients.length) current.ingredients.push(blankRow());
    renderRows();
  });
  wrap.append(
    // Example text only in an empty first row, so it never looks like a real amount.
    make('amountText', 'Amount', { placeholder: example ? '1 1/2' : '' }),
    // A counted item ("3 limes") has no unit; showing "each" in grey makes that clear.
    make('unit', 'Unit', { list: 'unit-options', placeholder: row.name ? 'each' : example ? 'cup' : '' }),
    make('name', 'Ingredient', { placeholder: example ? 'e.g. arborio rice' : '' }),
    remove,
  );
  return wrap;
}

function fitName(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}
window.addEventListener('resize', () => document.querySelectorAll('.ing-name').forEach(fitName));

$('[data-add-row]').addEventListener('click', () => {
  current.ingredients.push(blankRow());
  renderRows();
  $('[data-ingredients]').lastElementChild.querySelector('input').focus();
});

function addQuickLines() {
  const lines = parseIngredientLines($('#r-quick').value);
  if (!lines.length) return;
  // Fill empty rows first, then add new ones.
  const filled = current.ingredients.filter((r) => r.name.trim() || r.amountText.trim() || r.unit.trim());
  current.ingredients = [...filled, ...lines.map((l) => ({ amountText: l.amountText, unit: l.unit, name: l.name }))];
  $('#r-quick').value = '';
  showQuick(false);
  renderRows();
  showMessage(`Added ${lines.length} ingredient${lines.length === 1 ? '' : 's'}. Check they split correctly.`, 'success');
}

$('[data-quick-add]').addEventListener('click', addQuickLines);

function showQuick(open) {
  $('[data-quick]').hidden = !open;
  $('[data-quick-toggle]').setAttribute('aria-expanded', String(open));
  $('[data-quick-toggle]').textContent = open ? 'Hide the list box' : 'Paste a list instead';
}
$('[data-quick-toggle]').addEventListener('click', () => {
  const open = $('[data-quick]').hidden;
  showQuick(open);
  if (open) $('#r-quick').focus();
});
$('#r-quick').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    addQuickLines();
  }
});

// ---------- Fill in the card from a recipe's web link (Plus) ----------

let importing = false;

function showImportMessage(text, kind = '') {
  const el = $('[data-import-msg]');
  el.textContent = text;
  el.className = `import-msg${kind ? ` ${kind}` : ''}`;
}

async function importFromLink() {
  const link = $('#r-import').value.trim();
  if (importing) return;
  if (!link) {
    showImportMessage('Paste a recipe’s web link first.', 'error');
    $('#r-import').focus();
    return;
  }
  if (!(await requirePlus('import'))) return;
  if (isDirty() && !(await confirmDialog({
    title: 'Replace what you’ve typed?',
    text: 'Filling in from the link replaces what’s on this card so far.',
    yes: 'Replace it',
  }))) return;

  importing = true;
  const button = $('[data-import-go]');
  button.disabled = true;
  button.textContent = 'Reading the recipe…';
  showImportMessage('');
  try {
    const found = await callServer('importRecipe', { url: link });
    fillCard({ ...found, sourceUrl: found.sourceUrl || link, importedFrom: found.source || '' });
    filledBy = 'link';
    $('[data-import-paste]').open = false;
    const where = found.source ? ` from ${found.source}` : '';
    if (found.complete) {
      showImportMessage(`Filled in${where}. Check the ingredients split correctly, then Save card.`, 'success');
    } else {
      showImportMessage(`That page doesn’t label its recipe, so we could only fill in the title${found.photoUrl ? ' and photo' : ''}. Paste the ingredients and steps below.`, 'error');
    }
    $('[data-import]').hidden = false;
    form.elements.title.focus();
  } catch (error) {
    const message = String(error?.message || '');
    const friendly = /^functions\/(invalid-argument|permission-denied|unavailable|resource-exhausted|internal)$/.test(error?.code || '') && message
      ? message
      : 'Couldn’t read that link just now. Check your connection and try again.';
    const short = friendly.replace(/\s*You can still paste[^.]*\.\s*$/, '');
    showImportMessage(`${short} You can copy the recipe from the page and paste it below instead.`, 'error');
    $('[data-import-paste]').open = true;
  } finally {
    importing = false;
    button.disabled = false;
    button.textContent = 'Fill in the card';
  }
}

/** Puts a found recipe on a new, unsaved card. */
function fillCard(found) {
  const lines = parseIngredientLines((found.ingredients || []).join('\n'));
  load({
    ...blankRecipe(),
    title: found.title || '',
    cuisine: found.cuisine || '',
    servings: found.servings ?? '',
    source: found.source || '',
    sourceUrl: found.sourceUrl || '',
    photoUrl: found.photoUrl || '',
    importedFrom: found.importedFrom || '',
    directions: found.directions || [],
    notes: found.notes || '',
    ingredients: lines.length ? lines.map((l) => ({ amountText: l.amountText, unit: l.unit, name: l.name })) : undefined,
  });
  // Not saved yet: leaving the page will ask first.
  savedSnapshot = JSON.stringify(cleanRecipe(blankRecipe()));
  updateDirty();
  needsReview = true; // asked to look it over once before saving
  $('[data-import]').hidden = false;
}

async function importFromText() {
  const text = $('#r-import-text').value;
  if (!text.trim()) {
    showImportMessage('Paste the recipe into the box first.', 'error');
    $('#r-import-text').focus();
    return;
  }
  // A link pasted here belongs in the link box.
  if (/^\s*https?:\/\/\S+\s*$/.test(text)) {
    $('#r-import').value = text.trim();
    $('#r-import-text').value = '';
    return importFromLink();
  }
  if (!(await requirePlus('import'))) return;
  const found = parseRecipeText(text);
  if (!found.found) {
    showImportMessage('We couldn’t find ingredients or steps in that text. Try copying from the title down to the last step.', 'error');
    return;
  }
  if (isDirty() && !(await confirmDialog({
    title: 'Replace what you’ve typed?',
    text: 'Filling in from the pasted recipe replaces what’s on this card so far.',
    yes: 'Replace it',
  }))) return;
  // Keep the link someone typed above, if it's the same recipe.
  const link = safeUrl($('#r-import').value);
  const site = link ? new URL(link).hostname.replace(/^www\./, '') : '';
  fillCard({ ...found, sourceUrl: link, source: site, importedFrom: site });
  filledBy = 'paste';
  $('#r-import-text').value = '';
  $('[data-import-paste]').open = false;
  showImportMessage(`Filled in ${found.ingredients.length} ingredient${found.ingredients.length === 1 ? '' : 's'} and ${found.directions.length} step${found.directions.length === 1 ? '' : 's'}. Check everything over, then Save card.`, 'success');
  form.elements.title.focus();
}

// ---------- Snap a recipe card: read a photo of a handwritten or printed card (Plus) ----------

let snapFiles = [];      // up to two photos: front, then back
let snapPreviews = [];   // object URLs for the thumbnails
let reading = false;

function renderSnap() {
  snapPreviews.forEach((u) => URL.revokeObjectURL(u));
  snapPreviews = snapFiles.map((f) => URL.createObjectURL(f));
  const box = $('[data-snap-photos]');
  box.hidden = !snapFiles.length;
  box.replaceChildren(...snapPreviews.map((url, i) => {
    const fig = document.createElement('figure');
    const img = document.createElement('img');
    img.src = url;
    img.alt = i ? 'Back of the card' : 'Front of the card';
    const cap = document.createElement('figcaption');
    cap.textContent = i ? 'Back' : snapFiles.length > 1 ? 'Front' : 'Your card';
    fig.append(img, cap);
    return fig;
  }));
  $('[data-snap-add]').hidden = snapFiles.length > 0;
  $('[data-snap-read]').hidden = !snapFiles.length;
  $('[data-snap-more]').hidden = snapFiles.length !== 1;
  $('[data-snap-clear]').hidden = !snapFiles.length;
}

function clearSnap() {
  snapFiles = [];
  renderSnap();
}

async function pickSnap() {
  if (!(await requirePlus('cards'))) return;
  $('[data-snap-input]').click();
}

$('[data-snap-add]').addEventListener('click', () => { openFill(null); pickSnap(); });

// "Paste a link" and "Paste a recipe" each open their own part; tapping again closes it.
function openFill(which) {
  const link = $('[data-fill-panel="link"]');
  const text = $('[data-import-paste]');
  link.hidden = which !== 'link';
  text.open = which === 'text';
  for (const b of document.querySelectorAll('[data-fill]')) b.setAttribute('aria-expanded', String(b.dataset.fill === which));
  if (which === 'link') $('#r-import').focus();
  if (which === 'text') $('#r-import-text').focus();
}
for (const b of document.querySelectorAll('[data-fill]')) {
  b.addEventListener('click', () => openFill(b.getAttribute('aria-expanded') === 'true' ? null : b.dataset.fill));
}
// When reading a link falls back to pasting, the paste box opens: keep its button in step.
$('[data-import-paste]').addEventListener('toggle', () => {
  const open = $('[data-import-paste]').open;
  $('[data-fill="text"]').setAttribute('aria-expanded', String(open));
});
$('[data-snap-more]').addEventListener('click', () => $('[data-snap-input]').click());
$('[data-snap-clear]').addEventListener('click', () => { clearSnap(); showImportMessage(''); });
$('[data-snap-input]').addEventListener('change', (event) => {
  const picked = [...event.target.files].filter((f) => /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name));
  event.target.value = '';
  if (!picked.length) return;
  snapFiles = [...snapFiles, ...picked].slice(0, 2);
  renderSnap();
  showImportMessage(snapFiles.length === 1 ? 'Got it. If the recipe continues on the back, add that too.' : '');
});

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function readSnap() {
  if (reading || !snapFiles.length) return;
  if (!(await requirePlus('cards'))) return;
  if (isDirty() && !(await confirmDialog({
    title: 'Replace what you’ve typed?',
    text: 'Filling in from the recipe card replaces what’s on this card so far.',
    yes: 'Replace it',
  }))) return;
  reading = true;
  const button = $('[data-snap-read]');
  button.disabled = true;
  button.textContent = 'Reading the card…';
  showImportMessage('This can take up to 30 seconds.');
  const files = [...snapFiles];
  try {
    const images = [];
    for (const file of files) images.push({ mimeType: 'image/jpeg', data: await toBase64(await shrinkPhoto(file)) });
    const found = await callServer('readRecipeCard', { images });
    fillCard({ ...found, source: '', sourceUrl: '', importedFrom: '' });
    filledBy = 'card';
    clearSnap();
    const unsure = [...found.ingredients, ...found.directions, found.title].some((t) => String(t).includes('[?]'));
    showImportMessage(unsure
      ? 'Filled in from your card. A few words were hard to read and are marked [?]. Fix those, then Save card.'
      : 'Filled in from your card. Check it over, then Save card.', 'success');
    form.elements.title.focus();
    // Keep the card itself as the recipe's picture, so the handwriting stays with it.
    addPhoto(files[0]);
  } catch (error) {
    console.error(error);
    const message = String(error?.message || '');
    const known = /^functions\/(invalid-argument|permission-denied|not-found|failed-precondition|resource-exhausted|unavailable|internal)$/.test(error?.code || '');
    showImportMessage(known && message ? message : error instanceof PhotoError ? error.message
      : 'Couldn’t read the card just now. Check your connection and try again.', 'error');
  } finally {
    reading = false;
    button.disabled = false;
    button.textContent = 'Read this card';
  }
}

$('[data-snap-read]').addEventListener('click', readSnap);
$('[data-import-text-go]').addEventListener('click', importFromText);
$('[data-import-go]').addEventListener('click', importFromLink);
$('#r-import').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    importFromLink();
  }
});

// ---------- Save, cancel, delete ----------

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('#r-quick').value.trim()) addQuickLines();
  if (!current.title.trim()) {
    showMessage('Give the card a title first.', 'error');
    form.elements.title.focus();
    return;
  }
  // A new card on the Free plan: up to 25 (editing existing cards is always fine).
  if (!current.id && !(await canAddRecipe(currentUser(), recipes))) {
    showMessage('Your box is full on the Free plan (25 cards). Upgrade to Plus for unlimited cards; nothing you’ve saved is affected.', 'error');
    openUpgrade('recipes');
    return;
  }
  // Filled in by RebzList: one gentle check before it's saved.
  if (needsReview) {
    const ok = await confirmDialog({
      title: 'Did you look it over?',
      text: 'Cards filled in from a photo or a website can have mistakes, especially in the amounts and units. Check the ingredients and steps, then save.',
      yes: 'It looks right, save',
      no: 'Keep checking',
    });
    if (!ok) {
      $('[data-ingredients]').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    needsReview = false;
  }
  const button = $('[data-save]');
  button.disabled = true;
  try {
    if (photoBusy) {
      showMessage('Wait a moment for the photo to finish uploading, then save.', 'error');
      return;
    }
    const before = current.id ? recipes.find((r) => r.id === current.id) : null;
    const isNew = !current.id;
    const id = await saveRecipe(uid, current);
    reachMilestone(uid, 'recipe');
    // V5 (A009): Plus features count once the card they filled in is saved.
    if (filledBy) notePlusUse(uid, filledBy);
    if (photoUploaded && current.photoPath) notePlusUse(uid, 'photo');
    if (isNew && recipes.filter((r) => !r.sample).length + 1 > FREE_LIMIT_FOR_MEASURE) notePlusUse(uid, 'over25');
    noteSharedAction(uid);
    // The old uploaded photo goes once the card no longer uses it.
    if (before?.photoPath && before.photoPath !== current.photoPath) deletePhoto(before.photoPath);
    unsavedUploads.delete(current.photoPath);
    discardUnsavedUploads();
    // A card with a share link: the shared page shows the edits too.
    if (before?.shareId) {
      try {
        await updateSharedPage(uid, { ...current, id, shareId: before.shareId });
        if (current.photoPath) keepPhotos.add(current.photoPath);
      } catch (error) {
        console.error('Shared page not updated', error);
      }
    }
    await refreshList();
    // Reloading the card can show or hide parts above the Save button (the "Fill in the card" strip,
    // the new card in the list), which used to make the page jump. Keep the Save button where it was.
    // On a phone with the Save bar pinned to the screen, nothing needs to move: the bar unpins
    // where it is and the message at the bottom confirms the save.
    const pinned = form.classList.contains('is-dirty') && narrow.matches;
    const anchorTop = button.getBoundingClientRect().top;
    load(recipes.find((r) => r.id === id) || { ...current, id });
    form.classList.remove('is-dirty');
    if (!pinned) window.scrollBy(0, button.getBoundingClientRect().top - anchorTop);
    savedFeedback(id, isNew, { pinned });
  } catch (error) {
    console.error(error);
    showMessage('Couldn’t save just now. Check your connection and try again.', 'error');
  } finally {
    button.disabled = false;
  }
});

$('[data-cancel]').addEventListener('click', async () => {
  // Nothing changed: Cancel goes back to the list of cards, like "‹ All cards".
  if (!isDirty()) {
    if (narrow.matches) {
      if (history.state?.card) history.back();
      else showList();
    }
    return;
  }
  if (!(await confirmDialog({ title: 'Undo your changes?', text: 'This card goes back to how it was last saved.', yes: 'Undo changes' }))) return;
  load(current.id ? recipes.find((r) => r.id === current.id) : blankRecipe());
});

$('[data-delete]').addEventListener('click', () => {
  if (current.id) deleteCard(recipes.find((r) => r.id === current.id) || current);
});

/** Deletes a card (after asking), from the editor or from the card list's press-and-hold menu. */
async function deleteCard(saved) {
  const ok = await confirmDialog({
    title: 'Delete this card?',
    text: `“${saved.title}” moves to Recently deleted, where it can be restored for 30 days.`,
    yes: 'Delete card',
  });
  if (!ok) return;
  const wasOpen = saved.id === current.id;
  try {
    await deleteRecipe(uid, saved.id);
    // Its share link stops working; the photo stays until the card is gone for good.
    if (saved.shareId) removeSharedPage(saved.shareId).catch((error) => console.error('Shared page not removed', error));
    await refreshList();
    refreshTrashButton();
    if (wasOpen) {
      load(blankRecipe());
      // Back to the card list (on a phone) or the top of the page.
      if (narrow.matches) {
        if (history.state?.card) history.back();
        else showList({ push: false });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      renderIndex();
    }
    toast(`Deleted “${saved.title || 'the card'}”.`, { label: 'Undo', run: () => undoDelete(saved.id) });
  } catch (error) {
    console.error(error);
    showMessage('Couldn’t delete just now. Try again.', 'error');
  }
}

// ---------- Recently deleted ----------

async function undoDelete(id) {
  try {
    await restoreRecipe(uid, id);
    await refreshList();
    refreshTrashButton();
    const back = recipes.find((r) => r.id === id);
    if (back) switchTo(back);
    toast(`Restored “${back?.title || 'the card'}”.`);
  } catch (error) {
    console.error(error);
    toast('Couldn’t restore it just now. Try again from Recently deleted.');
  }
}

async function refreshTrashButton() {
  try {
    const deleted = await listDeleted(uid);
    $('[data-trash-open]').hidden = !deleted.length;
    $('[data-trash-open]').textContent = `Recently deleted (${deleted.length})`;
    return deleted;
  } catch (error) {
    console.error('Couldn’t check Recently deleted', error);
    return [];
  }
}

// Cards deleted over 30 days ago go for good, with their photos.
async function tidyDeleted() {
  try {
    const old = await clearOldDeleted(uid);
    for (const r of old) if (r.photoPath) deletePhoto(r.photoPath);
  } catch (error) {
    console.error('Old deleted cards not cleared', error);
  }
  refreshTrashButton();
}

const trashDialog = $('[data-trash]');
$('[data-trash-open]').addEventListener('click', async () => {
  $('[data-trash-message]').textContent = '';
  await renderTrash();
  trashDialog.showModal();
});
$('[data-trash-close]').addEventListener('click', () => trashDialog.close());

async function renderTrash() {
  const deleted = await refreshTrashButton();
  const list = $('[data-trash-list]');
  if (!deleted.length) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Nothing here right now.';
    return list.replaceChildren(p);
  }
  list.replaceChildren(...deleted.map((r) => {
    const li = document.createElement('li');
    li.className = 'trash-row';
    const text = document.createElement('div');
    const title = document.createElement('p');
    title.className = 'trash-title';
    title.textContent = r.title || 'Untitled card';
    const when = document.createElement('p');
    when.className = 'trash-when';
    const date = r.deletedAt?.toDate?.();
    const left = date ? Math.max(0, 30 - Math.floor((Date.now() - date.getTime()) / 86400000)) : 30;
    when.textContent = [
      date ? `Deleted ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'Deleted',
      inFamily && r.deletedBy?.name ? `by ${r.deletedBy.name}` : '',
    ].filter(Boolean).join(' ') + ` · ${left} day${left === 1 ? '' : 's'} left`;
    text.append(title, when);
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'btn btn-outline';
    restore.textContent = 'Restore';
    restore.addEventListener('click', async () => {
      restore.disabled = true;
      try {
        await restoreRecipe(uid, r.id);
        await refreshList();
        await renderTrash();
        $('[data-trash-message]').className = 'message success';
        $('[data-trash-message]').textContent = `Restored “${r.title}”. It’s back in your box.`;
      } catch (error) {
        console.error(error);
        restore.disabled = false;
        $('[data-trash-message]').className = 'message error';
        $('[data-trash-message]').textContent = 'Couldn’t restore it just now. Try again.';
      }
    });
    li.append(text, restore);
    return li;
  }));
}

// Warn before closing the tab with unsaved changes.
window.addEventListener('beforeunload', (event) => {
  if (isDirty()) event.preventDefault();
});

function snapshot() {
  return JSON.stringify(cleanRecipe(current));
}
// Phones pin Save and Cancel to the bottom of the screen while there are unsaved changes.
let dirtyCheck = 0;
function updateDirty() {
  cancelAnimationFrame(dirtyCheck);
  dirtyCheck = requestAnimationFrame(() => form.classList.toggle('is-dirty', !!isDirty()));
}
for (const type of ['input', 'change', 'click']) form.addEventListener(type, updateDirty);

function isDirty() {
  return uid && snapshot() !== savedSnapshot;
}

// ---------- Small helpers ----------

/** The Directions box grows to show every step, so nothing hides below a scroll bar. */
function fitDirections() {
  const box = form.elements.directions;
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + 2}px`;
}

function showMessage(text, kind = '') {
  const el = $('[data-editor-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
}

// After a save: the button says so, the card glows in the list, and a bar offers what's next.
function savedFeedback(id, isNew, { pinned = false } = {}) {
  const button = $('[data-save]');
  button.textContent = '✓ Saved';
  button.classList.add('is-saved');
  clearTimeout(savedFeedback.timer);
  savedFeedback.timer = setTimeout(() => { button.textContent = 'Save card'; button.classList.remove('is-saved'); }, 2500);

  const item = $(`[data-index] .index-item[data-id="${CSS.escape(id)}"]`);
  if (item) {
    item.classList.remove('just-saved');
    void item.offsetWidth; // restart the glow
    item.classList.add('just-saved');
    const list = item.closest('[data-index]');
    // Bring it into view inside the list only (the page itself doesn't move).
    if (list && list.scrollHeight > list.clientHeight) list.scrollTop = item.offsetTop - list.clientHeight / 2;
  }

  const title = recipes.find((r) => r.id === id)?.title || 'Your card';
  const view = { label: 'View card', run: () => { location.href = `recipe.html?id=${encodeURIComponent(id)}&from=box`; } };
  if (!isNew) toast('Changes saved', [view], 6000);
  else toast(`${title} is in your box`, [
    view,
    { label: 'Add to menu', run: () => addToMenu(id, title) },
    { label: 'New card', run: () => switchTo(blankRecipe()) },
  ], 8000);
  // Keep "✓ Saved" visible just above the bar (not when the Save bar was pinned on a phone).
  if (pinned) return;
  const bar = document.querySelector('.toast');
  const gap = button.getBoundingClientRect().bottom - (bar ? bar.getBoundingClientRect().top - 12 : innerHeight);
  if (gap > 0) window.scrollBy({ top: gap, behavior: 'smooth' });
}

async function addToMenu(id, title) {
  try {
    const menu = await getMenu(uid);
    if (!menu.some((m) => m.recipeId === id)) menu.push({ recipeId: id, times: 1 });
    await saveMenu(uid, menu);
    try { sessionStorage.setItem('rebzlist.menuChanged', String(Date.now())); } catch { /* ignore */ }
    toast(`${title} is on the menu`);
  } catch (error) {
    console.error(error);
    toast('Couldn’t add it to the menu just now. Try again from the Cookbook.');
  }
}

let toastTimer;
/** A short message at the bottom; actions is one { label, run } or a list of them. */
function toast(text, actions = null, ms = null) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  const list = actions ? [].concat(actions) : [];
  const words = document.createElement('span');
  words.className = 'toast-text';
  words.textContent = text;
  el.append(words);
  if (list.length > 1) el.classList.add('toast-wide');
  for (const action of list) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-action';
    b.textContent = action.label;
    b.addEventListener('click', () => { el.remove(); action.run(); });
    el.append(b);
  }
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), ms ?? (list.length ? 10000 : 5000));
}

function confirmDialog({ title, text, yes, no = 'Cancel' }) {
  const dialog = $('[data-confirm]');
  $('[data-confirm-title]').textContent = title;
  $('[data-confirm-text]').textContent = text;
  $('[data-confirm-yes]').textContent = yes;
  $('[data-confirm-no]').textContent = no;
  return new Promise((resolve) => {
    const finish = (answer) => {
      dialog.close();
      $('[data-confirm-yes]').onclick = null;
      $('[data-confirm-no]').onclick = null;
      dialog.onclose = null;
      resolve(answer);
    };
    $('[data-confirm-yes]').onclick = () => finish(true);
    $('[data-confirm-no]').onclick = () => finish(false);
    dialog.onclose = () => resolve(false);
    dialog.showModal();
  });
}


// ---------- Send several recipes at once ----------

const SEND_RECENT = 'rebzlist.sendRecent'; // shared with the single-recipe Send on the recipe page
const SEND_FROM = 'rebzlist.sendFrom';
let selecting = false;
const picked = new Map(); // id -> recipe, in the order chosen
const batchDialog = $('[data-batch-send]');

function remembered(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function keep(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

function setSelecting(on) {
  selecting = on;
  picked.clear();
  document.querySelector('.box-index').classList.toggle('selecting', on);
  document.body.classList.toggle('has-select-bar', on);
  $('[data-select-bar]').hidden = !on;
  $('[data-select-open]').hidden = on;
  $('[data-select-tip]').hidden = !on;
  $('[data-index-tip]').hidden = on;
  updateSelectBar();
  renderIndex();
}

function togglePick(recipe, item) {
  if (picked.has(recipe.id)) picked.delete(recipe.id);
  else if (picked.size >= MAX_BATCH) {
    $('[data-select-count]').textContent = `Up to ${MAX_BATCH} at a time`;
    return;
  } else picked.set(recipe.id, recipe);
  item.classList.toggle('is-picked', picked.has(recipe.id));
  item.setAttribute('aria-pressed', String(picked.has(recipe.id)));
  updateSelectBar();
}

function updateSelectBar() {
  const n = picked.size;
  $('[data-select-count]').textContent = n ? `${n} selected` : 'Tap recipes to choose them';
  $('[data-select-send]').disabled = !n;
  $('[data-select-delete]').disabled = !n;
}

// Delete the chosen cards together: they go to Recently deleted, with one Undo for all.
$('[data-select-delete]').addEventListener('click', async () => {
  const list = [...picked.values()];
  if (!list.length) return;
  const one = list.length === 1;
  const ok = await confirmDialog({
    title: one ? 'Delete this card?' : `Delete ${list.length} cards?`,
    text: one
      ? `“${list[0].title}” moves to Recently deleted, where it can be restored for 30 days.`
      : `They move to Recently deleted, where they can be restored for 30 days.`,
    yes: one ? 'Delete card' : `Delete ${list.length} cards`,
  });
  if (!ok) return;
  const done = [];
  for (const saved of list) {
    try {
      await deleteRecipe(uid, saved.id);
      if (saved.shareId) removeSharedPage(saved.shareId).catch((error) => console.error('Shared page not removed', error));
      done.push(saved);
    } catch (error) {
      console.error(error);
    }
  }
  const openWasDeleted = done.some((r) => r.id === current.id);
  setSelecting(false);
  await refreshList();
  refreshTrashButton();
  if (openWasDeleted) load(blankRecipe());
  renderIndex();
  const failed = list.length - done.length;
  if (!done.length) return toast('Couldn’t delete just now. Try again.');
  toast(failed ? `Deleted ${done.length}. ${failed} couldn’t be deleted; try again.` : (done.length === 1 ? `Deleted “${done[0].title || 'the card'}”.` : `Deleted ${done.length} cards.`),
    { label: 'Undo', run: () => undoDeleteMany(done.map((r) => r.id)) });
});

async function undoDeleteMany(ids) {
  try {
    for (const id of ids) await restoreRecipe(uid, id);
    await refreshList();
    refreshTrashButton();
    renderIndex();
    toast(ids.length === 1 ? 'Card restored.' : `${ids.length} cards restored.`);
  } catch (error) {
    console.error(error);
    toast('Couldn’t undo just now. Open Recently deleted to restore them.');
  }
}

$('[data-select-open]').addEventListener('click', () => {
  // On a phone the list and the card are two screens: choosing happens on the list.
  if (document.querySelector('.box-layout')?.dataset.screen === 'card') $('[data-back]')?.click();
  setSelecting(true);
});
$('[data-select-cancel]').addEventListener('click', () => setSelecting(false));

$('[data-select-send]').addEventListener('click', async () => {
  const list = [...picked.values()];
  if (!list.length) return;
  const what = $('[data-batch-what]');
  const names = list.slice(0, 4).map((r) => r.title || 'Untitled');
  what.replaceChildren(`${list.length} recipe${list.length === 1 ? '' : 's'}: `);
  names.forEach((n, i) => {
    const em = document.createElement('em');
    em.textContent = n;
    what.append(em, i < names.length - 1 ? ', ' : '');
  });
  if (list.length > names.length) what.append(` and ${list.length - names.length} more`);
  $('[data-batch-heading]').textContent = list.length === 1 ? 'Send a recipe' : `Send ${list.length} recipes`;
  $('[data-batch-submit]').textContent = list.length === 1 ? 'Send recipe' : 'Send recipes';
  $('#batch-recent').replaceChildren(...remembered(SEND_RECENT, []).map((e) => new Option(e)));
  $('#batch-note').value = '';
  batchMessage('');
  $('[data-batch-form]').hidden = false;
  $('[data-batch-done]').hidden = true;
  let from = remembered(SEND_FROM, '');
  if (!from) {
    const { familyName } = await getProfile(uid).catch(() => ({}));
    from = familyName ? `The ${familyName} family` : '';
  }
  $('#batch-from').value = from;
  batchDialog.showModal();
  $('#batch-to').focus();
});

batchDialog.querySelectorAll('[data-batch-close]').forEach((b) => b.addEventListener('click', () => batchDialog.close()));
batchDialog.addEventListener('close', () => {
  if (!$('[data-batch-done]').hidden) setSelecting(false); // sent: leave choosing mode
});

$('[data-batch-form]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const user = currentUser();
  const to = normalEmail($('#batch-to').value);
  const fromName = $('#batch-from').value.trim();
  if (!looksLikeEmail(to)) return batchMessage('Enter their email address, like sue@example.com.', 'error', '#batch-to');
  if (to === normalEmail(user?.email)) return batchMessage('That’s your own email. Enter the address of the person you’re sending to.', 'error', '#batch-to');
  if (!fromName) return batchMessage('Add who they’re from, so they know.', 'error', '#batch-from');
  const list = [...picked.values()];
  const button = $('[data-batch-submit]');
  button.disabled = true;
  batchMessage('Sending…');
  try {
    await sendRecipes(user, uid, list, { toEmail: to, fromName, note: $('#batch-note').value });
    keep(SEND_FROM, fromName);
    keep(SEND_RECENT, [to, ...remembered(SEND_RECENT, []).filter((e) => e !== to)].slice(0, 8));
    $('[data-batch-done-text]').textContent = list.length === 1
      ? `Sent “${list[0].title}” to ${to}.`
      : `Sent ${list.length} recipes to ${to}. They’ll find them together under “Sent to you.”`;
    $('[data-batch-form]').hidden = true;
    $('[data-batch-done]').hidden = false;
  } catch (error) {
    console.error(error);
    batchMessage('They couldn’t be sent just now. Check your connection and try again.', 'error');
  } finally {
    button.disabled = false;
  }
});

function batchMessage(text, kind = '', focus = '') {
  const el = $('[data-batch-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
  if (focus) $(focus).focus();
}
