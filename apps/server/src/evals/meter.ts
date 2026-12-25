import { APICallError, wrapLanguageModel } from "ai";
import type { Model } from "../genie/model.js";

export type ModelCall = {
  model: string;
  /** Without waiting for a free slot. */
  ms: number;
  input: number;
  cached: number;
  output: number;
  failed?: { status: number | null; limit?: "minute" | "day" };
};

const MINUTE = 60_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Counts every request to a model and stays below the free limit per minute. */
export class Meter {
  calls: ModelCall[] = [];
  /** Time spent waiting for a free slot, which is not Genie's own time. */
  waited = 0;
  private readonly sent = new Map<string, number[]>();
  private readonly blockedUntil = new Map<string, number>();

  constructor(private readonly perMinute = 14) {}

  /** Starts counting a new turn. */
  reset(): void {
    this.calls = [];
    this.waited = 0;
  }

  /** Waits until a whole turn probably fits, so that no answer is slowed down half-way. */
  async beforeTurn(model: string, room = 6): Promise<void> {
    const blocked = (this.blockedUntil.get(model) ?? 0) - Date.now();
    if (blocked > 0) await sleep(blocked);
    await this.waitUntil(model, this.perMinute - room, Infinity);
  }

  private async waitUntil(model: string, most: number, longest: number): Promise<void> {
    const recent = (this.sent.get(model) ?? []).filter((at) => at > Date.now() - MINUTE);
    this.sent.set(model, recent);
    if (recent.length <= most) return;
    const free = recent[recent.length - most - 1]! + MINUTE - Date.now() + 50;
    await sleep(Math.min(free, longest));
  }

  wrap = (model: Model): Model => wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream }) => {
        const name = model.modelId;
        const asked = Date.now();
        // Genie gives up when the first word takes 40 seconds, so wait less than that.
        await this.waitUntil(name, this.perMinute - 1, 25_000);
        const start = Date.now();
        this.waited += start - asked;
        this.sent.get(name)!.push(start);

        const call: ModelCall = { model: name, ms: 0, input: 0, cached: 0, output: 0 };
        this.calls.push(call);
        const fail = (error: unknown) => {
          call.ms = Date.now() - start;
          call.failed = this.describe(name, error);
        };
        try {
          const result = await doStream();
          return {
            ...result,
            stream: result.stream.pipeThrough(new TransformStream({
              transform: (chunk, controller) => {
                if (chunk.type === "error") fail(chunk.error);
                if (chunk.type === "finish") {
                  call.ms = Date.now() - start;
                  call.input = chunk.usage.inputTokens.total ?? 0;
                  call.cached = chunk.usage.inputTokens.cacheRead ?? 0;
                  call.output = chunk.usage.outputTokens.total ?? 0;
                }
                controller.enqueue(chunk);
              },
            })),
          };
        } catch (error) {
          fail(error);
          throw error;
        }
      },
    },
  }) as Model;

  /** Keeps the kind of failure only. The full error holds the request. */
  private describe(model: string, error: unknown): NonNullable<ModelCall["failed"]> {
    if (!APICallError.isInstance(error)) return { status: null };
    const status = error.statusCode ?? null;
    if (status !== 429) return { status };
    const body = error.responseBody ?? "";
    const seconds = Number(/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1] ?? 60);
    this.blockedUntil.set(model, Date.now() + Math.min(seconds + 2, 120) * 1000);
    return { status, limit: /PerDay/i.test(body) ? "day" : "minute" };
  }
}
