// The master list of units. Recipe cards, the paste-ingredients box and the grocery math all use it.
//
// kind:   'volume' and 'weight' convert within their kind; 'piece' units only combine with themselves.
// toBase: size in the kind's base unit (volume: teaspoons, weight: grams).
// plural: how to write it for more than one (abbreviations stay the same).
// aliases: other ways people write it. Matching ignores case and a trailing period.

const UNITS = [
  // Volume (base: teaspoon)
  { key: 'tsp', kind: 'volume', toBase: 1, aliases: ['t', 'teaspoon', 'teaspoons', 'tsps', 'tsp.', 'tea'] }, // "tea": how some family cards write it
  { key: 'tbsp', kind: 'volume', toBase: 3, aliases: ['T', 'tbs', 'tbl', 'tbsps', 'tablespoon', 'tablespoons', 'tbsp.'] },
  { key: 'fl oz', kind: 'volume', toBase: 6, aliases: ['floz', 'fl. oz', 'fluid ounce', 'fluid ounces'] },
  { key: 'cup', kind: 'volume', toBase: 48, plural: 'cups', aliases: ['c', 'cups', 'c.'] },
  { key: 'pint', kind: 'volume', toBase: 96, plural: 'pints', aliases: ['pt', 'pints'] },
  { key: 'quart', kind: 'volume', toBase: 192, plural: 'quarts', aliases: ['qt', 'quarts'] },
  { key: 'gallon', kind: 'volume', toBase: 768, plural: 'gallons', aliases: ['gal', 'gallons'] },
  { key: 'ml', kind: 'volume', toBase: 0.202884, aliases: ['milliliter', 'milliliters', 'millilitre', 'millilitres', 'mL'] },
  { key: 'l', kind: 'volume', toBase: 202.884, aliases: ['liter', 'liters', 'litre', 'litres', 'L'] },

  // Weight (base: gram)
  { key: 'g', kind: 'weight', toBase: 1, aliases: ['gram', 'grams', 'gr'] },
  { key: 'kg', kind: 'weight', toBase: 1000, aliases: ['kilogram', 'kilograms', 'kilo', 'kilos'] },
  { key: 'oz', kind: 'weight', toBase: 28.3495, aliases: ['ounce', 'ounces', 'oz.'] },
  { key: 'lb', kind: 'weight', toBase: 453.592, aliases: ['lbs', 'pound', 'pounds', 'lb.', 'lbs.'] },

  // Pieces and packages: combine only with the same unit
  { key: 'can', kind: 'piece', plural: 'cans', aliases: ['cans', 'tin', 'tins'] },
  { key: 'jar', kind: 'piece', plural: 'jars', aliases: ['jars'] },
  { key: 'bottle', kind: 'piece', plural: 'bottles', aliases: ['bottles'] },
  { key: 'box', kind: 'piece', plural: 'boxes', aliases: ['boxes'] },
  { key: 'bag', kind: 'piece', plural: 'bags', aliases: ['bags'] },
  { key: 'package', kind: 'piece', plural: 'packages', aliases: ['pkg', 'pkgs', 'pack', 'packs', 'packet', 'packets', 'packages'] },
  { key: 'clove', kind: 'piece', plural: 'cloves', aliases: ['cloves'] },
  { key: 'bunch', kind: 'piece', plural: 'bunches', aliases: ['bunches'] },
  { key: 'head', kind: 'piece', plural: 'heads', aliases: ['heads'] },
  { key: 'stalk', kind: 'piece', plural: 'stalks', aliases: ['stalks', 'rib', 'ribs'] },
  { key: 'sprig', kind: 'piece', plural: 'sprigs', aliases: ['sprigs'] },
  { key: 'ear', kind: 'piece', plural: 'ears', aliases: ['ears'] },
  { key: 'slice', kind: 'piece', plural: 'slices', aliases: ['slices'] },
  { key: 'loaf', kind: 'piece', plural: 'loaves', aliases: ['loaves'] },
  { key: 'stick', kind: 'piece', plural: 'sticks', aliases: ['sticks'] },
  { key: 'pinch', kind: 'piece', plural: 'pinches', aliases: ['pinches'] },
  { key: 'dash', kind: 'piece', plural: 'dashes', aliases: ['dashes'] },
  { key: 'recipe', kind: 'piece', plural: 'recipes', aliases: ['recipes', 'batch', 'batches'] },
];

// Words that mean "no unit, just a count", e.g. the old site's "ea".
const NO_UNIT = new Set(['', 'ea', 'each', 'whole', 'x', 'count', 'piece', 'pieces', 'pc', 'pcs']);

const byKey = new Map(UNITS.map((u) => [u.key, u]));
const lookup = new Map();
for (const u of UNITS) {
  for (const name of [u.key, ...(u.aliases || [])]) {
    // "T" (tablespoon) and "t" (teaspoon) differ only by case, so keep exact case for those two.
    lookup.set(name.length === 1 && /[tT]/.test(name) ? name : name.toLowerCase(), u.key);
  }
}

function clean(text) {
  return String(text ?? '').trim().replace(/\.$/, '').replace(/\s+/g, ' ');
}

/** The known unit for a typed word, or null. */
export function findUnit(text) {
  const t = clean(text);
  if (!t) return null;
  const key = lookup.get(t) ?? lookup.get(t.toLowerCase()) ?? lookup.get(t.toLowerCase() + '.');
  return key ? byKey.get(key) : null;
}

/**
 * Tidies a typed unit: known units become their standard short form ("tablespoons" → "tbsp"),
 * "ea"/"each" become no unit (""), and anything unknown is kept as typed, in lower case.
 */
export function normalizeUnit(text) {
  const t = clean(text);
  if (NO_UNIT.has(t.toLowerCase())) return '';
  return findUnit(t)?.key ?? t.toLowerCase();
}

/** Writes a unit for an amount: 1 can, 2 cans, 2 tbsp. */
export function unitLabel(unit, amount) {
  if (!unit) return '';
  const u = byKey.get(unit);
  if (u?.plural && amount != null && amount > 1) return u.plural;
  return unit;
}

/** 'volume', 'weight', 'piece' for known units; 'custom' for anything else; 'none' for no unit. */
export function unitKind(unit) {
  if (!unit) return 'none';
  return byKey.get(unit)?.kind ?? 'custom';
}

export function unitInfo(unit) {
  return byKey.get(unit) ?? null;
}

/** The standard short forms, in a sensible order, for the suggestions under the unit box. */
export const UNIT_SUGGESTIONS = UNITS.map((u) => u.key);
