import { Router } from "express";
import { z } from "zod";
import * as auth from "../domain/auth.js";
import { addOrderRules, changeItem, clearCart, getCart, MAX_QUANTITY } from "../domain/cart.js";
import { getMenu, searchDishes } from "../domain/catalogue.js";
import { placeOrder, previewOrder } from "../domain/checkout.js";
import type { Context } from "../domain/context.js";
import { cancelOrder, getOrder, listOrders } from "../domain/orders.js";
import { getProfile, updateProfile } from "../domain/profile.js";
import { MAX_SPICE } from "../domain/spice.js";
import { AppError } from "../errors.js";
import { openStream } from "./stream.js";
import { rateLimit } from "./rate-limit.js";
import { clearSessionCookie, readToken, requireUser, setSessionCookie, userIdOf } from "./session.js";

export type RouteOptions = { secureCookies: boolean; evalTokens: boolean };

const rupees = z.number().int().positive().max(1_000_000);
const word = z.string().trim().min(1).max(100);
const allergens = z.array(z.string().trim().max(50)).max(30);

const profileFields = {
  diet: word,
  allergens,
  city: word,
  address: z.string().trim().max(300).nullable(),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  budget: rupees.nullable(),
};
const profileInput = z.strictObject(profileFields).partial({ address: true, lat: true, lng: true, budget: true });
const profileChanges = z.strictObject(profileFields).partial();

const signUpInput = z.strictObject({
  email: z.email().max(200),
  password: z.string().min(8).max(200),
  profile: profileInput,
});
const logInInput = z.strictObject({ email: z.string().max(200), password: z.string().max(200) });
// The organisers' sample profiles leave the budget out when there is none.
const evalInput = z.strictObject({ diet: word, allergens, city: word, budget: rupees.nullable().default(null) });

const extraRules = { extra_diet: word.optional(), extra_allergens: allergens.optional() };
const itemInput = z.strictObject({
  dish_id: word,
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  replace_cart: z.boolean().optional(),
});
const quantityInput = z.strictObject({ quantity: z.number().int().min(0).max(MAX_QUANTITY) });

// In a web address everything is text, so numbers and lists are converted.
const numeric = z.coerce.number().min(0);
const searchQuery = z.strictObject({
  text: z.string().trim().max(100).optional(),
  cuisine: word.optional(),
  food_type: z.enum(["jain", "veg", "egg", "nonveg"]).optional(),
  max_price: numeric.optional(),
  min_rating: numeric.max(5).optional(),
  min_spice: numeric.max(MAX_SPICE).optional(),
  max_spice: numeric.max(MAX_SPICE).optional(),
  max_eta: numeric.optional(),
  include_closed: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  sort: z.enum(["rating", "price", "eta"]).optional(),
  limit: numeric.int().min(1).max(100).optional(),
  extra_diet: word.optional(),
  extra_allergens: z.string().max(500).transform((v) => v.split(",")).optional(),
});

const STREAM_MINUTES = 4;

