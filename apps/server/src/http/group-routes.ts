import type { Request, RequestHandler, Response, Router } from "express";
import { z } from "zod";
import type { Context } from "../domain/context.js";
import * as groups from "../domain/group.js";
import { rateLimit } from "./rate-limit.js";
import { readCookie, userIdOf } from "./session.js";
import { streamChanges } from "./stream.js";

const id = z.string().trim().min(1).max(100);
const rulesFields = { diet: id, allergens: z.array(z.string().trim().max(50)).max(30) };
const joinInput = z.strictObject({ name: z.string().trim().min(1).max(100), ...rulesFields });

const COOKIE = "twiggy_guest";
const ENDED = { ended: true };

/** Routes for ordering with friends: /group is the host's side, /join/:secret the friends'. */
export function addGroupRoutes(
  router: Router, context: Context, { user, secureCookies }: { user: RequestHandler; secureCookies: boolean },
): void {
  router.get("/group", user, async (_req, res) => {
    res.json({ group: await groups.getHostGroup(context, userIdOf(res)) });
  });
  router.post("/group", user, rateLimit(30, 60), async (req, res) => {
    const { restaurant_id } = z.strictObject({ restaurant_id: id.optional() }).parse(req.body ?? {});
    res.status(201).json({ group: await groups.startGroup(context, userIdOf(res), restaurant_id) });
  });
  router.delete("/group", user, async (_req, res) => {
    await groups.closeGroup(context, userIdOf(res));
    res.json({ ok: true });
  });
  router.put("/group/items/:dishId", user, async (req, res) => {
    const { quantity } = z.strictObject({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
    await groups.setOwnPortions(context, userIdOf(res), id.parse(req.params.dishId), quantity);
    res.json({ group: await groups.getHostGroup(context, userIdOf(res)) });
  });
  router.delete("/group/guests/:guestId/items/:dishId", user, async (req, res) => {
    await groups.removeFriendDish(context, userIdOf(res), id.parse(req.params.guestId), id.parse(req.params.dishId));
    res.json({ group: await groups.getHostGroup(context, userIdOf(res)) });
  });
  router.get("/group/events", user, async (_req, res) => {
    await streamChanges(res, async () => (await groups.getHostGroup(context, userIdOf(res))) ?? ENDED, (view) => "ended" in view);
  });

  // The cookie is sent to this one group only, so it cannot be mixed up with a login or another group.
  const secretOf = (req: Request) => id.parse(req.params.secret);
  const tokenOf = (req: Request) => readCookie(req, COOKIE);
  const view = (req: Request, token = tokenOf(req)) => groups.getGuestView(context, secretOf(req), token);
  const setCookie = (req: Request, res: Response, token: string) => res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: secureCookies, path: `/api/join/${secretOf(req)}`, maxAge: 24 * 3_600_000,
  });
  const changes = rateLimit(300, 10);

  router.get("/join/:secret", async (req, res) => {
    res.json({ link: await groups.lookAtLink(context, secretOf(req)) });
  });
  router.post("/join/:secret", rateLimit(30, 10), async (req, res) => {
    const token = await groups.joinGroup(context, secretOf(req), joinInput.parse(req.body));
    setCookie(req, res, token);
    res.status(201).json(await view(req, token));
  });
  router.get("/join/:secret/group", async (req, res) => {
    res.json(await view(req));
  });
  router.patch("/join/:secret/rules", changes, async (req, res) => {
    const { removed } = await groups.setGuestRules(context, secretOf(req), tokenOf(req), z.strictObject(rulesFields).parse(req.body));
    res.json({ ...(await view(req)), removed });
  });
  router.get("/join/:secret/menu", async (req, res) => {
    res.json(await groups.getGuestMenu(context, secretOf(req), tokenOf(req)));
  });
  router.put("/join/:secret/items/:dishId", changes, async (req, res) => {
    const { quantity } = z.strictObject({ quantity: z.number().int().min(0).max(groups.MAX_PORTIONS_PER_GUEST) }).parse(req.body);
    await groups.setGuestPortions(context, secretOf(req), tokenOf(req), id.parse(req.params.dishId), quantity);
    res.json(await view(req));
  });
  router.get("/join/:secret/events", async (req, res) => {
    await streamChanges(res, () => view(req),
      ({ order }) => order?.status === "DELIVERED" || order?.status === "CANCELLED", ENDED);
  });
}
