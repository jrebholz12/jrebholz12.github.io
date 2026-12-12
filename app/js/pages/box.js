// Recipe Box page: pick a card from the A–Z index, edit it, save it.

import { initHeader, openSignIn } from '../ui/header.js';
import { onUser } from '../auth.js';
import { listRecipes, saveRecipe, deleteRecipe, cleanRecipe, safeUrl, copyLegacyRecipesOnce } from '../data/recipes.js';
import { parseIngredientLines } from '../lib/quantity.js';
import { UNIT_SUGGESTIONS } from '../lib/units.js';
import { shrinkPhoto, uploadPhoto, deletePhoto as deleteStoredPhoto, findImageFile, PhotoError } from '../data/photos.js';
import { sharedPhotoPaths } from '../data/sharing.js';
import { boxFor } from '../data/family.js';
import { updateSharedPage, removeSharedPage } from '../data/publicRecipes.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const form = $('[data-editor]');
const fields = ['title', 'cuisine', 'servings', 'source', 'sourceUrl', 'photoUrl', 'notes'];
const REMOVE_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

let uid = null;
let recipes = [];          // every card, A to Z
let current = blankRecipe(); // the card in the editor
let savedSnapshot = '';    // what `current` looked like when last loaded or saved
let unsavedUploads = new Set(); // photos uploaded for the open card but not saved with it yet
let photoBusy = false;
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
  $('[data-loading]').hidden = true;
  $('[data-signed-out]').hidden = !!user;
  $('[data-signed-in]').hidden = !user;
  if (!user) return;
  try {
    const copied = await copyLegacyRecipesOnce(user.uid);
    if (copied) toast(`Copied ${copied} recipes from your old recipe box. The old one is unchanged.`);
  } catch (error) {
    console.error('Copying old recipes failed', error);
    toast('Your old recipes couldn’t be copied over yet. They’re safe; try reloading.');
  }
  uid = (await boxFor(user)).boxUid; // in a family box, the shared box
  keepPhotos = await sharedPhotoPaths(uid);
  await refreshList();
  const params = new URLSearchParams(location.search);
  const wanted = params.get('id') && recipes.find((r) => r.id === params.get('id'));
  load(wanted || blankRecipe());
});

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
    item.textContent = r.title;
    if (r.id === current.id) item.setAttribute('aria-current', 'true');
    item.addEventListener('click', () => switchTo(r));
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
$('[data-new]').addEventListener('click', () => switchTo(blankRecipe()));

// ---------- Loading a card into the editor ----------

