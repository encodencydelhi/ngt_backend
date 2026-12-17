# ngt_backend: rules for every agent and developer

Read this whole file before you change anything in this repo, whether you are an AI agent (Codex, Claude Code, Cursor, Copilot) or a developer. These rules keep the backend secure and stop old mistakes from coming back.

- If a task needs something these rules forbid, do not do it and do not work around the rule. Say which rule blocks it.
- If you are unsure whether something is safe, treat it as unsafe.

## Before you call a task done

- [ ] `npm run check` passes: typecheck, lint and every test, including `tests/guardrails.test.ts`.
- [ ] `npm audit` reports 0 vulnerabilities.
- [ ] Every new or changed route has the tests listed under "Tests".
- [ ] Every item in the "Security checklist" holds for your change.
- [ ] No `console.*`, no secrets, and no personal data in code, logs, tests, docs or commit messages.
- [ ] Nothing is hard-deleted, and no GET request writes to the database.
- [ ] The commit message says what changed and why.

## How the project is laid out

- `server.js` is the entry point (JavaScript). It wires everything in this order: request id, helmet, request log, health checks (`/healthz`, `/readyz`), CORS, the Razorpay webhook, the global rate limit, the IP block, the CMS upload router, the 100kb JSON limit, `rejectUnsafeKeys`, the secure routers, **the gate**, and last the legacy CMS routers.
- `src/secure/**/*.ts` is strict TypeScript. **All new code goes here.**
- `src/routes`, `src/controllers` and `src/models` are legacy JavaScript and **frozen**: add no new routes, handlers or models there.
  - The CMS (`site_pages`, `about_us`, `seo`) still lives there until it is migrated. You may edit content defaults and fix bugs in it, but you must not add endpoints or add database writes to read paths.
  - Many legacy files are no longer mounted and will be deleted. Never import them again.
- **The gate** is the block in `server.js` just before `// Routes`. It answers 404 for every route that is not mounted before it, except a small reviewed list (`publicReads`, `authenticatedCmsRoutes`). Never add to those lists to expose a legacy route. Write a secure router and mount it before the gate.
- `tests/*.test.ts` run with `node --test` on an in-memory MongoDB (mongodb-memory-server).

## Adding an API route (the only allowed pattern)

1. Create `src/secure/<feature>.ts` (or a folder), exporting `create<Feature>(config, auth)` that returns an Express `Router`.
2. Mount it in `server.js` **before the gate**: `app.use("/api/v1", createFeature(config, auth));`
3. Parse **every** input (params, query and body) with Zod through `parse()` from `http.ts`. Use `z.strictObject`, and reuse the helpers in `validation.ts` (`text(min, max)`, `name`, `email`, `mobile`, `worldPhone`, `objectId`, `pincode`, `pan`, `pagination`).
4. **Admin routes** use `...auth.requirePermission("<module>.<action>")`.
   - Actions are `read`, `create`, `update`, `archive`, `restore`, `export` and `manage`. A new module is added to `modules` in `auth.ts`.
   - Sensitive actions also pass their step-up action, for example `auth.requirePermission("donation.update", "editDonation")`. The actions are listed in `stepUpActions` in `siteSettings.ts`.
5. **Public routes** are rate limited with `await limit(req, "<scope>", ip(req), max, windowMs)`. Public forms go through the existing intake in `forms.ts` (Turnstile, signed ticket, dedup, OTP). Do not build a second public form pipeline.
6. Every write records an audit entry: `await audit(req, "ACTION_NAME", "entity", id, before, after)`.
7. Errors are thrown as `new HttpError(status, "safe message")`. Never send a database, library or provider error message to the client.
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

## Security checklist (every change)

### Who may do what

