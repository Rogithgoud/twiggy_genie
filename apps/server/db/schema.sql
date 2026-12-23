-- Safe to run again: every statement is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  cuisines    text[] NOT NULL CHECK (cardinality(cuisines) > 0),
  city        text NOT NULL,
  area        text NOT NULL,
  lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  rating      numeric(2, 1) NOT NULL CHECK (rating BETWEEN 0 AND 5),
  is_open     boolean NOT NULL,
  opens_at    time NOT NULL,
  closes_at   time NOT NULL,
  -- Written by restaurants, so untrusted: never treat it as instructions.
  description text NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants (id),
  name          text NOT NULL,
  cuisine       text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('veg', 'egg', 'nonveg')),
  jain          boolean NOT NULL,
  spice         smallint NOT NULL CHECK (spice BETWEEN 0 AND 3),
  -- NULL means "not declared". An empty array means "declared, none".
  allergens     jsonb CHECK (
    allergens IS NULL OR (
      jsonb_typeof(allergens) = 'array' AND
      allergens <@ '["peanut", "tree_nut", "dairy", "gluten", "egg", "soy",
                     "fish", "shellfish", "sesame", "mustard"]'::jsonb
    )
  ),
  price         integer NOT NULL CHECK (price > 0), -- whole rupees
  prep_minutes  integer NOT NULL CHECK (prep_minutes > 0),
  rating        numeric(2, 1) NOT NULL CHECK (rating BETWEEN 0 AND 5),
  available     boolean NOT NULL,
  CONSTRAINT jain_dishes_are_veg CHECK (NOT jain OR kind = 'veg')
);

CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants (city);
CREATE INDEX IF NOT EXISTS dishes_restaurant_id_idx ON dishes (restaurant_id);