function blankRecipe() {
  return { id: null, title: '', cuisine: '', servings: '', source: '', sourceUrl: '', photoUrl: '', photoPath: '', notes: '',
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
  load(recipe);
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function load(recipe) {
  discardUnsavedUploads();
  current = structuredClone({
    ...blankRecipe(),
    ...recipe,
    servings: recipe.servings ?? '',
    ingredients: recipe.ingredients?.length
      ? recipe.ingredients.map((i) => ({ amountText: i.amountText ?? '', unit: i.unit ?? '', name: i.name ?? '' }))
      : blankRecipe().ingredients,
  });
  for (const f of fields) form.elements[f].value = current[f] ?? '';
  $('[data-editor-title]').textContent = current.id ? current.title : 'New recipe card';
  $('[data-edited]').textContent = editedText(recipe.updatedAt);
  $('[data-delete]').hidden = !current.id;
  $('[data-view]').hidden = !current.id;
  if (current.id) $('[data-view]').href = `recipe.html?id=${encodeURIComponent(current.id)}`;
  $('#r-quick').value = '';
  showMessage('');
  renderRows();
  $('[data-photo-link]').open = false;
  renderPhoto();
  renderIndex();
  history.replaceState(null, '', current.id ? `?id=${encodeURIComponent(current.id)}` : location.pathname);
  savedSnapshot = snapshot();
}

function editedText(ts) {
  const date = ts?.toDate?.();
  if (!date) return '';
  return `Last edited ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

// ---------- Fields ----------

form.addEventListener('input', (event) => {
  const name = event.target.name;
  if (fields.includes(name)) current[name] = event.target.value;
  if (name === 'photoUrl') {
    current.photoPath = ''; // a web link replaces any uploaded photo
    renderPhoto();
  }
});

function renderPhoto(status = '') {
  const frame = $('[data-photo-frame]');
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
  if (!url) {
    frame.textContent = 'No photo yet';
    return;
  }
  const img = new Image();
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

$('[data-photo-camera]').addEventListener('click', () => $('[data-photo-camera-input]').click());
$('[data-photo-choose]').addEventListener('click', () => $('[data-photo-file-input]').click());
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
  if (file) addPhoto(file);
  else showMessage('Drop a picture file here (JPEG, PNG or a phone photo).', 'error');
});

// Pasting a copied picture anywhere on the page puts it on the card.
document.addEventListener('paste', (event) => {
  if (!uid || $('[data-signed-in]').hidden) return;
  const file = findImageFile(event.clipboardData?.files);
  if (!file) return;
  event.preventDefault();
  addPhoto(file);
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
}

function rowElement(row, index) {
  const wrap = document.createElement('div');
  wrap.className = 'ing-row';
  const make = (key, label, extra = {}) => {
    const input = document.createElement('input');
    input.className = 'field';
    input.value = row[key];
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `${label}, row ${index + 1}`);
    const { list, ...props } = extra;
    Object.assign(input, props);
    if (list) input.setAttribute('list', list);
    input.addEventListener('input', () => { row[key] = input.value; });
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
    // Example text only on the first row, so it doesn't look like real amounts.
    make('amountText', 'Amount', { placeholder: index === 0 ? '1 1/2' : '' }),
    // A counted item ("3 limes") has no unit; showing "each" in grey makes that clear.
    make('unit', 'Unit', { list: 'unit-options', placeholder: row.name ? 'each' : index === 0 ? 'cup' : '' }),
    make('name', 'Ingredient', { placeholder: index === 0 ? 'arborio rice' : '' }),
    remove,
  );
  return wrap;
}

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
  renderRows();
  showMessage(`Added ${lines.length} ingredient${lines.length === 1 ? '' : 's'}. Check they split correctly.`, 'success');
}

$('[data-quick-add]').addEventListener('click', addQuickLines);
$('#r-quick').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    addQuickLines();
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
  const button = $('[data-save]');
  button.disabled = true;
  try {
    if (photoBusy) {
      showMessage('Wait a moment for the photo to finish uploading, then save.', 'error');
      return;
    }
    const before = current.id ? recipes.find((r) => r.id === current.id) : null;
    const id = await saveRecipe(uid, current);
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
    load(recipes.find((r) => r.id === id) || { ...current, id });
    showMessage('Saved.', 'success');
  } catch (error) {
    console.error(error);
    showMessage('Couldn’t save just now. Check your connection and try again.', 'error');
  } finally {
    button.disabled = false;
  }
});

$('[data-cancel]').addEventListener('click', async () => {
  if (!isDirty()) return;
  if (!(await confirmDialog({ title: 'Undo your changes?', text: 'This card goes back to how it was last saved.', yes: 'Undo changes' }))) return;
  load(current.id ? recipes.find((r) => r.id === current.id) : blankRecipe());
});

$('[data-delete]').addEventListener('click', async () => {
  if (!current.id) return;
  const ok = await confirmDialog({
    title: 'Delete this card?',
    text: `“${current.title}” will be removed from your recipe box. This can’t be undone.`,
    yes: 'Delete card',
  });
  if (!ok) return;
  try {
    const saved = recipes.find((r) => r.id === current.id);
    await deleteRecipe(uid, current.id);
    if (saved?.photoPath) deletePhoto(saved.photoPath);
    if (saved?.shareId) removeSharedPage(saved.shareId).catch((error) => console.error('Shared page not removed', error));
    await refreshList();
    load(blankRecipe());
    toast('Card deleted.');
  } catch (error) {
    console.error(error);
    showMessage('Couldn’t delete just now. Try again.', 'error');
  }
});

// Warn before closing the tab with unsaved changes.
window.addEventListener('beforeunload', (event) => {
  if (isDirty()) event.preventDefault();
});

function snapshot() {
  return JSON.stringify(cleanRecipe(current));
}
function isDirty() {
  return uid && snapshot() !== savedSnapshot;
}

// ---------- Small helpers ----------

function showMessage(text, kind = '') {
  const el = $('[data-editor-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
}

let toastTimer;
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 5000);
}

function confirmDialog({ title, text, yes }) {
  const dialog = $('[data-confirm]');
  $('[data-confirm-title]').textContent = title;
  $('[data-confirm-text]').textContent = text;
  $('[data-confirm-yes]').textContent = yes;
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
