# ngt_backend: rules for every agent and developer

Read this file before you change anything in this repo, whether you are an AI agent (Codex, Claude Code, Cursor, Copilot) or a developer. These rules keep the backend secure and stop old mistakes from coming back. If a task asks for something these rules forbid, stop and ask your developer or Manish (the owner). Do not work around a rule.

## Before you call a task done

- [ ] `npm run check` passes: typecheck, lint and every test.
- [ ] `npm audit` reports 0 vulnerabilities.
- [ ] Every new or changed route has tests (see "Tests" below).
- [ ] No `console.*`, no secrets, and no personal data in code, logs, tests or docs.
- [ ] Nothing is hard-deleted, and no GET request writes to the database.
- [ ] The commit message says what changed and why.

## How the project is laid out

- `server.js` is the entry point (JavaScript). It wires everything in this order: request id, helmet, request log, health checks (`/healthz`, `/readyz`), CORS, the Razorpay webhook, the global rate limit, the IP block, the CMS upload router, the 100kb JSON limit, `rejectUnsafeKeys`, the secure routers, **the gate**, and last the legacy routers.
- `src/secure/**/*.ts` is strict TypeScript. **All new code goes here.**
- `src/routes`, `src/controllers` and `src/models` are legacy JavaScript and **frozen**: add no new routes, handlers or models there.
  - The CMS (`site_pages`, `about_us`, `seo`) still lives there until it is migrated. You may edit content defaults and fix bugs in it, but you must not add endpoints or add database writes to read paths.
  - Many legacy files are no longer mounted and will be deleted. Never import them again.
- **The gate** is the block in `server.js` just before `// Routes`. It answers 404 for every route that is not mounted before it, except a small list (`publicReads`, `authenticatedCmsRoutes`). Never add to those lists to expose a legacy route. Write a secure router and mount it before the gate.
- `tests/*.test.ts` run with `node --test` on an in-memory MongoDB (mongodb-memory-server).

## Adding an API route (the only allowed pattern)

1. Create `src/secure/<feature>.ts` (or a folder), exporting `create<Feature>(config, auth)` that returns an Express `Router`.
2. Mount it in `server.js` **before the gate**: `app.use("/api/v1", createFeature(config, auth));`
3. Parse **every** input (params, query and body) with Zod through `parse()` from `http.ts`. Use `z.strictObject`, and reuse the helpers in `validation.ts` (`text(min, max)`, `name`, `email`, `mobile`, `worldPhone`, `objectId`, `pincode`, `pan`, `pagination`).
4. **Admin routes** use `...auth.requirePermission("<module>.<action>")`.
   - Actions are `read`, `create`, `update`, `archive`, `restore`, `export` and `manage`. A new module is added to `modules` in `auth.ts`.
   - Sensitive actions also pass their step-up action, for example `auth.requirePermission("donation.update", "editDonation")`. The actions are listed in `stepUpActions` in `siteSettings.ts`.
   - Never check a role by its name, and never trust anything the client says about who the user is.
5. **Public routes** are rate limited with `await limit(req, "<scope>", ip(req), max, windowMs)`. Public forms go through the existing intake in `forms.ts` (Turnstile, signed ticket, dedup, OTP). Do not build a second public form pipeline.
6. Every write records an audit entry: `await audit(req, "ACTION_NAME", "entity", id, before, after)`.
7. Errors are thrown as `new HttpError(status, "safe message")`. Never send a database or library error message to the client.
8. Indexes go in an exported `<feature>Indexes()` function that `start()` in `server.js` calls.
9. Write tests, copying the harness in `tests/security.test.ts`.

A minimal example. It passes typecheck and lint in this repo:

```ts
// src/secure/notes.ts
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { audit, database, live } from "./store.ts";
import { objectId, text } from "./validation.ts";

type Note = { _id: ObjectId; title: string; createdAt: Date; deletedAt: Date | null; deletedBy?: ObjectId | null };
const notes = () => database().collection<Note>("ngt_notes");
const createBody = z.strictObject({ title: text(2, 120) });
const idParams = z.strictObject({ id: objectId });

export async function noteIndexes() {
  await notes().createIndex({ deletedAt: 1, createdAt: -1 });
}

export function createNotes(_config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  router.get("/notes/admin", ...auth.requirePermission("content.read"), async (_req, res) => {
    res.json({ success: true, data: await notes().find(live).sort({ createdAt: -1 }).limit(100).toArray() });
  });
  router.post("/notes/admin", ...auth.requirePermission("content.create"), async (req, res) => {
    const { title } = parse(createBody, req.body);
    const note: Note = { _id: new ObjectId(), title, createdAt: new Date(), deletedAt: null };
    await notes().insertOne(note);
    await audit(req, "NOTE_CREATED", "note", note._id.toHexString(), undefined, { title });
    res.status(201).json({ success: true, data: note });
  });
  router.post("/notes/admin/:id/archive", ...auth.requirePermission("content.archive"), async (req, res) => {
    const { id } = parse(idParams, req.params);
    const before = await notes().findOneAndUpdate({ _id: new ObjectId(id), ...live }, { $set: { deletedAt: new Date(), deletedBy: res.locals.actor._id } });
    if (!before) throw new HttpError(404, "Note not found");
    await audit(req, "NOTE_ARCHIVED", "note", id, before);
    res.json({ success: true });
  });
  return router;
}
```

