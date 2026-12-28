# AcharyaJiOnline image migration

`migrate-acharyaji-online-images-to-cloudinary.js` copies the 82 images used by
the `acharyajiOnline` CMS page to the Cloudinary account configured in the
environment where it runs, then updates that page's Mongo document to the new
URLs. It includes the two hero images from `ngt_frontend/public`; the other
images are copied from the local Cloudinary URLs recorded in
`ayushBkrCloudinaryMap.json`.

Run against the live backend environment:

```text
npm run seed:acharyaji-online -- --plan
npm run seed:acharyaji-online
npm run seed:acharyaji-online -- --apply
```

The first command is offline. The second is a read-only Cloudinary/database
dry run. Only `--apply` uploads files and writes `ngt_site_pages`; it creates a
backup in `ngt_content_migration_backups` and verifies the page after writing.
Use the live `MONGO_URL`, `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY` and
`CLOUDINARY_API_SECRET` values when running `--apply`.
