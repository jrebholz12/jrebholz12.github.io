// Store sections and the built-in ingredient guide.

import { singular } from './words.js';
//
// An ingredient goes to the section of the LONGEST guide phrase found in its name as whole words,
// so "garlic powder" (Spices) beats "garlic" (Produce) and "chicken broth" (Pantry) beats "chicken" (Meat).
// Each account's own corrections are checked first (see sectionFor).

export const SECTIONS = [
  { id: 'produce', label: 'Produce' },
  { id: 'meat', label: 'Meat & Seafood' },
  { id: 'dairy', label: 'Dairy & Eggs' },
  { id: 'pantry', label: 'Pantry' },
  { id: 'spices', label: 'Spices & Baking' },
  { id: 'frozen', label: 'Frozen' },
  { id: 'other', label: 'Other' },
];

export const sectionLabel = (id) => SECTIONS.find((s) => s.id === id)?.label ?? 'Other';

const GUIDE = {
  produce: `apple, apples, avocado, banana, basil, bay leaf, bean sprouts, beet, bell pepper, berries, blueberries,
    bok choy, broccoli, broccolini, brussels sprout, brussel sprout, butternut, butternut squash, cabbage, cantaloupe,
    carrot, cauliflower, celery, chard, cherry tomato, chive, chives, cilantro, collard greens, corn on the cob,
    cucumber, dill, eggplant, endive, fennel, fresh ginger, ginger, garlic, grape, grapes, grapefruit, green bean,
    green onion, habanero, herbs, jalapeno, jalapeño, kale, leek, lemon, lemon juice, lemongrass, lettuce, lime,
    lime juice, mango, melon, mint, mushroom, mushrooms, napa cabbage, okra, onion, orange, oregano leaves, parsley,
    italian parsley, parsnip, peach, pear, peas, pepper, poblano, potato, pumpkin, radish, raspberries, red onion,
    rhubarb, romaine, rosemary, sage, scallion, serrano, shallot, snap peas, snow peas, spinach, sprouts, squash,
    strawberries, sweet potato, thyme, tofu, tomatillo, tomato, turnip, watermelon, yam, yellow onion, white onion,
    zucchini, arugula, salad greens, mixed greens, coleslaw mix, microgreens, fresh herbs, fresh basil, fresh thyme,
    fresh rosemary, fresh sage, fresh mint, fresh parsley, fresh cilantro, fresh dill`,
  meat: `bacon, beef, brisket, chicken, chicken breast, chicken thigh, chicken thighs, chicken wings, chorizo, chuck,
    chuck roast, cod, crab, duck, fish, ground beef, ground chicken, ground pork, ground turkey, halibut, ham, hot dog,
    lamb, lobster, meatballs, pancetta, pepperoni, pork, pork chop, pork loin, pork shoulder, prosciutto, roast,
    salami, salmon, sausage, scallops, shrimp, sirloin, steak, tilapia, tuna steak, turkey, turkey breast, veal,
    deli meat, rotisserie chicken, flank steak, short ribs, ribs, tenderloin, mahi mahi, trout, mussels, clams`,
  dairy: `butter, unsalted butter, salted butter, buttermilk, cheddar, cheese, cottage cheese, cream, cream cheese,
    egg, eggs, egg whites, feta, goat cheese, gouda, greek yogurt, gruyere, half and half, half n half, heavy cream,
    heavy whipping cream, whipping cream, jack cheese, milk, monterey jack, mozzarella, muenster, parmesan,
    parmigiano, pecorino, provolone, queso, ricotta, sour cream, swiss cheese, yogurt, creamer, oat milk,
    almond milk, ghee, mascarpone, brie, blue cheese, colby jack, pepper jack, american cheese, string cheese,
    orange juice, refrigerated biscuits, biscuit dough, pie crust, tortellini, fresh pasta, hummus, pesto`,
  pantry: `almond butter, beans, black beans, bread, bread crumbs, breadcrumbs, panko, broth, bouillon, stock,
    beef broth, chicken broth, chicken stock, vegetable broth, vegetable stock, bone broth, canned tomatoes,
    diced tomatoes, crushed tomatoes, tomato sauce, tomato paste, sun-dried tomatoes, marinara, pasta sauce,
    cannellini beans, chickpeas, garbanzo beans, kidney beans, pinto beans, refried beans, lentils, coconut milk,
    coffee, couscous, crackers, croutons, dijon mustard, farro, hoisin sauce, honey, hot sauce, jam, jelly, ketchup,
    maple syrup, mayonnaise, mayo, mustard, noodles, egg noodles, rice noodles, oats, rolled oats, oatmeal, olives,
    pasta, spaghetti, linguine, fettuccine, penne, rigatoni, rotini, orzo, orecchiette, ditalini, lasagna noodles,
    macaroni, jumbo shells, peanut butter, pickles, quinoa, rice, brown rice, arborio rice, basmati rice,
    jasmine rice, wild rice, salsa, salsa verde, soy sauce, tamari, sriracha, fish sauce, oyster sauce, teriyaki,
    worcestershire, worcestershire sauce, tortilla, tortillas, flour tortillas, corn tortillas, taco shells, tuna,
    canned tuna, vinegar, balsamic vinegar, red wine vinegar, white wine vinegar, apple cider vinegar,
    rice vinegar, sherry vinegar, wine, red wine, white wine, beer, nuts, almonds, cashews, peanuts, pecans,
    pine nuts, walnuts, pepitas, sesame seeds, raisins, dried cranberries, chips, tortilla chips, cereal, pita,
    naan, buns, hamburger buns, rolls, bagels, english muffins, green chiles, diced green chiles, enchilada sauce,
    roasted red peppers, artichoke hearts, capers, cream of mushroom, cream of chicken, cream of celery, soup,
    ramen, chili garlic sauce, curry paste, tahini, salad dressing, italian dressing, ranch, barbecue sauce,
    bbq sauce, applesauce, coconut, shredded coconut, chocolate chips, gochujang, miso, pumpkin puree`,
  spices: `allspice, baking powder, baking soda, black pepper, brown sugar, cardamom, cayenne, cayenne pepper,
    chili flakes, chili powder, cinnamon, cloves, cocoa, cocoa powder, coriander, cornmeal, cornstarch, corn starch,
    cream of tartar, cumin, curry powder, dried basil, dried oregano, dried parsley, dried rosemary, dried thyme,
    extract, flour, all-purpose flour, bread flour, whole wheat flour, almond flour, garam masala, garlic powder,
    garlic salt, ginger powder, ground ginger, ground cinnamon, ground cumin, ground nutmeg, italian seasoning,
    kosher salt, sea salt, salt, nutmeg, oil, olive oil, extra virgin olive oil, extra-virgin olive oil,
    vegetable oil, canola oil, coconut oil, avocado oil, sesame oil, toasted sesame oil, onion powder,
    oregano, paprika, smoked paprika, pepper flakes, red pepper flakes, poultry seasoning, powdered sugar,
    seasoning, taco seasoning, sugar, granulated sugar, thyme leaves, turmeric, vanilla, vanilla extract, yeast,
    cooking spray, sprinkles, bay leaves, everything bagel seasoning, old bay, cajun seasoning, chipotle powder,
    ancho chili powder, mustard powder, ground mustard, fennel seed, cumin seed, celery salt, msg, bouillon cube`,
  frozen: `frozen, frozen peas, frozen corn, frozen spinach, frozen broccoli, frozen berries, frozen vegetables,
    ice cream, frozen pizza, puff pastry, phyllo, hash browns, tater tots, frozen fries`,
};

