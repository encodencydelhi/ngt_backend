// Admin API of "SEO for all pages": POST /seo-audit/generate-all starts the job. Its progress, its per-page results and
// its stop button are those of every other SEO job: GET /seo-audit/status/:jobId and POST /seo-audit/cancel.
import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { audit } from "../store.ts";
import { type CmsSource, GENERATE_MODES, listSeoPages } from "./generate.ts";
import { triggerGenerateAll } from "./jobs.ts";
import { actorOf, type Auth } from "./routes.ts";
import { seoConfig } from "./runtime.ts";

const empty = z.strictObject({});
const body = z.strictObject({ mode: z.enum(GENERATE_MODES) });

export function createSeoGenerate(auth: Auth, source: CmsSource) {
  const router = Router();

  router.get("/seo-audit/generate-all", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const pages = await listSeoPages(source);
    res.json({ success: true, data: { ready: Boolean(seoConfig().OPENAI_API_KEY), pages: pages.filter((page) => !page.hidden).length } });
  });

  router.post("/seo-audit/generate-all", ...auth.requirePermission("seo.update"), async (req, res) => {
    const { mode } = parse(body, req.body ?? {});
    if (!seoConfig().OPENAI_API_KEY) throw new HttpError(503, "No OpenAI key is saved. Add it in Settings → Keys & integrations first.");
    const result = await triggerGenerateAll(actorOf(res), mode, source);
    if (!result.started) throw new HttpError(409, "Another audit or SEO job is already running.");
    await audit(req, "SEO_GENERATE_ALL_STARTED", "seo_job", result.jobId, undefined, { mode });
    res.status(202).json({ success: true, data: { jobId: result.jobId } });
  });

  return router;
}
