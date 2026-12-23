import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// The single .env file lives at the repository root.
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));

// A line such as "MONGODB_URI=" gives an empty string; treat it as not set.
const emptyAsUnset = (value: unknown) => (value === "" ? undefined : value);

const envSchema = z.object({
  PORT: z.preprocess(
    emptyAsUnset,
    z.coerce.number().int().min(1).max(65535).default(4000),
  ),
  MONGODB_URI: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, "must start with mongodb:// or mongodb+srv://")
      .optional(),
  ),
  GEMINI_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(): Config {
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // Report variable names and reasons only, never the values.
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join(".")}: ${issue.message}`,
    );
    throw new Error(`Invalid environment variables:\n${problems.join("\n")}`);
  }
  return result.data;
}
