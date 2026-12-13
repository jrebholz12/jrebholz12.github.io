// Reading a recipe someone copied from a web page, an email or a text, and pasted as one block.
// Finds the title, servings, cuisine, ingredient lines and steps. Works best when the text has
// "Ingredients" and "Directions" headings (most sites do); without them, short lines that start with
// an amount count as ingredients and longer sentences as steps.

const HEADINGS = {
  ingredients: /^(ingredients?|what you(?:'|’)ll need|you(?:'|’)ll need)\s*:?$/i,
  directions: /^(directions?|instructions?|method|steps|preparation|how to make( it)?|to make)\s*:?$/i,
  notes: /^(notes?|tips?|recipe notes?|cook(?:'|’)s notes?|chef(?:'|’)s notes?|notes? and tips|variations?|storage)\s*:?$/i,
  stop: /^(nutrition( facts| information)?|nutrition per serving|reviews?|comments?|did you make (this|it)\??|related recipes?|more recipes|you might also like|similar recipes)\b/i,
};

// Page clutter that comes along when a recipe is copied.
const JUNK = [
  /^(print|pin|save|share|email|rate|jump to recipe|jump to video|print recipe|pin recipe|save recipe|rate this recipe|add to collection|add photo|i made it|cook mode|watch( the)? video)\b.{0,20}$/i,
  /^\d(\.\d)?\s*(from|out of)\s*\d/i, // 4.8 from 120 votes
  /^\(?\d[\d,]*\s*(ratings?|reviews?|votes?|photos?)\)?$/i,
  /^(prep|cook|total|active|inactive|rest(ing)?|chill|bake|additional)\s*time\s*:?/i,
  /^(prep|cook|total|additional)\s*:?\s*\d/i,
  /^(course|keyword|author|calories|equipment|diet|method|difficulty)\s*:/i,
  /^(original recipe|ingredient amounts are|this recipe was developed|the ingredient list now)/i,
  /^(\d+x|1x\s*2x\s*3x|us customary|metric)$/i,
  /^(step\s*)?\d{1,2}$/i, // "Step 1" on its own line
  /^advertisement$/i,
];

const UNIT_WORDS = 'cups?|c\\.|tablespoons?|tbsps?|tbs|tsps?|teaspoons?|t\\.|ounces?|oz|pounds?|lbs?|grams?|g|kg|ml|liters?|l|pints?|quarts?|qts?|gallons?|cloves?|cans?|packages?|pkgs?|sticks?|slices?|pinch(es)?|dash(es)?|bunch(es)?|heads?|stalks?|sprigs?|large|medium|small|whole|handful|jars?|bottles?|bags?|boxes?|envelopes?';
const AMOUNT_START = new RegExp(`^(?:[\\d¼½¾⅓⅔⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚]|a\\s+(?:${UNIT_WORDS})\\b|one\\b|two\\b|three\\b|half\\b|(?:${UNIT_WORDS})\\s)`, 'i');
const NO_AMOUNT = /^(salt|pepper|salt and pepper|kosher salt|black pepper|freshly ground|cooking spray|oil for|water|ice|fresh |chopped |optional|to taste|for (serving|garnish|frying|the pan))/i;

function tidy(line) {
  return line
    .replace(/[ \t]+/g, ' ')
    .replace(/^[\s▢☐□■●•◦▪︎✓✔\-–—*·]+/, '') // checkboxes and bullets
    .replace(/\s+/g, ' ')
    .trim();
}

const isJunk = (line) => JUNK.some((re) => re.test(line));
const looksLikeIngredient = (line) => line.length <= 140 && (AMOUNT_START.test(line) || NO_AMOUNT.test(line)) && !/[.!?]\s+[A-Z]/.test(line);
const looksLikeStep = (line) => line.length > 25 && /[a-z]/.test(line) && (/[.!?)]$/.test(line) || line.split(' ').length >= 8);
// "For the sauce:" and similar sub-headings inside a list.
const isSubheading = (line) => /:$/.test(line) && line.length <= 60 && !/^\d/.test(line);

/** { title, servings, cuisine, ingredients: [lines], directions: [steps], notes, found } */
export function parseRecipeText(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(tidy).filter(Boolean);
  const result = { title: '', servings: null, cuisine: '', ingredients: [], directions: [], notes: '', found: false };
  if (!lines.length) return result;

  // Details that can appear anywhere near the top.
  const top = lines.slice(0, 60);
  top.forEach((line, i) => {
    // "Servings:" with the number on the next line, as many sites lay it out.
    const label = /^(?:serves|servings|yield|yields|makes)\s*:?$/i.test(line) ? top[i + 1] || '' : '';
    const serves = line.match(/^(?:serves|servings|yield|yields|makes|serving size)\s*:?\s*(?:about\s*)?(\d{1,3})/i)
      || line.match(/^(\d{1,3})\s*servings?$/i)
      || line.match(/\byields?\s+(\d{1,3})\s+servings?\b/i)
      || label.match(/^(\d{1,3})\b/);
    if (serves && !result.servings) result.servings = parseInt(serves[1], 10);
    const cuisine = line.match(/^cuisine\s*:\s*(.{2,60})$/i);
    if (cuisine && !result.cuisine) result.cuisine = cuisine[1].split(/[,;]/)[0].trim();
  });

  // Split into sections by headings.
  let section = 'top';
  const parts = { top: [], ingredients: [], directions: [], notes: [] };
  let sawHeading = false;
  for (const line of lines) {
    if (HEADINGS.stop.test(line) && sawHeading) break;
    const heading = ['ingredients', 'directions', 'notes'].find((h) => HEADINGS[h].test(line));
    if (heading) {
      section = heading;
      sawHeading = true;
      continue;
    }
    if (isJunk(line)) continue;
    if (/^(serves|servings|yield|yields|makes|cuisine)\s*:?\s*\S/i.test(line) && line.length < 60) continue;
    parts[section].push(line);
  }

  // Title: the first plain line before the recipe starts.
  const titleLine = parts.top.find((l) => l.length >= 3 && l.length <= 100 && !looksLikeIngredient(l) && !/^(by |posted|updated|published|recipe by)/i.test(l));
  result.title = titleLine || '';

  if (parts.ingredients.length || parts.directions.length) {
    result.ingredients = parts.ingredients.filter((l) => !isSubheading(l));
    result.directions = parts.directions.filter((l) => !isSubheading(l) || l.length > 60);
    // Ingredients pasted without a Directions heading: the sentences after them are the steps.
    if (!result.directions.length) {
      const firstStep = result.ingredients.findIndex((l) => !looksLikeIngredient(l) && looksLikeStep(l));
      if (firstStep > 0) result.directions = result.ingredients.splice(firstStep);
    }
  } else {
    // No headings at all: sort lines by what they look like.
    const body = parts.top.filter((l) => l !== titleLine);
    for (const line of body) {
      if (looksLikeIngredient(line) && !result.directions.length) result.ingredients.push(line);
      else if (looksLikeStep(line)) result.directions.push(line);
    }
  }
  result.notes = parts.notes.join('\n').slice(0, 5000);
  result.found = result.ingredients.length > 0 || result.directions.length > 0;
  return result;
}