/** Routes only check the input and call the domain code; no rules live here. */
export function createRoutes(context: Context, { secureCookies, evalTokens }: RouteOptions): Router {
  const router = Router();

  router.post("/auth/signup", rateLimit(20, 60), async (req, res) => {
    const token = await auth.signUp(context, signUpInput.parse(req.body));
    setSessionCookie(res, token, secureCookies);
    res.status(201).json({ token });
  });
  router.post("/auth/login", rateLimit(20, 15), async (req, res) => {
    const token = await auth.logIn(context, logInInput.parse(req.body));
    setSessionCookie(res, token, secureCookies);
    res.json({ token });
  });
  router.post("/auth/logout", async (req, res) => {
    const token = readToken(req);
    if (token) await auth.removeToken(context, token);
    clearSessionCookie(res);
    res.json({ ok: true });
  });
  router.post("/eval/token", rateLimit(200, 10), async (req, res) => {
    if (!evalTokens) throw new AppError(404, "NOT_FOUND", "Test tokens are switched off.");
    res.status(201).json({ token: await auth.createEvalUser(context, evalInput.parse(req.body)) });
  });

  const user = requireUser(context);

  router.get("/profile", user, async (_req, res) => {
    const userId = userIdOf(res);
    const [profile, email] = await Promise.all([getProfile(context.db, userId), auth.getEmail(context, userId)]);
    res.json({ email, ...profile });
  });
  router.patch("/profile", user, async (req, res) => {
    // Drop fields that were not sent, so they keep their current value.
    const changes = Object.fromEntries(
      Object.entries(profileChanges.parse(req.body)).filter(([, value]) => value !== undefined));
    res.json(await updateProfile(context, userIdOf(res), changes));
  });

  router.get("/tokens", user, async (_req, res) => {
    res.json({ tokens: await auth.listAssistantTokens(context, userIdOf(res)) });
  });
  router.post("/tokens", user, rateLimit(30, 60), async (_req, res) => {
    res.status(201).json({ token: await auth.createAssistantToken(context, userIdOf(res)) });
  });
  router.delete("/tokens/:id", user, async (req, res) => {
    await auth.revokeAssistantToken(context, userIdOf(res), word.parse(req.params.id));
    res.json({ ok: true });
  });

  router.get("/restaurants", user, async (req, res) => {
    res.json(await searchDishes(context, userIdOf(res), searchQuery.parse(req.query)));
  });
  router.get("/restaurants/:id/menu", user, async (req, res) => {
    res.json(await getMenu(context, userIdOf(res), word.parse(req.params.id)));
  });

  router.get("/cart", user, async (_req, res) => {
    res.json(await getCart(context, userIdOf(res)));
  });
  router.post("/cart/items", user, async (req, res) => {
    res.json(await changeItem(context, userIdOf(res), { ...itemInput.parse(req.body), mode: "add" }));
  });
  router.put("/cart/items/:dishId", user, async (req, res) => {
    const { quantity } = quantityInput.parse(req.body);
    const dish_id = word.parse(req.params.dishId);
    res.json(await changeItem(context, userIdOf(res), { dish_id, quantity, mode: "set" }));
  });
  router.delete("/cart", user, async (_req, res) => {
    res.json(await clearCart(context, userIdOf(res)));
  });
  router.post("/cart/rules", user, async (req, res) => {
    res.json(await addOrderRules(context, userIdOf(res), z.strictObject(extraRules).parse(req.body)));
  });

  router.post("/orders/preview", user, async (req, res) => {
    const input = z.strictObject({ max_total: rupees.optional() }).parse(req.body ?? {});
    res.json(await previewOrder(context, userIdOf(res), input));
  });
  router.post("/orders", user, async (req, res) => {
    const input = z.strictObject({ confirmation_id: word }).parse(req.body);
    const result = await placeOrder(context, userIdOf(res), input);
    res.status(result.status === "placed" ? 201 : 200).json(result);
  });
  router.get("/orders", user, async (_req, res) => {
    res.json({ orders: await listOrders(context, userIdOf(res)) });
  });
  router.get("/orders/:id", user, async (req, res) => {
    res.json(await getOrder(context, userIdOf(res), word.parse(req.params.id)));
  });
  // Pushes the order whenever its status changes, and ends when it is finished. Vercel
  // stops a request after 5 minutes, so this ends earlier and the browser connects again.
  router.get("/orders/:id/events", user, async (req, res) => {
    const id = word.parse(req.params.id);
    let order = await getOrder(context, userIdOf(res), id);
    const send = openStream(res);
    send(order);
    const until = Date.now() + STREAM_MINUTES * 60_000;
    while (order.status !== "DELIVERED" && order.status !== "CANCELLED" && !res.destroyed && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const next = await getOrder(context, userIdOf(res), id).catch(() => null);
      if (!next) break;
      if (next.status !== order.status) send(next);
      order = next;
    }
    res.end();
  });
  router.post("/orders/:id/cancel", user, async (req, res) => {
    res.json(await cancelOrder(context, userIdOf(res), word.parse(req.params.id)));
  });

  return router;
}
