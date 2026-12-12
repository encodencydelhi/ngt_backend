// Builds src/models/site_pages/retiredDefaults.json: for every site-page field, hashes of the values
// that earlier committed versions of sitePageDefaults.js seeded but the current version no longer uses.
// The site-page sync replaces a stored value matching one of them (never edited) with today's default.
// Run after changing default content:  node scripts/buildRetiredSiteDefaults.mjs   (needs git + tar)
import fs from 'fs'; import os from 'os'; import path from 'path'; import crypto from 'crypto'; import { execSync } from 'child_process'; import { fileURLToPath, pathToFileURL } from 'url';
const BE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HIST = fs.mkdtempSync(path.join(os.tmpdir(), 'site-defaults-'));
const rel = 'src/models/site_pages/sitePageDefaults.js';
const revs = execSync(`git -C "${BE}" log --format=%H -- ${rel}`).toString().trim().split('\n');
const hash = v => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const { SITE_PAGE_DEFAULTS: current } = await import(pathToFileURL(path.join(BE, rel)).href + '?now');
const out = {};
const add = (p, v, cur) => { if (v === undefined || JSON.stringify(v) === JSON.stringify(cur)) return; (out[p] ??= new Set()).add(hash(v)); };
for (const rev of revs) {
  const dir = path.join(HIST, rev); fs.mkdirSync(dir, { recursive: true });
  try { execSync(`git -C "${BE}" archive ${rev} src/models/site_pages | tar -x -C "${dir.replace(/\\/g, '/')}"`, { shell: 'bash' }); } catch (e) { console.error('arch', rev, e.message); continue; }
  const f = path.join(dir, rel); if (!fs.existsSync(f)) continue;
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  let old; try { old = (await import(pathToFileURL(f).href)).SITE_PAGE_DEFAULTS; } catch (e) { console.error('skip', rev, e.message); continue; }
  for (const [key, page] of Object.entries(old || {})) {
    const cur = current[key]?.sections || {};
    for (const [sKey, sec] of Object.entries(page.sections || {})) {
      if (!sec || typeof sec !== 'object') continue;
      for (const [k, v] of Object.entries(sec)) {
        const cv = cur[sKey]?.[k];
        add(`${key}.${sKey}.${k}`, v, cv);
        if (Array.isArray(v)) for (const item of v) if (item && typeof item === 'object')
          for (const [ik, iv] of Object.entries(item)) add(`${key}.${sKey}.${k}[].${ik}`, iv, undefined);
      }
    }
  }
}
// item-level: drop hashes that equal any current item value at that path (still in use somewhere)
for (const [key, page] of Object.entries(current)) for (const [sKey, sec] of Object.entries(page.sections || {}))
  for (const [k, v] of Object.entries(sec || {})) if (Array.isArray(v)) for (const item of v) if (item && typeof item === 'object')
    for (const [ik, iv] of Object.entries(item)) out[`${key}.${sKey}.${k}[].${ik}`]?.delete(hash(iv));
const json = Object.fromEntries(Object.entries(out).filter(([, s]) => s.size).map(([p, s]) => [p, [...s].sort()]).sort());
fs.writeFileSync(path.join(BE, 'src/models/site_pages/retiredDefaults.json'), JSON.stringify(json) + '\n');
fs.rmSync(HIST, { recursive: true, force: true });
console.log('revs', revs.length, 'paths', Object.keys(json).length, 'bytes', fs.statSync(path.join(BE, 'src/models/site_pages/retiredDefaults.json')).size);
