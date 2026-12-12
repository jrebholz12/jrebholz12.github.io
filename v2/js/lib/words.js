// Singular and plural forms, for matching "tomatoes" with "tomato" and writing "4 onions".

// Words whose "singular" by the usual rules would be wrong.
const KEEP = new Set(['hummus', 'asparagus', 'couscous', 'molasses', 'swiss', 'grits', 'series', 'species']);

/** tomatoes → tomato, berries → berry, limes → lime, asparagus → asparagus. */
export function singular(word) {
  const w = String(word).toLowerCase();
  if (w.length < 4 || KEEP.has(w) || /(ss|us|is)$/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(oes|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

/** onion → onions, potato → potatoes, avocado → avocados, berry → berries. */
export function plural(word) {
  if (/s$/i.test(word)) return word;
  if (/[^aeiou]y$/i.test(word)) return word.slice(0, -1) + 'ies';
  if (/(potato|tomato|mango)$/i.test(word)) return word + 'es'; // most -o foods just add s: avocados
  if (/(ch|sh|x)$/i.test(word)) return word + 'es';
  return word + 's';
}
