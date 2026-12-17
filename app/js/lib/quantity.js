// Reading and writing amounts ("1 1/2", "½", "1.5", "2-3") and whole ingredient lines
// ("1 1/2 cups shredded cheese"). No Firebase here, so it can be tested on its own.

import { findUnit, normalizeUnit } from './units.js';

const UNICODE_FRACTIONS = {
  '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅐': 1 / 7, '⅑': 1 / 9, '⅒': 1 / 10, '⅓': 1 / 3, '⅔': 2 / 3,
  '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅛': 1 / 8, '⅜': 3 / 8,
  '⅝': 5 / 8, '⅞': 7 / 8,
};
const UNICODE_CLASS = Object.keys(UNICODE_FRACTIONS).join('');

// One number: "1", "1.5", ".5", "1/2", "1 1/2", "1½", "½".
const NUMBER = `(?:\\d+\\s*[${UNICODE_CLASS}]|\\d+\\s+\\d+\\s*/\\s*\\d+|\\d+\\s*/\\s*\\d+|\\d*\\.\\d+|\\d+|[${UNICODE_CLASS}])`;
// An amount: a number, or a range of two ("2-3", "2 to 3", "2 or 3").
const AMOUNT = new RegExp(`^(${NUMBER})(?:\\s*(?:-|–|—|to|or)\\s*(${NUMBER}))?`, 'i');

// Spelled-out amounts at the start of a line: "One 3-pound chuck roast", "Two cans …".
const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12 }; // not "half": half and half is a dairy item
const WORD_AMOUNT = new RegExp(`^(${Object.keys(WORD_NUMBERS).join('|')})\\b\\s+(?=\\S)`, 'i');

function numberValue(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  let m;
  if ((m = t.match(new RegExp(`^(\\d+)\\s*([${UNICODE_CLASS}])$`)))) return +m[1] + UNICODE_FRACTIONS[m[2]];
  if (UNICODE_FRACTIONS[t] != null) return UNICODE_FRACTIONS[t];
  if ((m = t.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/))) return +m[3] ? +m[1] + +m[2] / +m[3] : null;
  if ((m = t.match(/^(\d+)\s*\/\s*(\d+)$/))) return +m[2] ? +m[1] / +m[2] : null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads a typed amount. Returns { amount, amountText }:
 *  amount     — the number used for math (a range uses its larger end), or null if there isn't one
 *  amountText — what the person typed, tidied, so it reads the way they wrote it
 */
export function parseAmount(text) {
  const amountText = String(text ?? '').trim().replace(/\s+/g, ' ');
  if (!amountText) return { amount: null, amountText: '' };
  const m = amountText.match(AMOUNT);
  if (!m || m[0].length !== amountText.length) return { amount: null, amountText };
  const low = numberValue(m[1]);
  const high = m[2] ? numberValue(m[2]) : null;
  const amount = high ?? low;
  return { amount: amount != null && amount > 0 ? amount : null, amountText };
}

const FRACTIONS = [
  [0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'],
  [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, ''],
];

/** Writes a number the way a recipe would: 1.5 → "1 1/2", 0.33 → "1/3", 2 → "2". */
export function formatAmount(value) {
  if (value == null || !Number.isFinite(value) || value <= 0) return '';
  if (value >= 20) return String(Math.round(value));
  let whole = Math.floor(value);
  const rest = value - whole;
  let best = FRACTIONS[0];
  for (const f of FRACTIONS) if (Math.abs(f[0] - rest) < Math.abs(best[0] - rest)) best = f;
  if (best[0] === 1) whole += 1;
  if (!best[1]) return whole ? String(whole) : '1/8';
  return whole ? `${whole} ${best[1]}` : best[1];
}

/**
 * Splits one typed line into amount, unit and ingredient:
 *  "1 1/2 cups shredded cheese" → { amountText: "1 1/2", amount: 1.5, unit: "cup", name: "shredded cheese" }
 *  "3 limes"                    → { amountText: "3", amount: 3, unit: "", name: "limes" }
 *  "2 ears of corn"             → { ..., unit: "ear", name: "corn" }
 *  "1 (15 oz) can black beans"  → { ..., unit: "can", name: "black beans (15 oz)" }
 *  "salt to taste"              → { amountText: "", amount: null, unit: "", name: "salt to taste" }
 */
const TEA_THINGS = /^(bags?|leaf|leaves|cakes?|biscuits?|cookies?|sandwich(es)?|scones?|breads?|rings?|towels?|lights?|tree|party|cups?|pots?|sets?|kettles?|balls?|bricks?|tins?|blends?|concentrate|syrup)\b/i;

export function parseIngredientLine(line) {
  let rest = String(line ?? '').trim().replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ');
  // Recipe-site leftovers: "pasta (, such as rotini)" and "onion , diced" (a note's comma pasted in
  // next to its bracket), and empty brackets.
  rest = rest.replace(/\(\s*[,;]\s*/g, '(').replace(/\s*[,;]\s*\)/g, ')').replace(/\(\s*\)/g, '')
    .replace(/\s+([,;.])/g, '$1').replace(/\s+/g, ' ').trim();
  if (!rest) return null;

  let amountText = '';
  let amount = null;
  const m = rest.match(AMOUNT);
  const word = m ? null : rest.match(WORD_AMOUNT);
  if (m) {
    ({ amount, amountText } = parseAmount(m[0]));
    rest = rest.slice(m[0].length).trim();
  } else if (word) {
    amount = WORD_NUMBERS[word[1].toLowerCase()];
    amountText = formatAmount(amount);
    rest = rest.slice(word[0].length).trim().replace(/^of\s+/i, '');
  }

  // A size in brackets right after the amount: "1 (15 oz) can ..."
  let size = '';
  const paren = rest.match(/^\(([^)]*)\)\s*/);
  if (paren && amountText) {
    size = paren[1].trim();
    rest = rest.slice(paren[0].length);
  }

  // Other measures after a slash: "cup/1½ sticks/170 grams butter" reads as cup of
  // "butter (1½ sticks, 170 grams)".
  let alsoMeasured = '';
  const slashed = amountText && rest.match(/^([a-zA-Z.]+)((?:\s*\/\s*[\d¼½¾⅓⅔⅛⅜⅝⅞.\-\s]+\s*[a-zA-Z.]+)+)\s+(.+)$/);
  if (slashed) {
    alsoMeasured = slashed[2].split('/').map((x) => x.trim()).filter(Boolean).join(', ');
    rest = `${slashed[1]} ${slashed[3]}`;
  }

  // The unit: try two words first ("fl oz", "fluid ounces"), then one.
  let unit = '';
  if (amountText) {
    const words = rest.split(' ');
    for (const count of [2, 1]) {
      if (words.length <= count) continue; // keep at least one word for the ingredient
      const candidate = words.slice(0, count).join(' ');
      // "tea" means teaspoon ("1 tea salt"), but not when it names a thing: "2 tea bags", "12 tea sandwiches".
      if (count === 1 && /^tea\.?$/i.test(candidate) && TEA_THINGS.test(words[1])) continue;
      if (findUnit(candidate)) {
        unit = normalizeUnit(candidate);
        rest = words.slice(count).join(' ');
        break;
      }
    }
    if (unit) rest = rest.replace(/^of\s+/i, '');
  }

  const notes = [size, alsoMeasured].filter(Boolean).join(', ');
  const name = (notes ? `${rest} (${notes})` : rest).trim();
  return { amountText, amount, unit, name };
}

/** Splits pasted text into ingredient lines, skipping blanks. */
export function parseIngredientLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map(parseIngredientLine)
    .filter((x) => x && x.name);
}
