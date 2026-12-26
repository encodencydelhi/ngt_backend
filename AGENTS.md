# ngt_backend: rules for every agent and developer

Read this whole file before you change anything in this repo, whether you are an AI agent (Codex, Claude Code, Cursor, Copilot) or a developer. These rules keep the backend secure and stop old mistakes from coming back.

- If a task needs something these rules forbid, do not do it and do not work around the rule. Say which rule blocks it.
- If you are unsure whether something is safe, treat it as unsafe.

## Required engineering practices

These rules apply to every developer, reviewer and agent. Keep this section synchronized across all three NGT repositories.

### Code quality and compatibility

- Trace the affected flow from its entry point through the API, storage and callers. Reuse existing components, helpers, schemas and service boundaries when they support the required behavior.
- Keep changes scoped and readable. Use descriptive names, focused functions and explicit types at boundaries. Prefer narrowing unknown data with validation over assertions or compiler and lint suppressions. Preserve unrelated edits and avoid unrelated formatting.
- Preserve supported contracts and existing records. Check callers before changing field names, defaults, response shapes, status values, URLs or shared assets. Coordinate contract changes across the affected repositories and record rollout order when versions can run together.
- Justify new dependencies in the PR and update the lockfile with the dependency change. Review the package's maintenance and audit results under the repository's existing dependency policy.

### Validation and security

- Define the supported types, required and optional fields, normalization, ranges, allowed values and size limits for every changed input boundary. Specify how omitted, empty and null values differ. Verify representative valid, invalid and boundary values.
- Keep client validation aligned with the backend contract. The backend owns authoritative validation, identity, permissions, prices and state transitions. Apply business rules and record scope on the server even when the UI already checks them.
- Keep existing authentication, authorization, abuse controls, audit trails and publication rules in the normal request path. Review changes to access, personal data, uploads, external calls or payment flows with the affected owner.
- Treat forms, route parameters, imported files, CMS content, provider data and API responses as untrusted input. Use the existing validators and rendering boundaries. Return safe, actionable errors and expose only the fields each caller needs.
- Use synthetic test data and redact evidence. Keep credentials, OTPs, personal identifiers and private payloads out of new URLs, logs and shared evidence. Handle existing signed links and sessions under the repository-specific rules. Use configured origins and approved clients.

### Verification and PR evidence

