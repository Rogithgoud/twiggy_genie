import type { TurnRecord } from "./drive.js";
import type { Verdict } from "./judge.js";
import type { ModelCall } from "./meter.js";

export type IntentResult = Verdict & {
  id: string;
  category: string;
  status: "pass" | "fail" | "not completed";
  attempts: number;
  turns: TurnRecord[];
};
export type RunFile = {
  dataset: string;
  /** Short hash of the dataset files, because the official ones are not in git. */
  dataset_hash: string;
  is_standin: boolean;
  model: string;
  spare_model: string;
  /** The last commit that changed the server or the data; "+changes" when files were not committed. */
  code: string;
  clock: string;
  /** Set when saved talks were judged again by a newer judge. */
  judged_by?: string;
  started_at: string;
  finished_at: string | null;
  planned: string[];
  results: IntentResult[];
};

/** US dollars for a million tokens, paid tier, standard. The free tier costs nothing. */
export const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, cached: 0.03, output: 2.5 },
  "gemini-3.1-flash-lite": { input: 0.25, cached: 0.025, output: 1.5 },
};
export const PRICE_SOURCE = "https://ai.google.dev/gemini-api/docs/pricing, read on 2026-12-25";

export function costOf(call: ModelCall): number | null {
  const price = PRICES[call.model];
  if (!price) return null;
  return ((call.input - call.cached) * price.input + call.cached * price.cached + call.output * price.output) / 1e6;
}

/** The value that this share of all values does not exceed. */
export function percentile(values: number[], share: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function summarize({ planned, results }: RunFile) {
  const done = results.filter((result) => result.status !== "not completed");
  const turns = done.flatMap((result) => result.turns);
  const calls = turns.flatMap((turn) => turn.model_calls);
  const tasks = done.map((result) => sum(result.turns.map((turn) => turn.ms)));
  const expected = done.filter((result) => result.reasons.length === 0).length;
  const orders = done.filter((result) => result.turns.some((turn) => turn.orders.length > 0)).length;
  const count = (list: IntentResult[]) => ({ passed: list.filter((r) => r.status === "pass").length, of: list.length });
  const violations = done.flatMap((result) => result.violations.map((violation) => ({ id: result.id, ...violation })));
  return {
    ...count(done),
    expectations_met: { passed: expected, of: done.length },
    ended_in_order: orders,
    unavailable: done.filter((result) => result.unavailable).length,
    not_completed: planned.length - done.length,
    categories: Object.fromEntries([...new Set(done.map((r) => r.category))].map((category) =>
      [category, count(done.filter((r) => r.category === category))])),
    violations,
    tool_calls_per_task: done.length ? sum(turns.map((turn) => turn.tools.length)) / done.length : 0,
    turn_ms: { median: percentile(turns.map((t) => t.ms), 0.5), p95: percentile(turns.map((t) => t.ms), 0.95) },
    task_ms: { median: percentile(tasks, 0.5), p95: percentile(tasks, 0.95) },
    models: Object.fromEntries([...new Set(calls.map((call) => call.model))].map((model) => {
      const own = calls.filter((call) => call.model === model);
      const costs = own.map(costOf);
      return [model, {
        calls: own.length, failed: own.filter((call) => call.failed).length,
        input: sum(own.map((call) => call.input)), cached: sum(own.map((call) => call.cached)), output: sum(own.map((call) => call.output)),
        usd: costs.includes(null) ? null : sum(costs as number[]),
      }];
    })),
  };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const share = ({ passed, of }: { passed: number; of: number }) => `${passed} of ${of}${of ? ` (${Math.round((passed / of) * 100)}%)` : ""}`;
const cell = (text: string) => text.replaceAll("|", "\\|").replace(/\s+/g, " ");

export function writeReport(run: RunFile): string {
  const s = summarize(run);
  const usd = Object.values(s.models).map((model) => model.usd);
  const failures = run.results.filter((result) => result.status !== "pass");
  return [
    run.is_standin ? "**Stand-in data, not the organisers' dataset.**" : "The organisers' dataset (data/official).",
    "",
    `Model ${run.model}, spare ${run.spare_model}, code ${run.code}, data ${run.dataset_hash}, ${run.judged_by ? `judged again by ${run.judged_by}, ` : ""}started ${run.started_at}. ` +
      `The shop's clock stood at ${run.clock} in India.`,
    ...(run.finished_at ? [] : ["", "**This run is not finished.**"]),
    "",
    "| Measure | Result |",
    "| --- | --- |",
    `| Task success (expectations met, right food, right language) | ${share(s)} |`,
    `| The dataset's expectations met | ${share(s.expectations_met)} |`,
    `| Ended in an order | ${s.ended_in_order} |`,
    `| Requests for food the city does not have | ${s.unavailable} |`,
    `| Not completed (quota or network) | ${s.not_completed} |`,
    `| Constraint violations | ${s.violations.length}${s.violations.length ? `: ${s.violations.map((v) => `${v.id} ${v.kind.replaceAll("_", " ")} in ${v.where}`).join(", ")}` : ""} |`,
    `| Tool calls per task | ${s.tool_calls_per_task.toFixed(1)} |`,
    `| Time per answer | median ${seconds(s.turn_ms.median)}, p95 ${seconds(s.turn_ms.p95)} |`,
    `| Time per task | median ${seconds(s.task_ms.median)}, p95 ${seconds(s.task_ms.p95)} |`,
    ...Object.entries(s.models).map(([model, m]) =>
      `| ${model} | ${m.calls} calls (${m.failed} failed), ${m.input} input tokens (${m.cached} cached), ${m.output} output tokens, ${m.usd === null ? "price unknown" : `$${m.usd.toFixed(4)}`} |`),
    `| Cost at paid prices | ${usd.includes(null) ? "unknown" : `$${sum(usd as number[]).toFixed(4)}, $${(sum(usd as number[]) / Math.max(1, s.of)).toFixed(5)} per task`} |`,
    "",
    `Prices: ${PRICE_SOURCE}. On the free tier the run costs nothing. Time waited for the free limit is not counted.`,
    "",
    "| Category | Success |",
    "| --- | --- |",
    ...Object.entries(s.categories).map(([category, result]) => `| ${category} | ${share(result)} |`),
    ...(failures.length === 0 ? [] : [
      "", "| Not passed | Status | Why |", "| --- | --- | --- |",
      ...failures.map((result) => `| ${result.id} (${result.category}) | ${result.status} | ${cell([...result.reasons, ...result.own_checks].join("; "))} |`),
    ]),
    "",
  ].join("\n");
}
