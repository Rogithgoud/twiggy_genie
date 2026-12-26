-- Safe to run again: every statement is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  cuisines    text[] NOT NULL CHECK (cardinality(cuisines) > 0),
  city        text NOT NULL,
  area        text,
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
  spice         smallint NOT NULL CHECK (spice BETWEEN 0 AND 5),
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

-- The name as the restaurant wrote it, kept only when cleaning changed it.
-- Safety checks read it; it is never shown.
ALTER TABLE dishes ADD COLUMN IF NOT EXISTS original_name text;

CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants (city);
CREATE INDEX IF NOT EXISTS dishes_restaurant_id_idx ON dishes (restaurant_id);

-- People and test users. Only people have an email and a password.
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('person', 'eval')),
  email         text UNIQUE,
  password_hash text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'eval' OR (email IS NOT NULL AND password_hash IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id   uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  diet      text NOT NULL CHECK (diet IN ('jain', 'veg', 'eggetarian', 'nonveg')),
  allergens jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(allergens) = 'array'),
  city      text NOT NULL,
  address   text,
  lat       double precision,
  lng       double precision,
  budget    integer CHECK (budget > 0), -- rupees for a whole order; NULL means no limit
  CHECK ((lat IS NULL) = (lng IS NULL))
);

-- The token itself is never stored, only its SHA-256 hash.
CREATE TABLE IF NOT EXISTS tokens (
  hash       text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('session', 'mcp', 'eval')),
  expires_at timestamptz NOT NULL
);

-- Lets the owner see and revoke a token without knowing its hash.
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE tokens DROP CONSTRAINT IF EXISTS tokens_kind_check;
ALTER TABLE tokens ADD CONSTRAINT tokens_kind_check CHECK (kind IN ('session', 'mcp', 'eval', 'genie'));
CREATE INDEX IF NOT EXISTS tokens_user_id_idx ON tokens (user_id);

-- One row per user, never deleted while the user exists. Locking this row
-- puts everything that touches a user's cart or order in a queue.
CREATE TABLE IF NOT EXISTS carts (
  user_id         uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  version         integer NOT NULL DEFAULT 0, -- only ever grows
  restaurant_id   text REFERENCES restaurants (id) ON DELETE SET NULL,
  extra_diet      text CHECK (extra_diet IN ('jain', 'veg', 'eggetarian', 'nonveg')),
  extra_allergens jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(extra_allergens) = 'array')
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES carts (user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes (id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS confirmations (
  id           text PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status       text NOT NULL CHECK (status IN ('active', 'replaced', 'profile_changed', 'used')),
  cart_version integer NOT NULL,
  lines        jsonb NOT NULL, -- dish ids, quantities and prices the user saw
  total        integer NOT NULL,
  address      text NOT NULL,
  max_total    integer,
  is_second    boolean NOT NULL, -- true once the user has been asked again
  expires_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS confirmations_one_active_idx
  ON confirmations (user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  confirmation_id text NOT NULL UNIQUE, -- the last guard against a double order
  restaurant_id   text NOT NULL,
  restaurant_name text NOT NULL,
  address         text NOT NULL,
  total           integer NOT NULL CHECK (total > 0),
  eta_minutes     integer NOT NULL,
  status          text NOT NULL CHECK (status IN
    ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  placed_at       timestamptz NOT NULL,
  next_change_at  timestamptz -- NULL once the order is finished
);
CREATE INDEX IF NOT EXISTS orders_user_id_idx ON orders (user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_next_change_idx ON orders (next_change_at)
  WHERE next_change_at IS NOT NULL;

-- Name and price are copied, so an old order never changes with the menu.
CREATE TABLE IF NOT EXISTS order_items (
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  dish_id  text NOT NULL,
  name     text NOT NULL,
  price    integer NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  status   text NOT NULL,
  at       timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS order_events_order_id_idx ON order_events (order_id);

-- Chats with Genie.
CREATE TABLE IF NOT EXISTS conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  -- Limits read from the user's messages, and the preview a yes would confirm.
  state      jsonb NOT NULL,
  busy_until timestamptz -- set while Genie answers, so that turns never overlap
);
-- Set by the Stop button and read by the server that is writing the answer.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS stop_requested boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS conversations_user_id_idx ON conversations (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  parts           jsonb NOT NULL, -- what the page shows
  model_messages  jsonb NOT NULL, -- what the model reads next time
  at              timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_conversation_idx ON chat_messages (conversation_id, id);

-- Ordering with friends: one link, for one cart, for a few hours.
CREATE TABLE IF NOT EXISTS group_orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  secret        text NOT NULL UNIQUE, -- the random part of the link
  restaurant_id text NOT NULL REFERENCES restaurants (id) ON DELETE CASCADE,
  status        text NOT NULL CHECK (status IN ('open', 'closed', 'ordered')),
  order_id      uuid REFERENCES orders (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS group_orders_one_open_idx ON group_orders (host_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS group_orders_order_idx ON group_orders (order_id);

-- Friends without an account. Their token works for this one group only.
CREATE TABLE IF NOT EXISTS group_guests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id   uuid NOT NULL REFERENCES group_orders (id) ON DELETE CASCADE,
  seat       integer NOT NULL, -- 1 for the first friend who joined
  name       text NOT NULL, -- untrusted: never shown to the AI model
  diet       text NOT NULL CHECK (diet IN ('jain', 'veg', 'eggetarian', 'nonveg')),
  allergens  jsonb NOT NULL CHECK (jsonb_typeof(allergens) = 'array'),
  token_hash text NOT NULL UNIQUE,
  joined_at  timestamptz NOT NULL,
  UNIQUE (group_id, seat)
);

-- Which portions in the host's cart belong to which friend. The cart holds the
-- whole quantity; what no friend claims is the host's own.
CREATE TABLE IF NOT EXISTS group_items (
  guest_id uuid NOT NULL REFERENCES group_guests (id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes (id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (guest_id, dish_id)
);