- Test through the normal entry point. Cover the success path and realistic failures for the changed behavior. Add or update regression coverage for bugs and changes to access, validation, payment, publication or cross-repository contracts.
- Confirm **who can act, what can fail and what happens on retry** for each affected write. Include permission-denied, duplicate, stale or interrupted operations when applicable. Keep local verification on synthetic fixtures or authorized test environments.
- Run the repository checks under [Before you call a task done](#before-you-call-a-task-done). Record the commands and outcomes once in the PR. Cite baseline failures separately and resolve regressions introduced by the change. Include a reason for checks that do not apply.
- Link related PRs and note contract changes, rollout order, data migration or recovery steps, and the owner of any release verification. Attach redacted API or browser evidence where behavior changed.
- Reviewers verify the applicable checklist and evidence before approval. Use existing CI checks for repeatable gates and put recurring defects under automated regression coverage where practical. An advisory CI step still requires review of its outcome.

## Global admin search

- Every new admin page, module, form, submission type, event, mission or other staff-readable record must be integrated with global header search as part of the same feature. Update the searchable navigation, aliases, record source, and the link that opens the correct page or record. Reuse `ngt_admin/components/layout/navigationSearch.ts`, `ngt_admin/components/layout/TopbarSearch.tsx`, and `ngt_backend/src/secure/adminSearch.ts` as the existing integration points.
- For a new form or record collection, add its explicit searchable fields (reference/ID, name, email, mobile, organisation, relevant business fields), source/category and required read permission to the backend search. Use the existing authenticated `POST /api/v1/admin/search` and include the record in the bounded source pagination. A developer adding a form must also add its admin search integration in the same change across the applicable repos.
- Enforce the same record-level and module permissions as the existing admin detail/list endpoint. Exclude archived or otherwise inaccessible data, encrypted PAN/ID values, payment or receipt access tokens, secrets, passwords, OTPs, and internal-only fields. Return only an allowlisted, minimal preview. Keep names, emails, phones, and record search terms out of URLs, logs, audit payloads, and browser storage. Use opaque record IDs or non-sensitive references for detail links.
- Verify that the new page and record can be located by relevant keywords and common identifiers, that the result opens the correct record on desktop and mobile, that pagination works, and that a staff member without read permission cannot find it. Add or update the corresponding search regression tests. For a feature with no searchable page or record, record why global search does not apply in the PR.

## Before you call a task done

- [ ] Assess SEO impact on every change. For any change affecting public pages, CMS content, SEO settings, APIs serving the website, routing, assets or deployment, follow the [mandatory SEO checklist](#mandatory-seo-checklist) below. Record the reason in the PR if the change has no SEO impact.
- [ ] `npm run check` passes: typecheck, lint and every test, including `tests/guardrails.test.ts`.
- [ ] `npm audit` reports 0 vulnerabilities.
- [ ] Every new or changed route has the tests listed under "Tests".
- [ ] Every item in the "Security checklist" holds for your change.
- [ ] No `console.*`, no secrets, and no personal data in code, logs, tests, docs or commit messages.
- [ ] Nothing is hard-deleted, and no GET request writes to the database.
- [ ] The commit message says what changed and why.

## Code quality and security gates

- Keep changes minimal, typed, and consistent with `src/secure` patterns. Do not add `any`, unjustified casts, `@ts-ignore`, disabled lint rules, dead code, duplicated validation, or swallowed exceptions to silence diagnostics.
- Parse every external input at the route boundary with strict Zod schemas. Revalidate invariants at service boundaries where callers can bypass routes. Allowlist output fields; escape HTML and sanitize rich text before storage/rendering.
- Apply least privilege, record ownership checks inside database filters, rate limits, idempotency, audit entries, and CSRF/origin protections where applicable. UI restrictions are never a security boundary.
- Treat database values, provider replies, uploaded content, webhook bodies, and AI output as untrusted. Use safe outbound-fetch helpers, timeouts, bounded payloads, and explicit provider response validation.
- Fail closed for authorization, consent, approval, payment verification, unsafe input, and secret-dependent operations. Keep notification failures non-fatal to form/payment flows where the contract requires it, while recording a redacted operational event.
- Never return or log secrets, credentials, OTPs, PAN/Aadhaar, full contact details, signed URLs, or raw provider errors. Use safe error messages and redacted structured logs.
- Review concurrency, retry, replay, archive/restore, and stale-cache behavior for every stateful change. Do not weaken guardrails or tests to make a change pass; fix the regression or document a narrowly scoped exception for review.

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

## Business validation and API contracts

- Define every write contract explicitly. Validate cross-field rules, ownership, state prerequisites, allowed status transitions and expected types before writing. Set defaults intentionally and handle old records missing newer fields.
- Cap resource use at the boundary, including request bodies, batch sizes, uploads, list limits and third-party calls. Allowlist sort and filter options and verify indexes for changed queries. Use a stable ordering for pagination.
- Preserve existing response shapes and status semantics for supported callers. Review changes with frontend and admin owners. Check error mapping, legacy clients and operational impact before changing a contract.
- Use an explicit clock and time zone where dates affect business rules. Check period boundaries, expiry, inclusive or exclusive limits and amount units. For budgets and retention, verify the complete period and the eligible record states.

## Reliability of writes, payments and delivery

- Guard concurrent writes with conditional status or version checks, atomic operations and appropriate unique indexes. Decide which actions require idempotency and test repeated requests and stale updates.
- Keep related updates consistent when an operation can fail midway. Use the project's durability patterns for multi-step state changes, audit records and delivery jobs. Document recovery for partial writes and verify retries leave one consistent result.
- Validate provider events against the server-owned order or application and its expected amount, currency and state. Cover duplicate and out-of-order deliveries, a failure during processing, and late success against an expired record. Complete webhook processing only when the required state change or durable retry has been recorded.
- Record receipt and other required retryable delivery work durably with the underlying state change where applicable. Apply purpose-aware delivery preferences to optional and essential mail and verify failed delivery, retry, restart and duplicate handling.
- Review archival, backfill and migration predicates with synthetic edge cases and a scoped dry run where supported. Check that pending reconciliation and newly successful payments remain eligible for processing. Document compatible rollout and recovery steps.
- Collect safe operational signals for background work and integrations. Use event names, request or opaque record IDs and bounded error categories. Include basic visibility into retries and terminal failures when adding a worker.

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
- Keep notification delivery separate from the confirmed form or payment state. Preserve durable retry work for required delivery and record failures with safe operational logs.

## Email and WhatsApp template contract

- Every operational email or WhatsApp message added or changed for a page, form, event, campaign, or workflow must have a corresponding entry in the admin catalog at `/message-templates`, integrated across backend, admin, and (when relevant) frontend in the same feature. Live copy must not be stranded in feature code. Add the trigger, audience, validated variables, preview, and explicit delivery behavior.
- For any new page/mission/event, add its copy in `src/secure/*MessageCopy.json` (and register it in `MESSAGE_COPY_SOURCES` / `REGISTRATION_SERVICES` in `src/secure/messageTemplates.ts` when a custom `servicePath`, `serviceLabel`, or `prefix` is needed) so it is automatically listed on `/message-templates`. Every Email and WhatsApp entry must carry `servicePath` and `serviceLabel`, and its `name` and `trigger` must include the page/service name (even when a custom `label` is set in JSON) so it is always identifiable and searchable in both channels.
- All HTML email goes through `sendLetter` and the shared branded renderer (`emailLayout.ts`, `messageTemplates/render.ts`) and uses the standard `/message-templates` email editor/preview UI. New email templates must follow the responsive visual structure of existing event emails and provide a text alternative. Do not bypass the shared renderer with hand-built HTML in a route.
- New WhatsApp templates and material copy/provider changes start with app approval status `Pending`. Only a Superadmin may approve; enforce role/permission in the backend, record reviewer and timestamp, and audit the transition. Provider-side `APPROVED` (Meta/Media360) is a separate requirement and never substitutes for app Superadmin approval.
- Enforce approval in the central server-side delivery boundary used by every automatic, manual, scheduled, and test-send path. Pending/rejected templates fail closed and must never fall back to hard-coded copy or another provider. For an edited approved template, either preserve an immutable approved revision as the live version while the new revision is pending, or block sends until approval; never send unreviewed edits. A UI status check alone is insufficient.
- Every enabled sender must resolve to an editable catalog entry; prevent orphan live sends and stale/mismatched trigger, audience, or variable mappings. Do not allow an admin to create an unreviewed WhatsApp template that can be sent immediately.
- Add regression tests for Superadmin-only approval (401/403/success/audit as applicable), status transitions, pending/rejected send denial across provider and fallback paths, approved send success, catalog coverage, and email HTML/text rendering. Before sign-off, inspect all send paths touched and confirm the catalog preview matches actual delivery output. Keep existing non-fatal notification behavior on delivery failures.

## Logging and secrets

- Use `log` from `src/secure/log.ts`. Lint and the guard test block `console.*` in `src/secure` and `server.js`.
- Log an event name and record ids. Never log `req.body`, headers, tokens, OTPs, passwords, PAN, Aadhaar, or full emails and phone numbers.
- A new env variable gets a Zod rule in `src/secure/env.ts` (strict in production) and a placeholder in `.env.example`.
- Admin → Settings → Keys & integrations (`src/secure/runtimeSettings.ts`) can override listed provider keys, AI models, SMTP and team recipients without a deployment. Read those values through `config` (its getters are live) or `runtimeEnv()`, at the moment you use them; never copy one into a variable at startup or cache a client without the value in its cache key.
  - To make a variable admin-editable, add it to `RUNTIME_SETTINGS`; it is validated by its `env.ts` rule plus the entry's own rule. Secrets are stored only with `packSecret` and no route returns them.
  - The website's and the admin panel's own `.env` values are the `APP_SETTINGS` entries (`website.*`, `admin.*`). They are stored encrypted and hidden like keys, and each app reads them from the public `GET /settings/apps/:app`, so list only values a visitor may see. An address can only be one this backend's `.env` already allows, and a script only one on the provider's own host.
  - Never make these admin-editable: the database URL, `ACCESS_TOKEN_KEY`, `DATA_ENCRYPTION_KEY`, origins, CORS, proxies, cookies, Razorpay keys, webhook secrets, OTP caps, or any provider URL that receives a key. These need a reviewed pull request and stay in the environment.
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
- **A security fix** comes with a test that fails without the fix. For changes to payment, retry, upload, retention or session flows, cover the related success and failure paths from the engineering checklist.
- Never delete, skip or weaken an existing test to make a change pass. Fix a flaky test instead of retrying it.

## Git and teamwork

- Commit messages describe the change, for example `feat(careers): add interview stage`, never `c` or `changes`. Keep one topic per commit.
- Run `npm run check` before every push. GitHub CI runs the same check on every push and pull request. Never merge or deploy a red build.
- Agents do not commit, push or force-push unless their developer asked them to, and never rewrite shared history.
- The admin (`ngt_admin`) and the website (`ngt_frontend`) have their own `AGENTS.md`; follow it when you work there.

## Mandatory SEO checklist

Every developer and agent must apply these checks across ngt_admin, ngt_backend and ngt_frontend. Reviewers must withhold approval until the applicable pre-release checks pass. For shared changes, cover every affected template and slug. Link evidence from related repositories in the PR.

Copy [NGT-SEO-ROUTES.csv](./NGT-SEO-ROUTES.csv) for each release. The initial 50 templates come from frontend revision `161b5a1`. Update the inventory as routes change. Keep the blank template and these rules synchronized across the three repositories. Record results in the PR or its attachments. Never include credentials, private URLs or personal data.

Complete sections 1–7 and the PR evidence item in section 8 before approval. Track deployment and follow-up items separately until verified. These instructions do not authorize deployment, production edits or external submissions.

**Release rule** — Complete every applicable pre-release check. A screenshot of a saved admin form alone cannot close a task. Attach evidence from the API and the actual page. An unchecked item, missing evidence or failed test blocks sign-off for the affected release. Mark N/A only with a reason and reviewer approval. Assign an owner and due date for production checks before deployment.

### NGT frontend SEO follow-up from the 2026-12-21 local audit

The 56 route templates included 40 fixed public pages, 6 public dynamic templates, 9 noindex routes and 1 permanent redirect. All 46 public templates used metadata helpers. All 40 fixed public pages returned a title, description, self-canonical path, Open Graph and Twitter tags. The three tests in `tests/seo.test.mjs` passed with mocked data.

The configured local API on port 8000 refused connections. The HTML and sitemap counts below describe local fallback behavior. Production coverage and saved admin values remain unverified.

#### Responsibilities across the three repositories

- [ ] **ngt_admin** — Verify that saving, clearing and reopening SEO fields preserves the intended values, including explicit false values for index and follow. Compare the saved values with the public API.
- [ ] **ngt_backend** — Verify the public SEO response, published slug list and sitemap entries against the CMS. Check that missing records, unpublished content and API failures are handled distinctly without exposing private content.
- [ ] **ngt_frontend** — Complete the page checks below and compare the initial HTML and sitemap with the verified API responses. All application paths and test commands below are relative to this repository.

#### Confirmed frontend work

- [ ] Add one descriptive, visible H1 to `/activities/events`. The other 39 fixed public pages each returned one H1.
- [ ] Correct the five links returning 404 from `app/activities/events/page.tsx`. The broken paths were `/events/anna-sewa`, `/events/ayush-mitra`, `/events/indo-himalayan-expo`, `/events/ngt-farms` and `/events/rangshala`. Map each item to its actual event or mission page and verify the destination returns 200 with matching content.
- [ ] Add `/activities/missions/bachchon-ki-rangshala` and `/initiatives/icoa` to `NGT-SEO-ROUTES.csv`. Record the latter as a 308 redirect to `/activities/missions/icoa` and exclude the redirect source from the sitemap.

#### Recheck with the configured API available

- [ ] Verify saved SEO fields against the public API and initial HTML using section 2. Expand all six dynamic templates into published URLs. Include the 17 donation URLs, five objective URLs and one dynamic event URL sampled locally.
- [ ] Test a valid and a missing slug under `/communication/blog/`, `/gallery/photos/`, `/initiatives/` and `/objectives/`. Missing slugs returned initial HTTP 200 locally. Resolve confirmed missing records server-side with a 404 before streaming. Handle API outages separately. Verify valid pages render meaningful initial content and one H1, especially the five objective pages that lacked an initial H1 locally.
- [ ] Reconcile `app/sitemap.ts` with published, indexable, canonical URLs. The local sitemap contained 16 of 40 fixed public pages plus five objectives. Check the 24 CMS-managed paths skipped when page data was unavailable. Preserve exclusions for drafts, private pages, noindex pages, redirects and alternate URLs.
- [ ] Audit JSON-LD in rendered HTML. Only 5 of 40 fixed public pages emitted it locally. Check CMS markup first, then add missing sitewide Organization and WebSite data in `app/layout.tsx` and appropriate page-specific schema where supported by visible content. Avoid duplicate entities and validate the output.
- [ ] Rerun `node --test tests/seo.test.mjs` and repeat the HTML and sitemap checks. Record results separately for API-backed pages and fallback behavior. Follow section 8 for production verification.

### 1. Establish scope

- [ ] Record developer, reviewer, branch, commit IDs, build, environment, public origin, test date and agreed cache refresh time.
- [ ] Compare the CSV against current routes, CMS records, published slugs, redirects, sitemap and a crawl from the homepage. Add missing URLs, including legacy links. Expand every [slug] into real URLs. Keep template rows as summaries.
- [ ] For each URL agree on audience, expected status, index/follow policy, canonical target and sitemap inclusion. Verify actual results separately. CSV suggestions require review.
- [ ] Start with /, /contact, /donate, /support, /join/memberForm, /join/volunteer and /event/arogya-film-festival. Repeat across events, missions, objectives, initiatives, blogs, gallery, careers, campaigns, legal pages and remaining routes.

### 2. Admin → API → public page

- [ ] On a test environment save distinctive values for each editable SEO field. Reload the editor, inspect the saved record, call GET /seo/page/{encodedPath}, then compare the unauthenticated HTML. Test create, edit, clear, deactivate, reactivate and soft deletion (archive and restore) on test records. Restore fixtures.
- [ ] Verify nested paths encode once, root resolves correctly and /join/memberForm keeps its correct case. Normalize trailing slashes and tracking parameters consistently. Prevent duplicate records and changes leaking between pages.
- [ ] Document which source wins for each field. Test active SEO override, CMS SEO, built-in defaults, inactive record, missing record, partial values, whitespace, explicit false, malformed input, timeout and API failure. Confirm published content retains useful metadata. Private, draft and restricted content must stay protected during failures.
- [ ] Test custom canonical, OG title/description/image and all four index/follow combinations individually. Compare raw OG tags, editor settings and API fields when values conflict. Check lib/seoMetadata.ts and each caller using useEditorSettings. Confirm every visible editor control changes the intended output.
- [ ] Verify h1tag, breadcrumbName, schemaMarkup, metaKeywords if exposed, and image upload/replacement/removal. Check field names between CMS and SEO records. Reject invalid inputs with clear errors. Confirm authorized changes persist and unauthorized writes fail.
- [ ] Publish, update, change slug, unpublish and republish. Check page, metadata, navigation, cached responses and sitemap within the agreed refresh time. Check a fresh session and a second URL for stale or shared values.

### 3. HTML and content

- [ ] For every indexable URL verify HTTP 200 and meaningful content in crawler HTML. Compare a direct request, a social crawler request, browser DOM after hydration and client navigation between two pages. No stale tags, missing content or duplicate layout/page tags.
- [ ] Require one descriptive title, one useful page-specific meta description and one primary visible H1 as NGT editorial rules. Check brand appears once in the title, headings follow a logical hierarchy, and Hindi, punctuation and special characters render correctly. Remove placeholders and keyword stuffing.
- [ ] Check HTML language, UTF-8, viewport, mobile readability and matching mobile/desktop content. If translations exist, verify reciprocal hreflang with valid language codes, self references and same-language canonicals.
- [ ] Verify navigation, footer, breadcrumbs, contextual links and pagination use working href links. Ensure important pages have an internal route from the homepage. Test deep links, empty lists, last page and invalid page numbers. Give distinct paginated content its own URL and canonical.
- [ ] Verify image alt text describes informative images, decorative images have empty alt, image URLs work, dimensions reserve space and responsive sizes load. Compress oversized files. Avoid lazy-loading the main image visible on first paint.

### 4. URLs, visibility and crawling

- [ ] Check one absolute HTTPS canonical per indexable HTML page. It should resolve directly to the preferred 200 URL. Test www/host, slash, case, query, UTM and duplicate variants. Reject malformed or unintended external canonicals. No homepage canonical inherited by unrelated pages.
- [ ] Redirect permanent moves once with 301/308 to a relevant replacement. Fix loops, chains and internal links to redirects. Missing or removed content without a replacement returns 404/410. Test unknown slugs and deleted events against the actual HTTP response, including streamed pages.
- [ ] Verify meta robots and X-Robots-Tag together. Test noindex and nofollow independently. Exclude noindex URLs from the sitemap. Crawlers must be able to read noindex on public URLs intended for removal. See [Google noindex guidance](https://developers.google.com/search/docs/crawling-indexing/block-indexing).
- [ ] Test /auth/*, /career/apply/*, application-submitted, event application, previews, private profiles and transaction results. Require access control for private data. Exclude utility pages from indexing and sitemap. Keep personal data out of page tags, URLs, previews and analytics.
- [ ] Fetch /robots.txt from production and preview hosts. Verify the intended host, sitemap URL, public assets and crawl rules. Check app/robots.ts against actual deployment settings. Protect staging and previews from public discovery. Verify production has no accidental global block.

### 5. Sitemap

- [ ] Fetch /sitemap.xml and /public/sitemap-entries. Parse XML and reconcile normalized URLs with the approved inventory in both directions. Test staticRoutes, managed event/mission paths and dynamic entries separately in app/sitemap.ts.
- [ ] Require unique absolute canonical URLs, 200 responses and indexable published content only. Exclude drafts, private records, redirects, errors, duplicates, tracking variants and noindex pages. Toggle noindex on a static page, an event and a dynamic slug and verify removal and restoration.
- [ ] Check lastmod against real significant changes or omit it when unknown. Test API timeout, partial data and recovery. Detect unexpected drops in URL count. Split oversized sitemaps per [Google sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap).

### 6. Sharing and structured data

- [ ] Verify og:title, og:description, og:type, og:url, og:site_name, og:image and image alt. Match the preferred URL. Check twitter:card, title, description, image and alt. Test custom values and defaults. Use an appropriate article or website type.
- [ ] Fetch the absolute image URL anonymously. Check 200, image MIME type, crop and readable preview on mobile. Test a real shared link with a public test page or approved production URL. Verify image fallback when the admin image is cleared.
- [ ] Validate JSON-LD against visible content. Check Organization identity on home, BreadcrumbList on hierarchical pages, BlogPosting on articles and Event on eligible event detail pages. Verify author, dates, time zone, venue, event status, URLs and images where applicable. Remove conflicting duplicate entities and invented details.
- [ ] Check CMS and generated schema together. Invalid JSON must fail safely. Serialize JSON-LD safely and prevent arbitrary editor scripts. Attach [Schema Validator](https://validator.schema.org/) and [Rich Results Test](https://search.google.com/test/rich-results) results for applicable templates. Resolve errors and document warnings.

### 7. Performance and regression tests

- [ ] Test production builds on mobile and desktop, including slow network and cold cache. Save Lighthouse reports for home, an image-heavy event, a blog, a mission and a form. Check server response, font loading, image loading, layout shifts, blocking scripts and repeated SEO API requests.
- [ ] Track [Core Web Vitals](https://web.dev/articles/vitals) at the 75th percentile separately for mobile and desktop. Targets are LCP ≤ 2.5 s, INP ≤ 200 ms and CLS ≤ 0.1. Record insufficient field data as pending. Lab tests alone cannot establish a field pass.
- [ ] Check consent accepted, declined and unset. Verify NGT tracking loads only after acceptance and each navigation sends a single intended page view. Confirm donation, contact, volunteer and registration flows still work using test data.
- [ ] Add automated checks for metadata precedence, canonical validation, robots false values, missing slugs and sitemap exclusions. Run build, lint, type checks and relevant tests. Attach commands and results, identify baseline failures and resolve new regressions.

### 8. Release evidence and monitoring

- [ ] Attach completed CSV, crawl export, redirect report, redacted API samples, HTML tags, validation reports and test logs to the PR. Record expected vs actual, issue link, fix commit and retest result for each failure.
- [ ] After deployment recheck production host, redirects, HTML, robots, sitemap, sharing images and key conversions. Escalate accidental sitewide noindex, wrong host canonicals, private data exposure or widespread errors immediately and follow the release rollback plan.
- [ ] In the verified Search Console property submit or confirm the sitemap. Inspect representative URLs by template, including changed URLs. Record live fetch, crawl permission, indexing status and Google-selected canonical when available. Investigate unexpected exclusions, soft 404s, duplicates and server errors.
- [ ] Compare coverage, clicks, impressions and field performance with the pre-release baseline after 7 and 28 days. Record unresolved issues, owners and follow-up dates. Keep pending observations separate from verified passes.

**Sign-off** — Developer ______  Reviewer ______  Commit ______  Evidence ______  Date ______  Production follow-up owner ______
