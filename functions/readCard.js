// Reading a photo of a recipe card (handwritten or printed) with Google's Gemini, through Vertex AI
// in this same Firebase/Google Cloud project. No API key: the function's own Google account signs
// the request. Needs the Vertex AI API switched on for the project.
//
// The model is asked for JSON in a fixed shape, so the answer drops straight into a new card.

const admin = require('firebase-admin');

// Newest first; if Google has retired one, the next is tried.
const MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'];
const MAX_IMAGES = 2;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

class CardError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'bad-photo' | 'not-a-recipe' | 'setup' | 'busy' | 'failed'
  }
}

const PROMPT = `You are reading photos of a recipe card for a family recipe box app.
The card may be handwritten (often in cursive, sometimes faded or stained) or printed. If there are two photos, they are the front and back of the same card.

Copy the recipe faithfully. Do not invent, improve or "fix" the recipe: keep the writer's amounts, wording and abbreviations (e.g. "1 c. flour", "350°"). Spell out a word only when the handwriting is clear. If a word can't be read, write [?] in its place.

Return:
- title: the recipe's name as written (if none, a short plain name for the dish)
- servings: a whole number if the card says how many it serves or makes, else null
- ingredients: one line per ingredient, amount first, exactly as written ("2 cups sugar", "1 stick butter, softened"). Skip sub-headings like "Topping:".
- directions: the steps in order, one per item, as written. If the steps are one paragraph, split it into sensible sentences. Leave out numbering.
- notes: anything else on the card worth keeping (who it's from, "Grandma's favorite", oven notes), or ""
- isRecipe: false if the photos don't show a recipe at all.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    isRecipe: { type: 'BOOLEAN' },
    title: { type: 'STRING' },
    servings: { type: 'INTEGER', nullable: true },
    ingredients: { type: 'ARRAY', items: { type: 'STRING' } },
    directions: { type: 'ARRAY', items: { type: 'STRING' } },
    notes: { type: 'STRING' },
  },
  required: ['isRecipe', 'title', 'ingredients', 'directions', 'notes'],
};

async function accessToken() {
  const credential = admin.app().options.credential || admin.credential.applicationDefault();
  const { access_token: token } = await credential.getAccessToken();
  return token;
}

function cleanImages(images) {
  const list = (Array.isArray(images) ? images : []).slice(0, MAX_IMAGES);
  if (!list.length) throw new CardError('bad-photo', 'Add a photo of the recipe card first.');
  return list.map((img) => {
    const mimeType = String(img?.mimeType || 'image/jpeg');
    const data = String(img?.data || '').replace(/^data:[^,]*,/, '');
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(mimeType) || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) {
      throw new CardError('bad-photo', 'That photo couldn’t be read. Try taking it again.');
    }
    if (data.length * 0.75 > MAX_IMAGE_BYTES) throw new CardError('bad-photo', 'That photo is too large. Try taking it again.');
    return { inlineData: { mimeType, data } };
  });
}

async function callModel(model, parts, token) {
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || admin.app().options.projectId;
  const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model}:generateContent`;
  return fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [...parts, { text: PROMPT }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA, maxOutputTokens: 4096 },
    }),
  });
}

const tidy = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** { title, servings, ingredients: [lines], directions: [steps], notes } */
async function readRecipeCard(images, logger) {
  const parts = cleanImages(images);
  const token = await accessToken();
  let response = null;
  for (const model of MODELS) {
    try {
      response = await callModel(model, parts, token);
    } catch (error) {
      throw new CardError('failed', 'Reading the card took too long. Try again in a minute.');
    }
    if (response.status !== 404) break; // 404: this model isn't offered (retired); try the next
    logger?.warn('Card model not available', { model });
  }
  if (response.status === 403) {
    logger?.error('Vertex AI refused', { body: (await response.text()).slice(0, 500) });
    throw new CardError('setup', 'Reading recipe cards isn’t switched on yet. (The Vertex AI API needs to be enabled for the rebzlist project.)');
  }
  if (response.status === 429) throw new CardError('busy', 'Lots of cards are being read right now. Try again in a minute.');
  if (!response.ok) {
    logger?.error('Card read failed', { status: response.status, body: (await response.text()).slice(0, 500) });
    throw new CardError('failed', 'The card couldn’t be read just now. Try again in a minute.');
  }
  const body = await response.json();
  const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  let found;
  try {
    found = JSON.parse(text);
  } catch {
    logger?.error('Card read gave no JSON', { finish: body?.candidates?.[0]?.finishReason, text: text.slice(0, 300) });
    throw new CardError('failed', 'The card couldn’t be read clearly. Try a brighter, closer photo.');
  }
  const ingredients = (found.ingredients || []).map((l) => tidy(l, 200)).filter(Boolean).slice(0, 100);
  const directions = (found.directions || []).map((l) => tidy(l, 1000)).filter(Boolean).slice(0, 60);
  if (found.isRecipe === false || (!ingredients.length && !directions.length)) {
    throw new CardError('not-a-recipe', 'We couldn’t find a recipe in that photo. Try a closer photo of the card, in good light.');
  }
  const servings = parseInt(found.servings, 10);
  return {
    title: tidy(found.title, 120),
    servings: servings > 0 && servings < 1000 ? servings : null,
    ingredients,
    directions,
    notes: String(found.notes ?? '').trim().slice(0, 5000),
  };
}

module.exports = { readRecipeCard, CardError, cleanImages };
