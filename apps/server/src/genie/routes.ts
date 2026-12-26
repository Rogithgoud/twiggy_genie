import { waitUntil } from "@vercel/functions";
import type { LanguageModel } from "ai";
import { Router } from "express";
import { z } from "zod";
import type { Context } from "../domain/context.js";
import { getProfile } from "../domain/profile.js";
import { getUsual } from "../domain/usual.js";
import { AppError } from "../errors.js";
import { requireUser, userIdOf } from "../http/session.js";
import { openStream } from "../http/stream.js";
import type { McpFetch } from "../mcp/endpoint.js";
import { createConversation, latestConversation, requestStop, stopRequested } from "./store.js";
import { startTurn } from "./turn.js";

export const MAX_MESSAGE = 1000;
const messageInput = z.strictObject({
  text: z.string().trim().min(1).max(MAX_MESSAGE),
  confirmation_id: z.string().max(100).optional(),
});

export function createGenieRoutes(context: Context, model: LanguageModel | undefined, mcpFetch: McpFetch): Router {
  const router = Router();
  router.use(requireUser(context));

  router.get("/", async (_req, res) => {
    const userId = userIdOf(res);
    const [conversation, usual, { budget }] = await Promise.all([
      latestConversation(context, userId), getUsual(context, userId), getProfile(context.db, userId)]);
    res.json({ ready: model !== undefined, conversation, usual, budget });
  });
  router.post("/conversations", async (_req, res) => {
    res.status(201).json({ id: await createConversation(context, userIdOf(res)) });
  });

  router.post("/conversations/:id/messages", async (req, res) => {
    if (!model) throw new AppError(503, "GENIE_OFF", "Genie is not set up on this server. It needs a Gemini API key.");
    const { text, confirmation_id } = messageInput.parse(req.body);
    const stop = new AbortController();
    const answer = await startTurn({
      context, model, text, stop: stop.signal,
      mcpFetch,
      userId: userIdOf(res),
      conversationId: req.params.id,
      confirmationId: confirmation_id ?? null,
    });
    // Stop may reach another server, so it is a mark in the database that this one looks for.
    const watch = setInterval(() => {
      stopRequested(context, req.params.id).then((asked) => asked && stop.abort(), () => {});
    }, 700);
    // Leaving the page does not stop the answer; it is there on return. waitUntil
    // tells Vercel to keep the function running for it, and does nothing elsewhere.
    const done = answer(openStream(res)).finally(() => clearInterval(watch));
    waitUntil(done.catch(() => {}));
    try {
      await done;
    } finally {
      res.end();
    }
  });
  router.post("/conversations/:id/stop", async (req, res) => {
    await requestStop(context, userIdOf(res), req.params.id);
    res.json({ ok: true });
  });
  return router;
}
