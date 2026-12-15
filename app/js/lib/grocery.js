// Turns a menu into a grocery list. No Firebase here, so it can be tested on its own.
//
// 1. Scale each ingredient by how many times its recipe is on the menu.
// 2. Merge matching items: same name (ignoring plurals and anything after a comma) and units that can combine.
// 3. Sort each item into a store section.

import { unitInfo, unitKind, unitLabel, findUnit } from './units.js';
import { formatAmount } from './quantity.js';
import { sectionFor } from './sections.js';
import { singular, plural } from './words.js';

export { singular, plural };

/**
 * The name used to match the same ingredient across recipes, and its display form:
 * "Yellow Onions, diced" → { key: "yellow onion", display: "yellow onion" }.
 */
export function ingredientKey(name) {
  let words = String(name ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .split(',')[0]
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  // "garlic cloves" → "garlic": a package or piece word at the end is the unit, not the ingredient.
  const last = words[words.length - 1];
  if (words.length > 1 && findUnit(last)?.kind === 'piece') words = words.slice(0, -1);
  const display = words.join(' ');
  const key = words.map(singular).join(' ');
  return { key, display };
}

// Names that mean the same thing, so they land on one line. Written as matching keys
// (lower case, each word singular — "cilantro leaves" is "cilantro leave").
export const SAME_AS = {
  'parmesan cheese': 'parmesan', 'grated parmesan': 'parmesan', 'grated parmesan cheese': 'parmesan',
  'parmigiano reggiano': 'parmesan', 'parmigiano-reggiano': 'parmesan', 'parmigiano-reggiano cheese': 'parmesan',
  'cheddar cheese': 'cheddar', 'sharp cheddar': 'cheddar', 'sharp cheddar cheese': 'cheddar',
  'shredded cheddar': 'cheddar', 'shredded cheddar cheese': 'cheddar',
  'mozzarella cheese': 'mozzarella', 'shredded mozzarella': 'mozzarella', 'shredded mozzarella cheese': 'mozzarella',
  'feta cheese': 'feta', 'crumbled feta': 'feta', 'monterey jack cheese': 'monterey jack',
  'pepper jack cheese': 'pepper jack', 'swiss cheese': 'swiss', 'provolone cheese': 'provolone',
  'ricotta cheese': 'ricotta', 'gruyere cheese': 'gruyere',
  'scallion': 'green onion', 'spring onion': 'green onion',
  'cilantro leave': 'cilantro', 'fresh cilantro': 'cilantro',
  'fresh parsley': 'parsley', 'flat-leaf parsley': 'parsley', 'italian parsley': 'parsley',
  'fresh basil': 'basil', 'basil leave': 'basil', 'fresh ginger': 'ginger', 'fresh mint': 'mint',
  'large egg': 'egg', 'clove garlic': 'garlic', 'clove of garlic': 'garlic', 'garlic clove': 'garlic',
  'extra virgin olive oil': 'olive oil', 'extra-virgin olive oil': 'olive oil', 'evoo': 'olive oil',
  'all-purpose flour': 'flour', 'all purpose flour': 'flour',
  'granulated sugar': 'sugar', 'white sugar': 'sugar',
  'unsalted butter': 'butter', 'salted butter': 'butter',
  'chicken stock': 'chicken broth', 'vegetable stock': 'vegetable broth', 'beef stock': 'beef broth',
  'ground black pepper': 'black pepper', 'freshly ground black pepper': 'black pepper',
  'garbanzo bean': 'chickpea', 'heavy whipping cream': 'heavy cream', 'whipping cream': 'heavy cream',
  'half n half': 'half and half', 'half-and-half': 'half and half',
};

/**
 * Builds the list. `entries` is [{ recipe, times }]; returns items:
 * { id, key, name, parts: [{ amount, unit }], amountLabel, from: [{ title, times }], section, state }
 */
export function buildItems(entries, overrides = {}, staples = []) {
  const byKey = new Map();
  for (const { recipe, times } of entries) {
    const counted = new Set(); // a recipe that lists an ingredient twice still counts once in "for: …"

    for (const ing of recipe.ingredients || []) {
      if (!ing.name?.trim()) continue;
      const own = ingredientKey(ing.name);
      if (!own.key) continue;
      const key = SAME_AS[own.key] ?? own.key;
      let item = byKey.get(key);
      if (!item) {
        // A merged name is shown as what it merged into ("parmesan cheese" shows as "parmesan").
        item = { key, name: key === own.key ? own.display : key, amounts: [], from: new Map() };
        byKey.set(key, item);
      }
      item.amounts.push({ amount: ing.amount == null ? null : ing.amount * times, unit: ing.unit || '' });
      if (!counted.has(key)) {
        counted.add(key);
        item.from.set(recipe.title, (item.from.get(recipe.title) ?? 0) + times);
      }
    }
  }

  const stapleSet = new Set(staples);
  return [...byKey.values()].map((item) => {
    const parts = combine(item.amounts);
    return {
      id: item.key,
      key: item.key,
      name: item.name,
      parts,
      amountLabel: partsLabel(parts),
      computedLabel: partsLabel(parts),
      displayName: displayName(item.name, parts),
      computedName: displayName(item.name, parts),
      from: [...item.from].map(([title, times]) => ({ title, times })),
      section: sectionFor(item.key, item.name, overrides),
      state: stapleSet.has(item.key) ? 'have' : 'need',
      staple: stapleSet.has(item.key),
      manual: false,
    };
  });
}

/** Adds up amounts that can be combined. Returns one part per kind (or per unit for packages). */
export function combine(amounts) {
  const groups = new Map(); // group key → { kind, total, units:Set }
  for (const { amount, unit } of amounts) {
    if (amount == null) continue;
    const kind = unitKind(unit);
    const groupKey = kind === 'volume' || kind === 'weight' ? kind : `${kind}:${unit}`;
    const g = groups.get(groupKey) ?? { kind, unit, total: 0, units: new Set() };
    g.total += kind === 'volume' || kind === 'weight' ? amount * unitInfo(unit).toBase : amount;
    g.units.add(unit);
    groups.set(groupKey, g);
  }
  const order = { volume: 0, weight: 1, piece: 2, custom: 3, none: 4 };
  return [...groups.values()]
    .sort((a, b) => order[a.kind] - order[b.kind])
    .map((g) => {
      if (g.kind === 'volume') return bestVolume(g.total, g.units);
      if (g.kind === 'weight') return bestWeight(g.total, g.units);
      // You can't buy half an avocado: counts and packages round up to whole ones.
      return { amount: Math.ceil(round(g.total) - 1e-9), unit: g.unit };
    });
}

const METRIC_VOLUME = new Set(['ml', 'l']);
const METRIC_WEIGHT = new Set(['g', 'kg']);

function bestVolume(tsp, units) {
  if ([...units].every((u) => METRIC_VOLUME.has(u))) {
    const ml = tsp / unitInfo('ml').toBase;
    return ml >= 1000 ? { amount: round(ml / 1000), unit: 'l' } : { amount: Math.round(ml), unit: 'ml' };
  }
  // Big amounts read the way they're sold, with the cups alongside: "1 gallon (16 cups)".
  const cups = round(tsp / 48);
  if (cups >= 16) return { amount: roundQuarter(cups / 16), unit: 'gallon', also: cups };
  if (cups >= 8) return { amount: roundQuarter(cups / 4), unit: 'quart', also: cups };
  if (tsp >= 12) return { amount: cups, unit: 'cup' }; // 1/4 cup or more
  if (tsp >= 3) return { amount: round(tsp / 3), unit: 'tbsp' };
  return { amount: round(tsp), unit: 'tsp' };
}

function bestWeight(grams, units) {
  if ([...units].every((u) => METRIC_WEIGHT.has(u))) {
    return grams >= 1000 ? { amount: round(grams / 1000), unit: 'kg' } : { amount: Math.round(grams), unit: 'g' };
  }
  const oz = grams / unitInfo('oz').toBase;
  return oz >= 16 ? { amount: round(oz / 16), unit: 'lb' } : { amount: round(oz), unit: 'oz' };
}

const round = (n) => Math.round(n * 1000) / 1000;
const roundQuarter = (n) => Math.ceil(n * 4 - 1e-9) / 4; // never less than the recipes need

/** "4 cups + 8 oz", "2 cans", "3" — or "" when no amounts were given. */
export function partsLabel(parts) {
  return parts
    .map((p) => [formatAmount(p.amount), unitLabel(p.unit, p.amount)].filter(Boolean).join(' ')
      + (p.also ? ` (${formatAmount(p.also)} ${unitLabel('cup', p.also)})` : ''))
    .join(' + ');
}

/** "onion" with 4 and no unit reads "onions"; with a unit ("2 cans black bean") it stays as is. */
function displayName(name, parts) {
  if (parts.length === 1 && !parts[0].unit && parts[0].amount > 1) {
    const words = name.split(' ');
    // "tub of dip" → "tubs of dip"; otherwise the last word: "yellow onion" → "yellow onions".
    const of = words.indexOf('of');
    const at = of > 0 ? of - 1 : words.length - 1;
    words[at] = plural(words[at]);
    return words.join(' ');
  }
  return name;
}

/**
 * Rebuilding after the menu changes: keeps what the person already did (checked, have-at-home,
 * section moves, items they added by hand) for items that are still on the list.
 */
export function mergeWithPrevious(fresh, previous = []) {
  const old = new Map(previous.filter((i) => !i.manual).map((i) => [i.key, i]));
  const kept = fresh.map((item) => {
    const before = old.get(item.key);
    if (!before) return item;
    // A hand-edited amount stays until the recipes change that item's amount.
    const keepAmount = Boolean(before.amountEdited && before.computedLabel === item.computedLabel);
    return {
      ...item,
      state: before.state,
      reviewed: before.reviewed ?? false,
      section: before.sectionMoved ? before.section : item.section,
      sectionMoved: before.sectionMoved ?? false,
      amountLabel: keepAmount ? before.amountLabel : item.amountLabel,
      amountEdited: keepAmount,
      // A renamed item keeps its new name ("parmesan" → "parmesan, block").
      displayName: before.nameEdited ? before.displayName : item.displayName,
      nameEdited: before.nameEdited ?? false,
    };
  });
  return [...kept, ...previous.filter((i) => i.manual)];
}

/** A short "recipes it's for" line: "Risotto, Enchiladas ×2". */
export function fromLabel(from = []) {
  return from.map((f) => (f.times > 1 ? `${f.title} ×${f.times}` : f.title)).join(', ');
}

/** The list as plain text, for sharing to a phone or copying. Only items still needed. */
export function listAsText(items, sections) {
  const lines = ['Grocery List', ''];
  for (const s of sections) {
    const need = items.filter((i) => i.section === s.id && i.state !== 'have');
    if (!need.length) continue;
    lines.push(s.label.toUpperCase());
    for (const i of need) lines.push(`${i.state === 'got' ? '[x]' : '[ ]'} ${[i.amountLabel, i.displayName].filter(Boolean).join(' ')}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}