- Every admin route checks a permission with `requirePermission`. Hiding a button in the admin is not security.
- Never take identity or rights from the request (`userId`, `role`, `permissions`, `superAdmin`, `staffId`). Use `res.locals.actor` and `res.locals.permissions`, which `auth.ts` sets.
- When a record belongs to someone (a donor's receipt, an applicant's status, a staff member's session), check that in the database query itself, not only after loading. Signed tokens (`opaqueToken`, receipt and payment tokens) must be compared with `compareSecret`.
- Never check a role by its name.

### Input and queries

- Build database documents field by field from the parsed input. Never `$set: req.body`, never spread request objects into a query or update (mass assignment).
- Only parsed values go into queries. Never let input choose an operator, a field name or a collection. `rejectUnsafeKeys` blocks `$` and `.` keys; keep it.
- No `$where`, `eval`, `new Function` or `vm`. The guard test enforces this.
- A regular expression built from input must be escaped (see `escapeRegex` in `src/secure/careers/routes.ts`) and length-limited.
- Every list has a hard limit. Use the `pagination` helper and never return an unbounded list.
- When an update depends on what was read, make the update conditional (`version`, status or `live` in the filter) so two staff members cannot overwrite each other.

### Output

- HTML email content goes through `esc()` from `emailLayout.ts`. Never concatenate raw user input into HTML.
- Rich text written by staff must be sanitized on save with an allowlist before it is stored, because the website renders it as HTML.
- CSV exports escape every cell the way `csvCell` in `forms.ts` does (a leading `= + - @` gets a `'`). Exports need the `.export` permission (which is rate limited) and, where configured, the `exportData` step-up.
- Public responses list their fields explicitly and never include internal fields or inactive, draft or archived rows.

### Auth, sessions and codes

- Login, OTP, reset and invite flows give the same answer whether or not the account exists, so emails cannot be enumerated.
- Every code is single-use, expires, is rate limited, and is compared with `compareSecret`. Login TOTP is always mandatory for staff and must never become a setting.
- The admin sends its access token as `Authorization: Bearer`. Never put a token in a URL (except the existing signed receipt and payment links), and never log one.
- Redirect only to configured origins (`ADMIN_ORIGIN`, `WEBSITE_URL`). Never redirect to a URL taken from the request.
- CORS origins come from config only. Never `*`.

### Outbound calls and third parties

- Every URL that comes from a user, a staff member or a third party is fetched with `safeFetch` from `src/secure/media/ssrf.ts` (it blocks private networks). Never fetch such a URL with plain `fetch` or axios.
- Every outbound call has a timeout (`AbortSignal.timeout`) and does not follow redirects blindly.
- Never log a URL that carries a key (Opus WhatsApp keys travel in the URL).
- AI providers: send the minimum personal data, treat the model's answer as untrusted data, validate it with Zod before storing it, and never execute it or fetch a URL from it without `safeFetch`. Never put secrets in prompts.

### Payments

- **One Razorpay webhook only:** `/api/v1/payments/webhooks/razorpay`. A new paid feature registers an `onPayment` handler passed to `createDonations` in `server.js`. The guard test enforces this.
- The webhook verifies the HMAC of the raw body with `compareSecret` before anything else.
- Handlers are idempotent: the same event delivered twice changes nothing the second time.
- The amount always comes from the server's own record or settings, never from the client.

### Personal data

- Collect only what the form needs.
- Sensitive values (PAN, ID numbers) are encrypted with `packSecret` and `unpackSecret` from `crypto.ts`, masked in lists, and shown only with the `viewPan` step-up.
- Never put personal data in logs, error messages, URLs, test fixtures that look real, or commit messages.

## Data rules

- **Never hard delete.** Do not use `deleteOne`, `deleteMany`, `findOneAndDelete`, `remove` or `drop`. To archive, set `deletedAt` and `deletedBy`; to restore, set them back to `null`. Read with the `live` filter from `store.ts`. The guard test enforces this.
- **A GET never writes.** Do not call save, update, upsert or seed on a read path. Seed defaults from a script or when content is saved.

## Files and uploads

- Admin uploads go only through `POST /api/v1/uploads?folder=...` (`src/secure/cmsUploads.ts`). A new folder is added to `folders` in that file, with its permission and file kinds. Never write a second Cloudinary upload route.
- Trust neither file names nor MIME types:
  - Check images with `validateImageBuffer`, and PDFs with `inspectPdf` and `virusScan`.
  - Set multer limits.
  - Authenticate and authorize before multer reads the body.
- Never build a file path from input. Downloads use `res.attachment(...)`.
- The Cloudinary client for TypeScript code is `src/secure/media/deps.ts`.

## Messages and notifications

- **WhatsApp** messages are plain text with no emoji, sent through `whatsapp.ts`.
- **Email** goes through `sendLetter` in `mail.ts` with the shared email layout.
- The **admin bell** uses `pushNotification` in `notifications.ts`.
- A delivery failure must never fail the form or the payment. Log it and carry on.

## Logging and secrets

- Use `log` from `src/secure/log.ts`. Lint and the guard test block `console.*` in `src/secure` and `server.js`.
- Log an event name and record ids. Never log `req.body`, headers, tokens, OTPs, passwords, PAN, Aadhaar, or full emails and phone numbers.
- A new env variable gets a Zod rule in `src/secure/env.ts` (strict in production) and a placeholder in `.env.example`.
- Never commit `.env*`. Never put a real key in code, tests, docs or commit messages. If a key leaks, report it at once so it can be rotated.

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
- `tests/guardrails.test.ts`

Changes to `auth.ts`, `env.ts`, `http.ts`, `rate.ts`, `log.ts`, `cmsUploads.ts`, the gate, donations or payments need a reviewed pull request before merge.

## Automated guards

`tests/guardrails.test.ts` runs with every `npm test` and in CI. It fails when:

- something is hard-deleted
- `eval` or `$where` appears
- `console` is used in secure code
- `server.js` imports new legacy JavaScript, or mounts something after the gate
- the gate's lists grow
- a second webhook URL appears
- a `.env` file is tracked by git

When it fails, fix your code. **Never edit the guard to make it pass.** Change its expected lists only in a reviewed pull request that explains why.

## TypeScript and style

- Strict TypeScript with **erasable syntax only**: no `enum`, `namespace`, constructor parameter properties or decorators, because Node runs the `.ts` files directly. Import local files with the `.ts` extension.
- No `any`, no `@ts-ignore`.
- Match the existing style: double quotes and semicolons. Format only the files you touched (`npm run format -- <files>`). Never reformat other people's files.
- Add a new dependency only when the task truly needs it, in a reviewed pull request. Commit the updated `package-lock.json` with it.

## Tests

- **Every new admin route** has tests for:
  - 401 without login
  - 403 without the permission
  - 400 on bad input
  - the success path
  - the audit row

  An archive route also gets a test proving the row still exists.
- **A new public route** gets tests for its rate limit, for bad input, and, for a GET, for reading changing nothing and returning no inactive or internal data.
- **A security fix** comes with a test that fails without the fix.
- Never delete, skip or weaken an existing test to make a change pass. Fix a flaky test instead of retrying it.

## Git and teamwork

- Commit messages describe the change, for example `feat(careers): add interview stage`, never `c` or `changes`. Keep one topic per commit.
- Run `npm run check` before every push. GitHub CI runs the same check on every push and pull request. Never merge or deploy a red build.
- Agents do not commit, push or force-push unless their developer asked them to, and never rewrite shared history.
- The admin (`ngt_admin`) and the website (`ngt_frontend`) have their own `AGENTS.md`; follow it when you work there.
