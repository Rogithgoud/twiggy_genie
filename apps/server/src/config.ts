import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// The single .env file lives at the repository root.
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));

// A line such as "DATABASE_URL=" gives an empty string; treat it as not set.
const emptyAsUnset = (value: unknown) => (value === "" ? undefined : value);

const envSchema = z.object({
  PORT: z.preprocess(
    emptyAsUnset,
    z.coerce.number().int().min(1).max(65535).default(4000),
  ),
  DATABASE_URL: z.preprocess(
    emptyAsUnset,
    z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must start with postgres:// or postgresql://")
      .optional(),
  ),
  // Demo orders take about 2.5 minutes at speed 1. 10 is ten times faster.
  ORDER_SPEED: z.preprocess(emptyAsUnset, z.coerce.number().min(0.1).max(1000).default(1)),
  // shown: only the dataset's is_open decides. enforced: the hours count as well.
  OPENING_HOURS: z.preprocess(emptyAsUnset, z.enum(["shown", "enforced"]).default("shown")),
  // Anyone can make a test user with this on, so it can be switched off.
  EVAL_TOKENS: z.preprocess(emptyAsUnset, z.enum(["on", "off"]).default("on")),
  // Host names this server is reached at, besides localhost. /mcp refuses others.
  ALLOWED_HOSTS: z.preprocess(
    emptyAsUnset,
    z.string().default("").transform((text) => text.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean))
      .refine((hosts) => hosts.every((host) => /^[a-z0-9.-]+$/.test(host)),
        "must be host names without https:// or a port, separated by commas"),
  ),
  NODE_ENV: z.string().optional(),
  // Set by Vercel itself: "1", and the host names of this deployment.
  VERCEL: z.preprocess(emptyAsUnset, z.string().optional()),
  VERCEL_URL: z.string().optional(),
  VERCEL_BRANCH_URL: z.string().optional(),
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  // Genie is switched off without a key.
  GEMINI_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
  GEMINI_MODEL: z.preprocess(emptyAsUnset, z.string().regex(/^[\w.-]+$/).default("gemini-3.5-flash-lite")),
  // Used when the first model is out of its free limit or overloaded.
  GEMINI_SPARE_MODEL: z.preprocess(emptyAsUnset, z.string().regex(/^[\w.-]+$/).default("gemini-3.1-flash-lite")),
});

export type Config = z.infer<typeof envSchema>;

/** The host names /mcp accepts besides localhost: the configured ones and the deployment's own. */
export const allowedHosts = (config: Config): string[] => [
  ...config.ALLOWED_HOSTS,
  ...(config.VERCEL
    ? [config.VERCEL_URL, config.VERCEL_BRANCH_URL, config.VERCEL_PROJECT_PRODUCTION_URL]
      .flatMap((host) => (host ? [host.toLowerCase()] : []))
    : []),
];

export function loadConfig(): Config {
  if (!process.env.VERCEL && existsSync(envFile)) process.loadEnvFile(envFile);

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
