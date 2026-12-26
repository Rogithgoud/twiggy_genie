import { afterEach, expect, test, vi } from "vitest";
import { allowedHosts, loadConfig } from "./config.js";

const HOSTS = {
  VERCEL_URL: "twiggy-abc123.vercel.app", VERCEL_BRANCH_URL: "twiggy-git-main.vercel.app",
  VERCEL_PROJECT_PRODUCTION_URL: "Twiggy.vercel.app", ALLOWED_HOSTS: "food.example.com",
};
const hostsWith = (env: Record<string, string>) => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return allowedHosts(loadConfig());
};
afterEach(() => vi.unstubAllEnvs());

test("on Vercel the deployment's own host names are allowed", () => {
  expect(hostsWith({ ...HOSTS, VERCEL: "1" })).toEqual([
    "food.example.com", "twiggy-abc123.vercel.app", "twiggy-git-main.vercel.app", "twiggy.vercel.app"]);
});
test("elsewhere those variables mean nothing", () => {
  expect(hostsWith({ ...HOSTS, VERCEL: "" })).toEqual(["food.example.com"]);
});
