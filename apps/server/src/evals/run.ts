import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.js";
import { chooseDataset, dataDir, loadCatalogue } from "../dataset/load.js";
import { createGeminiModel } from "../genie/model.js";
import { EVAL_TIME, startServer, talk } from "./drive.js";
import { Judge } from "./judge.js";
import { Meter } from "./meter.js";
import { loadTasks } from "./tasks.js";
import { summarize, writeReport, type IntentResult, type RunFile } from "./report.js";

const TRIES = 3;
const root = fileURLToPath(new URL("../../../..", import.meta.url));
const folder = path.join(root, "evals", "results");

const { values: options } = parseArgs({
  options: { only: { type: "string" }, category: { type: "string" }, resume: { type: "boolean", default: false },
    data: { type: "string" }, rejudge: { type: "string" } },
});
const { GEMINI_API_KEY: key, GEMINI_MODEL, GEMINI_SPARE_MODEL } = loadConfig();
if (!key) throw new Error("Set GEMINI_API_KEY in the .env file first");

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const SOURCES = ["apps/server", "data", "package-lock.json"];
const code = git("log", "-1", "--format=%h", "--", ...SOURCES) + (git("status", "--porcelain", "--", ...SOURCES) ? "+changes" : "");

const directory = options.data ? path.join(dataDir, options.data) : chooseDataset();
const catalogue = loadCatalogue(directory);
const intents = loadTasks(directory);
const hash = createHash("sha256");
for (const name of ["restaurants", "dishes", "intents"]) {
  hash.update(readFileSync(path.join(directory, `${name}.json`), "utf8").replaceAll("\r\n", "\n"));
}

const list = (text: string | undefined) => text?.split(",").map((word) => word.trim()).filter(Boolean);
const only = list(options.only);
const categories = list(options.category);
for (const id of only ?? []) if (!intents.some((intent) => intent.id === id)) throw new Error(`There is no intent ${id}`);
const chosen = intents.filter((intent) =>
  (!only || only.includes(intent.id)) && (!categories || categories.includes(intent.category)));
if (chosen.length === 0) throw new Error("No intent matches");

let file = path.join(folder, `${new Date().toISOString().slice(0, 16).replaceAll(":", "")}.json`);
let run: RunFile = {
  dataset: path.basename(directory), dataset_hash: hash.digest("hex").slice(0, 8), is_standin: path.basename(directory) === "standin",
  model: GEMINI_MODEL, spare_model: GEMINI_SPARE_MODEL, code, clock: EVAL_TIME,
  started_at: new Date().toISOString(), finished_at: null, planned: chosen.map((intent) => intent.id), results: [],
};
if (options.resume) {
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".json")).sort() : [];
  const found = files.map((name) => path.join(folder, name))
    .findLast((name) => (JSON.parse(readFileSync(name, "utf8")) as RunFile).finished_at === null);
  if (!found) throw new Error("There is no unfinished run");
  const old = JSON.parse(readFileSync(found, "utf8")) as RunFile;
  for (const field of ["dataset", "dataset_hash", "model", "spare_model", "code"] as const) {
    if (old[field] !== run[field]) throw new Error(`That run used ${field} ${old[field]}, now it is ${run[field]}. Mixing them would make the result wrong.`);
  }
  file = found;
  run = old;
}

function save(): void {
  const text = JSON.stringify({ ...run, summary: summarize(run) }, null, 1);
  if (text.includes(key!)) throw new Error("The result would contain the API key, so it is not saved");
  mkdirSync(folder, { recursive: true });
  // Written next to it and renamed, so that stopping the run never leaves half a file.
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
  writeFileSync(file.replace(/json$/, "md"), writeReport(run));
}

const judge = new Judge(catalogue);
if (options.rejudge) {
  // The same talks, measured by today's judge. The first file stays as it was.
  const source = path.resolve(root, options.rejudge);
  const old = JSON.parse(readFileSync(source, "utf8")) as RunFile;
  if (old.dataset_hash !== run.dataset_hash) throw new Error("That run used another dataset");
  file = source.replace(/\.json$/, "-rejudged.json");
  run = { ...old, judged_by: code, results: old.results.map((result) => {
    if (result.status === "not completed") return result;
    const verdict = judge.judge(intents.find((task) => task.id === result.id)!, result.turns);
    return { id: result.id, category: result.category, attempts: result.attempts, status: verdict.pass ? "pass" : "fail", ...verdict, turns: result.turns };
  }) };
  save();
  console.log(`${writeReport(run)}\nSaved as ${path.relative(root, file)}`);
  process.exit();
}

const meter = new Meter();
const server = await startServer(catalogue, createGeminiModel(key, GEMINI_MODEL, GEMINI_SPARE_MODEL, meter.wrap));
console.log(`${run.is_standin ? "Stand-in data, not the organisers' dataset. " : ""}${run.planned.length} requests, code ${run.code}`);

let stopped = false;
for (const id of run.planned) {
  if (run.results.some((result) => result.id === id && result.status !== "not completed")) continue;
  const intent = intents.find((candidate) => candidate.id === id)!;
  let result: IntentResult | undefined;
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const base = { id, category: intent.category, attempts: attempt };
    const { turns, interrupted, out_for_today } = await talk(server, intent, meter, GEMINI_MODEL).catch((error: unknown) => ({
      turns: [], out_for_today: false, interrupted: error instanceof Error ? error.message : "unknown error",
    }));
    if (!interrupted) {
      const verdict = judge.judge(intent, turns);
      result = { ...base, status: verdict.pass ? "pass" : "fail", ...verdict, turns };
      break;
    }
    result = { ...base, status: "not completed", pass: false, reasons: [interrupted], own_checks: [], unavailable: false, violations: [], turns };
    stopped = out_for_today;
    if (stopped) break;
    if (attempt < TRIES) await new Promise((resolve) => setTimeout(resolve, 65_000));
  }
  run.results = [...run.results.filter((old) => old.id !== id), result!]
    .sort((a, b) => run.planned.indexOf(a.id) - run.planned.indexOf(b.id));
  save();
  console.log(`${id} ${result!.status}${result!.pass ? "" : `: ${[...result!.reasons, ...result!.own_checks].join("; ")}`}`);
  if (stopped) break;
}
if (!stopped && run.results.every((result) => result.status !== "not completed")) run.finished_at = new Date().toISOString();
save();
await server.close();
console.log(`\n${writeReport(run)}\nSaved as ${path.relative(root, file)}`);
if (!run.finished_at) console.log("Not everything could be completed. Run it again with -- --resume to do the rest; the free daily limit resets at midnight Pacific time.");