## Data rules

- **Never hard delete.** Do not use `deleteOne`, `deleteMany`, `findOneAndDelete` or `drop`. To archive, set `deletedAt` and `deletedBy`; to restore, set them back to `null`. Read with the `live` filter from `store.ts`.
- **A GET never writes.** Do not call save, update, upsert or seed on a read path. Seed defaults from a script or when content is saved.
- **Public responses list their fields explicitly.** Never return internal fields (`__v`, `createdBy`, staff emails, internal notes, `deletedAt`) or inactive, draft or archived rows.
- **Sensitive values are encrypted** (PAN, ID numbers): `packSecret` and `unpackSecret` from `crypto.ts`, with `DATA_ENCRYPTION_KEY`. Never put them in lists, logs or exports unless the route requires the matching permission and step-up.
- **Login TOTP is always mandatory** for staff and must never become a setting.

## Files and uploads

- Admin uploads go only through `POST /api/v1/uploads?folder=...` (`src/secure/cmsUploads.ts`). A new folder is added to `folders` in that file, with its permission and file kinds. Never write a second Cloudinary upload route.
- Trust neither file names nor MIME types:
  - Check images with `validateImageBuffer`, and PDFs with `inspectPdf` and `virusScan`.
  - Set multer limits.
  - Authenticate before multer reads the body.
- The Cloudinary client for TypeScript code is `src/secure/media/deps.ts`.

## Payments, messages, notifications (owner rules)

- **One Razorpay webhook only:** `/api/v1/payments/webhooks/razorpay`. A new paid feature registers an `onPayment` handler passed to `createDonations` in `server.js`. Never add another webhook URL.
- **WhatsApp** messages are plain text with no emoji, sent through `whatsapp.ts`. **Email** goes through `sendLetter` in `mail.ts` with the shared email layout. The **admin bell** uses `pushNotification` in `notifications.ts`.

## Logging and secrets

- Use `log` from `src/secure/log.ts`. Lint blocks `console.*` in `src/secure` and `server.js`.
- Never log `req.body`, headers, tokens, OTPs, passwords, PAN, Aadhaar, or full emails and phone numbers. Log an event name and record ids.
- A new env variable gets a Zod rule in `src/secure/env.ts` and a placeholder in `.env.example`. Never commit `.env*`. Never put a real key in code, tests, docs or commit messages.

## Never weaken these

These must not be removed or loosened:

- helmet, HSTS and CSP
- the CORS allowlist
- `rejectUnsafeKeys` and the 100kb JSON limit
- the gate
- rate limits and the IP block
- TOTP and step-up codes
- the production checks in `env.ts`
- soft delete and audit entries

Changes to `auth.ts`, `env.ts`, `http.ts`, `rate.ts`, the gate, donations or payments need Manish's review before merge.

## TypeScript and style

- Strict TypeScript with **erasable syntax only**: no `enum`, `namespace`, constructor parameter properties or decorators, because Node runs the `.ts` files directly. Import local files with the `.ts` extension.
- No `any`, no `@ts-ignore`.
- Match the existing style: double quotes and semicolons. Format only the files you touched (`npm run format -- <files>`). Never reformat other people's files.
- Add no new dependency without Manish's approval.

## Tests

- Every new admin route has tests for: 401 without login, 403 without the permission, 400 on bad input, the success path, and the audit row. An archive route also gets a test proving the row still exists.
- A new public GET gets a test proving that reading changes nothing in the database and that inactive or internal data is not returned.
- Never delete, skip or weaken an existing test to make a change pass. Fix a flaky test instead of retrying it.

## Git and teamwork

- **Ownership:** sompal and Aman own the CMS, SEO and site pages. Manish owns everything else. Before you change someone else's area, ask its owner.
- Commit messages describe the change, for example `feat(careers): add interview stage`, never `c` or `changes`. Keep one topic per commit.
- Run `npm run check` before every push. GitHub CI runs the same check on every push and pull request.
- Agents do not commit, push or force-push unless their developer asked them to, and never rewrite shared history.
