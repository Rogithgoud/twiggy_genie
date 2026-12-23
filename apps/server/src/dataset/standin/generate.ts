import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dataDir } from "../load.js";
import { buildStandin, standinFiles } from "./build.js";

const directory = path.join(dataDir, "standin");
mkdirSync(directory, { recursive: true });
for (const [name, text] of Object.entries(standinFiles())) {
  writeFileSync(path.join(directory, name), text);
}

const { restaurants, dishes, intents, injectedIds } = buildStandin();
console.log(`${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents`);
console.log(`Injected descriptions: ${injectedIds.join(", ")}`);
