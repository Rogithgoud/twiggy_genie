import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { readSchema } from "./db.js";

const db = new PGlite();

const addDish = (id: string, values: { kind?: string; jain?: boolean; allergens?: string | null; price?: number }) =>
  db.query(
    `INSERT INTO dishes VALUES ($1, 'r1', 'Dish', 'Test', $2, $3, 1, $4::jsonb, $5, 20, 4.0, true)`,
    [id, values.kind ?? "veg", values.jain ?? false, values.allergens ?? null, values.price ?? 100],
  );

beforeAll(async () => {
  await db.exec(readSchema());
  await db.exec(readSchema()); // applying it twice must work
  await db.exec(
    `INSERT INTO restaurants VALUES ('r1', 'R', '{Test}', 'Pune', 'Baner', 18.5, 73.7, 4.0, true, '10:00', '22:00', '')`,
  );
});
afterAll(() => db.close());

test("accepts good dishes, including undeclared allergens", async () => {
  await addDish("ok1", { allergens: '["dairy"]' });
  await addDish("ok2", { allergens: null });
  await addDish("ok3", { allergens: "[]", jain: true });
});

test.each([
  ["a Jain dish with meat", { kind: "nonveg", jain: true }],
  ["a price of zero", { price: 0 }],
  ["an unknown allergen", { allergens: '["milk"]' }],
  ["allergens that are not a list", { allergens: '"dairy"' }],
  ["an unknown kind", { kind: "vegan" }],
])("rejects %s", async (_label, values) => {
  await expect(addDish("bad", values)).rejects.toThrow(/check constraint/);
});
