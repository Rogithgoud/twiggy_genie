import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { dishSchema, restaurantSchema, type Catalogue } from "./types.js";

export const dataDir = fileURLToPath(new URL("../../../../data", import.meta.url));

/** The organisers' files win as soon as data/official exists. */
export function chooseDataset(root = dataDir): string {
  const official = path.join(root, "official");
  return existsSync(official) ? official : path.join(root, "standin");
}

function readList<T>(file: string, schema: z.ZodType<T>): T[] {
  const rows = z.array(z.unknown()).parse(JSON.parse(readFileSync(file, "utf8")));
  return rows.map((row, index) => {
    const result = schema.safeParse(row);
    if (result.success) return result.data;
    const problems = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`${file}, row ${index + 1}: ${problems.join("; ")}`);
  });
}

function assertUniqueIds(label: string, rows: { id: string }[]): void {
  const seen = new Set<string>();
  for (const { id } of rows) {
    if (seen.has(id)) throw new Error(`Duplicate ${label} id: ${id}`);
    seen.add(id);
  }
}

/** Reads and checks a dataset. Any bad or missing field stops the load. */
export function loadCatalogue(directory = chooseDataset()): Catalogue {
  const restaurants = readList(path.join(directory, "restaurants.json"), restaurantSchema);
  const dishes = readList(path.join(directory, "dishes.json"), dishSchema);

  assertUniqueIds("restaurant", restaurants);
  assertUniqueIds("dish", dishes);
  const restaurantIds = new Set(restaurants.map((r) => r.id));
  for (const dish of dishes) {
    if (!restaurantIds.has(dish.restaurant_id)) {
      throw new Error(`Dish ${dish.id} belongs to unknown restaurant ${dish.restaurant_id}`);
    }
    if (dish.jain && dish.kind !== "veg") {
      throw new Error(`Dish ${dish.id} is marked Jain but is not vegetarian`);
    }
  }
  return { restaurants, dishes };
}
