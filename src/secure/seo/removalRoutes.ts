import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { audit } from "../store.ts";
import { objectId, text } from "../validation.ts";
import { LEVELS } from "./pinArea.ts";
import { countPages, PAGE_KINDS, PAGE_STATUSES, pageGroups, removePages, restorePages } from "./removal.ts";
import type { Auth } from "./routes.ts";

export const locationSlug = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const locationSlugs = z.array(locationSlug).min(1).max(500).transform((slugs) => [...new Set(slugs)]);
export const pageMatch = z.strictObject({
  slugs: locationSlugs.optional(), inside: locationSlugs.optional(), levels: z.array(z.enum(LEVELS)).min(1).optional(), kinds: z.array(z.enum(PAGE_KINDS)).min(1).optional(),
  status: z.enum(PAGE_STATUSES).optional(), search: text(2, 60).optional(),
});
const empty = z.strictObject({});
const expected = z.number().int().min(1).max(1_000_000);

/** Taking location pages off the website, one, many or all at once, and bringing them back */
export function createSeoRemoval(auth: Auth) {
  const router = Router();

  router.get("/seo-audit/location-pages", ...auth.requirePermission("seo.read"), async (req, res) => {
    const { inside } = parse(z.strictObject({ inside: locationSlug.optional() }), req.query);
    res.json({ success: true, data: await pageGroups(inside ? [inside] : undefined) });
  });

  router.post("/seo-audit/location-pages/count", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    res.json({ success: true, data: { count: await countPages(parse(pageMatch, req.body)) } });
  });

  router.post("/seo-audit/location-pages/remove", ...auth.requirePermission("seo.archive"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(z.strictObject({ match: pageMatch, expected }), req.body);
    const result = await removePages(input.match, input.expected, res.locals.actor._id);
    await audit(req, "SEO_LOCATION_PAGES_REMOVED", "seo_place", result.removal, input.match, { removed: result.count });
    res.json({ success: true, data: result });
  });

  router.post("/seo-audit/location-pages/restore", ...auth.requirePermission("seo.restore"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(z.union([z.strictObject({ slugs: locationSlugs }), z.strictObject({ removal: objectId })]), req.body);
    const restored = await restorePages(input);
    if (!restored) throw new HttpError(404, "These pages are not removed. Reload the list.");
    await audit(req, "SEO_LOCATION_PAGES_RESTORED", "seo_place", "removal" in input ? input.removal : input.slugs.length === 1 ? input.slugs[0] : `${input.slugs.length} pages`, undefined, { restored, ...("slugs" in input && { slugs: input.slugs }) });
    res.json({ success: true, data: { restored } });
  });
  return router;
}
