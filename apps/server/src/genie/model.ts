import { createGoogle } from "@ai-sdk/google";
import { APICallError, wrapLanguageModel, type LanguageModel } from "ai";

export type Model = Extract<Parameters<typeof wrapLanguageModel>[0]["model"], { specificationVersion: "v4" }>;

/** Uses the spare model when the first one is out of quota or overloaded. */
export function withSpare(first: Model, spare: Model): LanguageModel {
  return wrapLanguageModel({
    model: first,
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream, params }) => {
        try {
          return await doStream();
        } catch (error) {
          const status = APICallError.isInstance(error) ? error.statusCode : undefined;
          if (status !== 429 && (status ?? 0) < 500) throw error;
          console.warn(`${first.modelId} answered ${status}, using ${spare.modelId}`);
          return spare.doStream(params);
        }
      },
    },
  });
}

/** Free limits count per model, so a second model roughly doubles them. */
export function createGeminiModel(
  apiKey: string, name: string, spareName: string, wrap: (model: Model) => Model = (model) => model,
): LanguageModel {
  const google = createGoogle({ apiKey });
  return withSpare(wrap(google(name)), wrap(google(spareName)));
}
