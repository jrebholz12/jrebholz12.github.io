// Reading a recipe from a web page, for "Fill in from a link" on the card form.
//
// Most recipe sites describe each recipe in a hidden, standard block (schema.org "Recipe", in
// JSON-LD) so search engines can show recipe cards. We read that block. When a page has none,
// we fall back to the page's title and preview picture, and say so.
//
// Safety: only public http(s) addresses on the normal ports; every address (and every redirect)
// is checked so this can't be pointed at Google's internal network; pages are capped in size and time.

const dns = require('dns').promises;
const net = require('net');

const MAX_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 12000;
const MAX_REDIRECTS = 5;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 RebzList/1.0 (+https://rebzlist.com)';

class ImportError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'bad-link' | 'blocked' | 'unreachable' | 'not-a-page'
  }
}

// ---------- Fetching safely ----------

function privateIPv4(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19));
}

function privateIP(ip) {
  if (net.isIPv4(ip)) return privateIPv4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateIPv4(mapped[1]);
  if (v6.startsWith('::ffff:')) return true; // other mapped forms: refuse rather than guess
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith('ff');
}

async function checkAddress(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new ImportError('bad-link', 'That doesn’t look like a web address. Copy the link from your browser’s address bar and try again.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new ImportError('bad-link', 'Only regular web links (starting with https://) can be imported.');
  }
  if (url.port && !['80', '443'].includes(url.port)) throw new ImportError('bad-link', 'That link can’t be imported.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host.includes('.') || /(^|\.)(localhost|internal|local)$/i.test(host)) {
    throw new ImportError('bad-link', 'That link can’t be imported.');
  }
  let addresses;
  try {
    addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  } catch {
    throw new ImportError('unreachable', 'We couldn’t find that website. Check the link and try again.');
  }
  if (!addresses.length || addresses.some((a) => privateIP(a.address))) {
    throw new ImportError('bad-link', 'That link can’t be imported.');
  }
  return url;
}

async function readCapped(response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

async function fetchPage(raw) {
  let url = await checkAddress(raw);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response;
    try {
      response = await fetch(url, {
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      throw new ImportError('unreachable', timedOut
        ? 'That website took too long to answer. Try again in a minute.'
        : 'We couldn’t reach that website. Check the link and try again.');
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      url = await checkAddress(new URL(response.headers.get('location'), url).href);
      continue;
    }
    if ([401, 403, 429, 503].includes(response.status)) {
      throw new ImportError('blocked', 'That website wouldn’t let RebzList read the recipe. You can still paste the ingredients and steps into the card yourself.');
    }
    if (!response.ok) {
      throw new ImportError('unreachable', response.status === 404
        ? 'That page wasn’t found. Check the link and try again.'
        : 'That website didn’t send the page. Try again in a minute.');
    }
    const type = response.headers.get('content-type') || '';
    if (type && !/html|xml/i.test(type)) {
      throw new ImportError('not-a-page', 'That link isn’t a web page with a recipe (it may be a picture or a file).');
    }
    return { html: await readCapped(response), finalUrl: url.href };
  }
  throw new ImportError('unreachable', 'That link kept redirecting. Try opening it in your browser and copying the final address.');
}

// ---------- Reading the recipe ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', deg: '°', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔',
  frac18: '⅛', eacute: 'é', egrave: 'è', ntilde: 'ñ', uuml: 'ü', ouml: 'ö', auml: 'ä', ccedil: 'ç', times: '×', reg: '®', trade: '™', copy: '©' };

function decode(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return whole; }
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Plain text: tags removed, entities decoded (twice, since some sites encode them twice), spaces tidied. */
function plain(value, max = 1000) {
  let t = String(value ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ');
  t = decode(decode(t));
  return t.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, max);
}

const isType = (node, type) => {
  const t = node && node['@type'];
  return Array.isArray(t) ? t.some((x) => String(x).toLowerCase() === type) : String(t || '').toLowerCase() === type;
};

function findRecipe(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipe(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (isType(node, 'recipe')) return node;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    const found = findRecipe(node[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function jsonBlocks(html) {
  const blocks = [];
  const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const text = m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, '');
    try {
      blocks.push(JSON.parse(text));
    } catch {
      // Some sites leave raw line breaks inside strings; try once more without them.
      try { blocks.push(JSON.parse(text.replace(/[\r\n\t]+/g, ' '))); } catch { /* skip */ }
    }
  }
  return blocks;
}

function meta(html, name) {
  const re = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${name}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  const content = tag?.match(/content\s*=\s*("([^"]*)"|'([^']*)')/i);
  return content ? plain(content[2] ?? content[3], 300) : '';
}

const httpUrl = (value, base) => {
  try {
    const url = new URL(String(value || ''), base);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
};

function imageOf(image, base) {
  if (!image) return '';
  if (Array.isArray(image)) {
    for (const item of image) {
      const url = imageOf(item, base);
      if (url) return url;
    }
    return '';
  }
  if (typeof image === 'object') return httpUrl(image.url || image.contentUrl || image['@id'], base);
  return httpUrl(image, base);
}

function servingsOf(yieldValue) {
  const list = Array.isArray(yieldValue) ? yieldValue : [yieldValue];
  for (const item of list) {
    const n = parseInt(String(item ?? '').match(/\d+/)?.[0], 10);
    if (n > 0 && n < 1000) return n;
  }
  return null;
}

function firstText(value, max) {
  const v = Array.isArray(value) ? value[0] : value;
  return plain(typeof v === 'object' ? v?.name : v, max);
}

/** Steps from a string, a list of strings, HowToStep objects, or HowToSections of steps. */
function stepsOf(instructions) {
  const steps = [];
  const add = (text) => {
    for (const line of plain(text, 4000).split('\n')) {
      const t = line.trim();
      if (!t) continue;
      // One long paragraph: split it into sentences so the steps are readable.
      if (t.length > 400) t.split(/(?<=[.!?])\s+(?=[A-Z])/).forEach((s) => s.trim() && steps.push(s.trim()));
      else steps.push(t);
    }
  };
  const walk = (node, depth = 0) => {
    if (!node || depth > 5) return;
    if (typeof node === 'string') return add(node);
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
    if (typeof node !== 'object') return;
    if (isType(node, 'howtosection') || node.itemListElement) return walk(node.itemListElement, depth + 1);
    add(node.text || node.name || node.description || '');
  };
  walk(instructions);
  // Drop exact repeats (some sites list a step's name and text separately).
  return steps.filter((s, i) => s !== steps[i - 1]).slice(0, 60).map((s) => s.slice(0, 1000));
}

function siteName(html, finalUrl) {
  const named = meta(html, 'og:site_name');
  if (named) return named.slice(0, 120);
  return new URL(finalUrl).hostname.replace(/^www\./, '');
}

/** { title, cuisine, servings, source, sourceUrl, photoUrl, ingredients: [lines], directions: [steps], complete } */
function readRecipe(html, finalUrl) {
  let recipe = null;
  for (const block of jsonBlocks(html)) {
    recipe = findRecipe(block);
    if (recipe) break;
  }
  const source = siteName(html, finalUrl);
  const canonical = httpUrl(meta(html, 'og:url'), finalUrl);
  const sourceUrl = canonical && new URL(canonical).hostname === new URL(finalUrl).hostname ? canonical : finalUrl;
  if (!recipe) {
    return {
      complete: false,
      title: (meta(html, 'og:title') || plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1], 120)).slice(0, 120),
      cuisine: '',
      servings: null,
      source,
      sourceUrl,
      photoUrl: httpUrl(meta(html, 'og:image'), finalUrl),
      ingredients: [],
      directions: [],
    };
  }
  const ingredients = (Array.isArray(recipe.recipeIngredient) ? recipe.recipeIngredient : [recipe.recipeIngredient || recipe.ingredients])
    .flat()
    .map((line) => plain(line, 200).replace(/\n/g, ' '))
    .filter(Boolean)
    .slice(0, 100);
  return {
    complete: true,
    title: plain(recipe.name || meta(html, 'og:title'), 120),
    cuisine: firstText(recipe.recipeCuisine, 60),
    servings: servingsOf(recipe.recipeYield),
    source,
    sourceUrl,
    photoUrl: imageOf(recipe.image, finalUrl) || httpUrl(meta(html, 'og:image'), finalUrl),
    ingredients,
    directions: stepsOf(recipe.recipeInstructions),
  };
}

async function importFromLink(link) {
  const { html, finalUrl } = await fetchPage(link);
  return readRecipe(html, finalUrl);
}

module.exports = { importFromLink, readRecipe, checkAddress, privateIP, ImportError };
