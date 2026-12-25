import type { LanguageModel } from "ai";
import { Router } from "express";
import { z } from "zod";
import type { Context } from "../domain/context.js";
import { getProfile } from "../domain/profile.js";
import { getUsual } from "../domain/usual.js";
import { AppError } from "../errors.js";
import { requireUser, userIdOf } from "../http/session.js";
import { openStream } from "../http/stream.js";
import { createConversation, latestConversation } from "./store.js";
import { startTurn } from "./turn.js";

export const MAX_MESSAGE = 1000;
const messageInput = z.strictObject({
  text: z.string().trim().min(1).max(MAX_MESSAGE),
  confirmation_id: z.string().max(100).optional(),
});

export function createGenieRoutes(context: Context, model: LanguageModel | undefined): Router {
  const router = Router();
  const running = new Map<string, AbortController>();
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
    const key = `${userIdOf(res)}/${req.params.id}`;
    const answer = await startTurn({
      context, model, text, stop: stop.signal,
      mcpUrl: `http://127.0.0.1:${req.socket.localPort}/mcp`,
      userId: userIdOf(res),
      conversationId: req.params.id,
      confirmationId: confirmation_id ?? null,
    });
    running.set(key, stop);
    try {
      // Leaving the page does not stop the answer; it is there on return.
      await answer(openStream(res));
    } finally {
      running.delete(key);
      res.end();
    }
  });
  router.post("/conversations/:id/stop", (req, res) => {
    running.get(`${userIdOf(res)}/${req.params.id}`)?.abort();
    res.json({ ok: true });
  });
  return router;
}
