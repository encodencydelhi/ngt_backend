# Photo seeds for a new server

One command, `seed:photos`, copies the photos the site was built with to the server's own Cloudinary
account and points the CMS records at the copies. It covers Ann Sewa on every page, Ayush Mitra,
Bachchon Ki Rangshala and Grand Master of Yoga. The pages also work without it: until it has run they
show the same photos from the original account or from the website's `public/` folder.

`seed:ann-sewa` and `seed:ayush-bkr` run only their own half and are not needed as well.
The shared rules are in `cmsImageMigration.js`.

## Order on a new server

1. Deploy the backend and the website, and take a database backup.
2. `npm run seed:photos -- --apply`. It checks both parts before it writes anything. To only see what
   would change, run `npm run seed:photos` first.
3. If it stops, fix what the message says and run the same command again; finished parts are not repeated.
4. Open Home, Donate, Missions, Ann Sewa, Ayush Mitra and Rangshala and check the photos.

## What is never changed

- **A photo chosen in the admin panel.** Only an empty field or a seeded photo is replaced.
- Text typed in the admin panel, card order and publication status.
- A card that was renamed, removed or duplicated in the admin panel.
- Archived records, and blog categories or articles this server does not have.

Everything left alone is printed as `Left as it is: ...`, and the rest of the run continues.
Fields that were never edited follow the current defaults, exactly as a save in the admin does.
A second run changes nothing.

## Ann Sewa server seed

Run from `ngt_backend` using Node 24.12+ and the latest repository code.
This replaces the old localhost-API URL rewrite script. It uses MongoDB directly;
there is no hard-coded live API, admin token or dependency on the developer's PC/D: drive.

### Destination configuration

The server's existing environment (or `.env` in the backend directory) supplies:

```env
MONGO_URL=<server database URI including its explicit database name>
CLOUDINARY_NAME=<server cloud name>
CLOUDINARY_API_KEY=<server cloud key>
CLOUDINARY_API_SECRET=<server cloud secret>
```

No new environment variables are required. Shell/deployment variables override `.env`.
Source originals come from the committed `annSewaCloudinaryMap.json` and must still
be publicly available in the source Cloudinary account. Source credentials are not needed.
Do not change that manifest's source account to the destination account.
MongoDB must support transactions (Atlas or a replica set).

### Commands

```bash
npm run seed:ann-sewa -- --plan
npm run seed:ann-sewa
npm run seed:ann-sewa -- --apply
```

`--plan` is offline: lists the scope without connecting to MongoDB/Cloudinary.
The default command reads destination records and Cloudinary metadata, reports
the changes, and performs no writes/uploads. Check the printed destination DB
and cloud name before running `--apply`. No command applies changes by default.

### What it transfers

The committed image selections for Home, Ann Sewa, Missions, Donate, Donate Ann
Sewa, Career, CSR, Volunteer, Student Campus and Blog CMS pages; also the existing
Humanitarian Services blog category and the two existing Ann Sewa starter articles.
Current catalog: 10 CMS pages, 1 blog category, 2 articles, 33 distinct image URLs.

This is an Ann Sewa image/content seed, **not a full local database export**.
Local admin edits not committed in these defaults, Media Feed posts/settings,
users, payments, donations and enquiries are not transferred. Existing pages keep
their edited text, visibility and ordering; only seeded photos change.
Missing CMS pages are created from their committed defaults as Published/Public.
Missing blog records are reported and skipped. The blog needs no seed: categories and
articles are created in the admin. This command does not create sample articles.

Cards are matched by identity, not array position. Renamed, missing or duplicate
cards are reported and left as they are. Archived records are kept unchanged.
Images retain their original source and delivery transformation. Each original is
copied once to a deterministic `namo-gange/ann-sewa/seed/<name>-<hash>` ID in the destination.
Existing assets are reused only if their source marker matches; none are overwritten.

All image copies finish before one transaction updates MongoDB. The transaction
also records prior documents in `ngt_content_migration_backups` and entries in
`ngt_audit_events`. A failed transaction leaves existing DB records unchanged.
An upload failure may leave reusable destination copies; rerunning resumes safely.
No source image or disk file is deleted. Do not run two seed processes concurrently.

Backups are grouped by the printed run ID. For recovery, inspect those records
and restore only the intended prior fields, retaining any later admin edits.
For a newly inserted page, the backup has `before: null`; unpublish it if needed.
Do not blindly restore whole collections or delete records.

After apply, the script reads the DB again and verifies no planned changes remain.
Check `/api/v1/site-pages/annSewa`, `/api/v1/site-pages/home`, affected blog records,
and the corresponding public pages. Their selected image URLs must use the server
cloud name. Local fallback URLs in frontend source remain from the original cloud;
this seed updates the CMS-backed data and cannot change an API-outage fallback.

### Local verification

```bash
node --test tests/annSewaSeed.test.mjs
```

Tests use synthetic records, a disposable MongoDB replica set and a mocked
Cloudinary provider. They do not upload assets or write to the configured DB.

Verification for this change: `npm run check` passed (355 tests, including 7
migration tests); all 32 versioned source originals returned image responses to
read-only HEAD requests. `npm audit` reported 5 existing high-severity findings in
the Cheerio/domutils dependency chain. No dependency versions were changed here;
that audit remains a separate release blocker. No live migration was executed.
