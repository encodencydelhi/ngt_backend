import "dotenv/config";
import { LinkedInProvider } from "../src/providers/linkedin.js";

const p = new LinkedInProvider();
console.log("activeSource:", p.activeSource());
console.log("keys: serper=", !!p.serperApiKey, "gcseKey=", !!p.gcseApiKey, "gcseCx=", !!p.gcseCx);

const brands = ["Namo Gange Trust", "Moksha Sewa", "Moksha Voyage"];

for (const brand of brands) {
  console.log(`\n=== SERPER: ${brand} ===`);
  const items = await p.search({ query: brand, brands: [brand.toLowerCase()] }, { maxResults: 20 });
  const thumbs = items.filter((i) => i.thumbnail).length;
  console.log(`count=${items.length} thumbnails=${thumbs}`);
  for (const i of items.slice(0, 5)) {
    console.log(JSON.stringify({ title: i.title.slice(0, 90), url: i.url, brands: i.brandMatches, thumb: i.thumbnail ? i.thumbnail.slice(0, 60) : "", pub: i.publisher, date: i.publishedAt }));
  }

  console.log(`\n=== GCSE: ${brand} ===`);
  const raw = [];
  for (const sq of [`${brand} site:linkedin.com/posts`, `${brand} site:linkedin.com/feed/update`]) {
    const r = await p.searchWithGcse(sq, 10);
    raw.push(...r.map((x) => ({ ...x, source: "gcse" })));
  }
  const norm = raw.map((r) => p.normalize(r)).filter(Boolean);
  const dedup = [...new Map(norm.map((n) => [n.key, n])).values()];
  const gThumbs = dedup.filter((i) => i.thumbnail).length;
  console.log(`raw=${raw.length} normalized=${dedup.length} thumbnails=${gThumbs}`);
  for (const i of dedup.slice(0, 5)) {
    console.log(JSON.stringify({ title: i.title.slice(0, 90), url: i.url, brands: i.brandMatches, thumb: i.thumbnail ? i.thumbnail.slice(0, 60) : "", pub: i.publisher }));
  }
}
process.exit(0);
