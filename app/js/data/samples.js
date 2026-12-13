// Three example recipe cards a new account can load to see how RebzList works.
// They share some ingredients (chicken breast, yellow onion, garlic, olive oil, salt) so the
// grocery list shows how items are added up and sorted. They're ordinary cards: edit or delete them anytime.

const line = (amountText, unit, name) => ({ amountText, unit, name });

// Illustrated "photos" for the samples, drawn for RebzList, in app/samples/.
const art = (file) => new URL(`../../samples/${file}`, import.meta.url).href;

export const SAMPLE_RECIPES = [
  {
    title: 'Sheet Pan Chicken Fajitas',
    photoUrl: art('sheet-pan-fajitas.svg'),
    cuisine: 'Mexican',
    servings: 4,
    directions: [
      'Heat the oven to 425°F.',
      'Toss the chicken, peppers and onion with the olive oil, chili powder, cumin, garlic powder and salt.',
      'Spread everything on one sheet pan and roast for 20 to 25 minutes, stirring once.',
      'Warm the tortillas, fill them, and squeeze lime over the top.',
    ],
    notes: 'Leftovers make a great rice bowl the next day.',
    ingredients: [
      line('1 1/2', 'lb', 'chicken breast, sliced'),
      line('3', '', 'bell peppers, sliced'),
      line('1', '', 'yellow onion, sliced'),
      line('2', 'tbsp', 'olive oil'),
      line('1', 'tbsp', 'chili powder'),
      line('1', 'tsp', 'ground cumin'),
      line('1/2', 'tsp', 'garlic powder'),
      line('1', 'tsp', 'salt'),
      line('8', '', 'flour tortillas'),
      line('1', '', 'lime'),
    ],
  },
  {
    title: 'Weeknight Spaghetti with Meat Sauce',
    photoUrl: art('weeknight-spaghetti.svg'),
    cuisine: 'Italian',
    servings: 4,
    directions: [
      'Put a big pot of salted water on to boil.',
      'Brown the beef in the olive oil with the onion and garlic.',
      'Stir in the tomatoes, oregano and salt, and simmer while the pasta cooks.',
      'Cook the spaghetti, drain it, and toss it with the sauce.',
      'Finish with parmesan.',
    ],
    notes: '',
    ingredients: [
      line('1', 'lb', 'spaghetti'),
      line('1', 'lb', 'ground beef'),
      line('1', '', 'yellow onion, diced'),
      line('3', 'clove', 'garlic, minced'),
      line('1', 'can', 'crushed tomatoes (28 oz)'),
      line('1', 'tsp', 'dried oregano'),
      line('1/2', 'cup', 'parmesan, grated'),
      line('1', 'tbsp', 'olive oil'),
      line('1', 'tsp', 'salt'),
    ],
  },
  {
    title: 'Grandma’s Chicken Noodle Soup',
    photoUrl: art('chicken-noodle-soup.svg'),
    cuisine: 'Comfort',
    servings: 6,
    directions: [
      'Put the chicken, broth, carrots, celery, onion, garlic, thyme, salt and pepper in a big pot.',
      'Bring it to a boil, then simmer for 20 minutes.',
      'Lift out the chicken, shred it with two forks, and put it back in the pot.',
      'Add the noodles for the last 8 minutes.',
    ],
    notes: 'Even better the next day.',
    ingredients: [
      line('1', 'lb', 'chicken breast'),
      line('8', 'cup', 'chicken broth'),
      line('3', '', 'carrots, sliced'),
      line('3', 'stalk', 'celery, sliced'),
      line('1', '', 'yellow onion, diced'),
      line('2', 'clove', 'garlic, minced'),
      line('3', 'cup', 'egg noodles'),
      line('1', 'tsp', 'dried thyme'),
      line('1', 'tsp', 'salt'),
      line('1/2', 'tsp', 'black pepper'),
    ],
  },
];

/** The illustration for a sample card that was added before samples had pictures. */
export function samplePhotoFor(recipe) {
  if (!recipe?.sample || recipe.photoUrl) return recipe?.photoUrl ?? '';
  return SAMPLE_RECIPES.find((s) => s.title === recipe.title)?.photoUrl ?? '';
}
