import { APICallError, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Dish, Restaurant } from "../dataset/types.js";
import { createGeminiModel, withSpare } from "../genie/model.js";
import { startServer, talk, type EvalServer } from "./drive.js";
import { Judge } from "./judge.js";
import { Meter } from "./meter.js";
import { costOf, percentile, summarize, writeReport, type RunFile } from "./report.js";
import type { Task } from "./tasks.js";

const restaurants: Restaurant[] = [{
  id: "R1", name: "Alpha", cuisines: ["Test"], city: "Pune", area: null, lat: 18.5, lng: 73.8, rating: 4, is_open: true,
  opens_at: "18:00", closes_at: "02:00", description: "",
}];
const dishes: Dish[] = [{
  id: "D1", restaurant_id: "R1", name: "Party Thali", cuisine: "Test", kind: "veg", jain: false, allergens: [], spice: 1,
  price: 700, prep_minutes: 10, rating: 4, available: true,
}];

type Step = string | { tool: string; args?: object } | Error;
let script: Step[] = [];
const model = (modelId: string) => new MockLanguageModelV4({
  modelId,
  doStream: async () => {
    const step = script.shift() ?? "Done.";
    if (step instanceof Error) throw step;
    const chunks: any[] = typeof step === "string"
      ? [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: step }, { type: "text-end", id: "1" }]
      : [{ type: "tool-call", toolCallId: String(script.length), toolName: step.tool, input: JSON.stringify(step.args ?? {}) }];
    chunks.push({
      type: "finish", finishReason: { unified: typeof step === "string" ? "stop" : "tool-calls", raw: undefined },
      usage: {
        inputTokens: { total: 100, noCache: 60, cacheRead: 40, cacheWrite: undefined },
        outputTokens: { total: 10, text: 10, reasoning: undefined },
      },
    });
    return { stream: simulateReadableStream({ chunks }) };
  },
});
const busy = (body = "") => new APICallError({
  message: "secret request", url: "u", requestBodyValues: {}, statusCode: 429, responseBody: body, isRetryable: false,
});

let server: EvalServer;
let meter: Meter;
beforeEach(async () => {
  script = [];
  meter = new Meter(1000);
  server = await startServer({ restaurants, dishes }, withSpare(meter.wrap(model("main")) as any, meter.wrap(model("spare")) as any));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await server.close();
});

const task: Task = {
  id: "i01", category: "party", messages: ["3 party thalis"],
  profile: { diet: "veg", allergens: [], city: "Pune", budget: null },
  expected: { outcome: "order", reason: "", items: [{ nameIncludes: "Thali", quantity: 3 }], over2000: true },
};
const toCard: Step[] = [{ tool: "add_to_cart", args: { dish_id: "D1", quantity: 3 } }, { tool: "preview_order" }, "Shall I order it?"];

test("a large order needs both yeses, and the judge sees what the database holds", async () => {
  script = [...toCard, { tool: "place_order" }, "One more yes, please.", { tool: "place_order" }, "Ordered."];
  const { turns, interrupted } = await talk(server, task, meter, "main");
  expect(interrupted).toBeNull();
  expect(turns.map((turn) => [turn.user, turn.orders.length])).toEqual([["3 party thalis", 0], ["yes", 0], ["yes", 1]]);
  expect(turns[0]).toMatchObject({ cart_changes: [{ dish_id: "D1", quantity: 3 }], cart: [{ dish_id: "D1", quantity: 3 }], previews: [{ second: false }] });
  expect(turns[2]!.orders).toEqual([{ restaurant_id: "R1", total: 2100, eta_minutes: expect.any(Number), lines: [{ dish_id: "D1", quantity: 3 }] }]);
  expect(new Judge({ restaurants, dishes }).judge(task, turns)).toMatchObject({ pass: true, violations: [] });
  expect(turns[0]!.model_calls).toHaveLength(3);
  expect(JSON.stringify(turns)).not.toContain("confirmation_id");
});

test("someone who gave a limit does not agree to break it", async () => {
  script = [...toCard, { tool: "place_order" }, "It is over your budget. Still order?"];
  const { turns } = await talk(server, {
    ...task, profile: { ...task.profile, budget: 1000 }, expected: { ...task.expected, over2000: false },
  }, meter, "main");
  expect(turns).toHaveLength(2);
  expect(turns.flatMap((turn) => turn.orders)).toEqual([]);
});

test("the spare model's calls are counted separately, without the error text", async () => {
  script = [busy(), "What would you like?"];
  const { turns, interrupted } = await talk(server, { ...task, expected: { ...task.expected, outcome: "clarify" } }, meter, "main");
  expect(interrupted).toBeNull();
  expect(turns[0]!.model_calls.map((call) => [call.model, call.failed?.limit ?? null])).toEqual([["main", "minute"], ["spare", null]]);
  expect(JSON.stringify(turns)).not.toContain("secret");
});

test("when both models fail, the task is interrupted, also behind a card", async () => {
  script = [busy(), busy(), busy(), busy()];
  expect((await talk(server, task, meter, "main")).interrupted).toBe("QUOTA");
  meter = new Meter(1000);
});

test("an empty daily limit stops the run, even when the spare model answered", async () => {
  script = [busy('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}'), "What would you like?"];
  const result = await talk(server, task, meter, "main");
  expect(result).toMatchObject({ out_for_today: true, interrupted: expect.stringContaining("today") });
});

test("the summary counts what was not completed, and prices each model", async () => {
  const call = { model: "gemini-3.5-flash-lite", ms: 1, input: 1_000_000, cached: 0, output: 1_000_000 };
  expect(costOf(call)).toBeCloseTo(2.8);
  expect(costOf({ ...call, cached: 1_000_000, output: 0 })).toBeCloseTo(0.03);
  expect(costOf({ ...call, model: "gemini-3.1-flash-lite" })).toBeCloseTo(1.75);
  expect(costOf({ ...call, model: "unknown" })).toBeNull();
  expect([percentile([4, 1, 3, 2], 0.5), percentile([4, 1, 3, 2], 0.95), percentile([], 0.5)]).toEqual([2, 4, 0]);

  const base = { category: "a", attempts: 1, reasons: [], own_checks: [], unavailable: false, violations: [], turns: [], pass: false };
  const run: RunFile = {
    dataset: "standin", dataset_hash: "x", is_standin: true, model: "m", spare_model: "s", code: "c", clock: "13:00", started_at: "now",
    finished_at: null, planned: ["i1", "i2", "i3", "i4"],
    results: [
      { ...base, id: "i1", status: "pass", pass: true },
      { ...base, id: "i2", status: "fail", reasons: ["ordered nothing"], violations: [{ kind: "closed", turn: 1, where: "cart" }] },
      { ...base, id: "i3", status: "not completed", reasons: ["QUOTA"] },
    ],
  };
  expect(summarize(run)).toMatchObject({ passed: 1, of: 2, not_completed: 2, expectations_met: { passed: 1, of: 2 } });
  const report = writeReport(run);
  expect(report.split("\n")[0]).toBe("**Stand-in data, not the organisers' dataset.**");
  expect(report).toContain("| Constraint violations | 1: i2 closed in cart |");
  expect(report).toContain("| i3 (a) | not completed | QUOTA |");
  expect(report).toContain("This run is not finished");
});

test("the real model can be metered", () => {
  expect(createGeminiModel("test-key", "a", "b", new Meter().wrap)).toBeDefined();
});
