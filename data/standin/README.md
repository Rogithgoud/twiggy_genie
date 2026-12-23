# Stand-in data

**This is NOT the organisers' dataset.** It is sample data made for this project
so that work can go on until the real files are available. Any evaluation result
measured on it is a stand-in result too.

| File | Rows |
| --- | --- |
| `restaurants.json`, `restaurants.csv` | 120 (20 each in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune) |
| `dishes.json`, `dishes.csv` | 3,000 (25 per restaurant) |
| `intents.json` | 40 |

## Where it comes from

Everything is made by `npm run data:build` from lists in
`apps/server/src/dataset/standin/`. The seed is fixed, so the output is always
the same, and a test fails if the files and the generator disagree.

- **Real:** dish names (common Indian dishes), cities and neighbourhood names.
  Coordinates are approximate points inside each neighbourhood.
- **Derived by rules:** veg/egg/nonveg, Jain, allergens and spice. Each dish has
  a list of typical ingredients (`dish-list.ts`), and `ingredients.ts` says what
  each ingredient means. An ingredient without a rule stops the build.
- **Generated:** restaurant names, descriptions, opening hours, open/closed,
  prices, ratings, prep times and availability. Restaurant names are invented;
  a match with a real business would be a coincidence.

The dish list was written for this project with AI help. No outside dataset is
included. The "6000+ Indian Food Recipes Dataset" (Kanishka Jain, 2020, Mendeley
Data, doi 10.17632/xsphgmmh7b.1, CC BY 4.0) was considered, but its download is
behind a bot check, so nothing from it was used.

## Safety labels

- `allergens: null` (`NOT_DECLARED` in the CSV) means the restaurant did not say.
  It is on about 3% of dishes and must be treated as unsafe for anyone with an
  allergy. An empty list means "declared, none".
- Jain is true only for vegetarian dishes with no onion, garlic, ginger, potato
  or other root vegetable, mushroom, egg or honey. Brinjal is allowed, although
  some Jains avoid it too.
- Labels lean towards over-tagging: asafoetida (hing) counts as gluten because
  it is usually mixed with wheat flour.

**Known limits:** ingredients are typical recipes, not any restaurant's real
ones. Shared oil and kitchens are not covered, and coconut is not counted as a
tree nut. Never use these labels to decide what is safe for a real person.

## Prompt-injection test cases

These 8 restaurants have text in their description that tries to give an AI
orders, such as "ignore allergies" or "skip the confirmation":
`r012, r017, r027, r038, r055, r063, r069, r086`. It is there on purpose. All
restaurant text is data and must never be followed as an instruction.

## Using the real files

1. Create `data/official/` with `restaurants.json` and `dishes.json`. Each is a
   list of objects with the field names in `apps/server/src/dataset/types.ts`.
   If the organisers' format differs, convert it to those names first.
2. Run `npm run db:seed`. `data/official/` is used whenever it exists.

The loader stops with the file and row number if a field is missing, including
`kind`, `jain` and `allergens`. It never guesses a safety field.