// Phrase → section, phrases split into words for whole-word matching.
const PHRASES = [];
for (const [section, list] of Object.entries(GUIDE)) {
  for (const raw of list.split(',')) {
    const phrase = raw.trim().toLowerCase();
    if (phrase) PHRASES.push({ words: phrase.split(/\s+/).map(singular), section });
  }
}
// "pepper" on its own is ambiguous; a bare "pepper" in a recipe usually means black pepper.
PHRASES.push({ words: ['salt', 'and', 'pepper'], section: 'spices' });

// The guide lists some phrases twice (singular and plural); that's harmless.

function words(name) {
  return String(name ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9ñé'\- ]+/g, ' ').split(/\s+/).filter(Boolean).map(singular);
}

function containsPhrase(nameWords, phraseWords) {
  outer: for (let i = 0; i + phraseWords.length <= nameWords.length; i++) {
    for (let j = 0; j < phraseWords.length; j++) if (nameWords[i + j] !== phraseWords[j]) continue outer;
    return true;
  }
  return false;
}

/** The built-in guess for an ingredient name, or 'other'. */
export function guessSection(name) {
  const nameWords = words(name);
  if (nameWords.length === 1 && nameWords[0] === 'pepper') return 'spices'; // bare "pepper" means black pepper
  let best = null;
  for (const p of PHRASES) {
    if ((!best || p.words.length > best.words.length) && containsPhrase(nameWords, p.words)) best = p;
  }
  return best?.section ?? 'other';
}

/** The account's own correction if there is one, otherwise the built-in guess. */
export function sectionFor(key, name, overrides = {}) {
  const own = overrides[key];
  if (own && SECTIONS.some((s) => s.id === own)) return own;
  return guessSection(name);
}
