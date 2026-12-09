// Merges the raw LinkedIn posts sent by Make (make/raw.json) into actus.json,
// downloads each new post image into img/ (LinkedIn image links expire), keeps history.
// Hand-written fields (tag, title, text already curated) on existing entries are never overwritten.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const BASE = 'https://raw.githubusercontent.com/romaindeeroy/dorey-actus/main/';
const raw = JSON.parse(readFileSync('make/raw.json', 'utf8'));
const posts = Array.isArray(raw) ? raw : (raw.posts || raw.array || []);
const feed = existsSync('actus.json') ? JSON.parse(readFileSync('actus.json', 'utf8')) : [];
const byId = new Map(feed.map(p => [p.id, p]));
mkdirSync('img', { recursive: true });

const safe = id => String(id).replace(/[^0-9A-Za-z]+/g, '-').replace(/^-|-$/g, '');
let added = 0, imgs = 0;

for (const p of posts) {
  if (!p || !p.id) continue;
  if (p.lifecycle && p.lifecycle !== 'PUBLISHED') continue;
  if (p.visibility && p.visibility !== 'PUBLIC') continue;
  const cur = byId.get(p.id);
  const entry = cur || { id: p.id, date: '', text: '', img: '' };
  if (!cur) { entry.date = p.publishedAt || p.date || ''; entry.text = p.text || ''; added++; }
  else if (!cur.title && p.text) entry.text = p.text; // raw entries follow LinkedIn edits
  if (!entry.img && p.imgUrl) {
    try {
      const r = await fetch(p.imgUrl);
      if (r.ok) {
        const type = r.headers.get('content-type') || '';
        const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
        const file = `img/${safe(p.id)}.${ext}`;
        writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        entry.img = BASE + file; imgs++;
      } else console.warn('image', p.id, r.status);
    } catch (e) { console.warn('image', p.id, e.message); }
  }
  byId.set(p.id, entry);
}

// Images dropped by hand in nouvelle-image/ go to the newest posts that still have none (oldest file first).
import { readdirSync, renameSync, statSync } from 'node:fs';
if (existsSync('nouvelle-image')) {
  const files = readdirSync('nouvelle-image').filter(f => /\.(jpe?g|png|webp)$/i.test(f))
    .sort((a, b) => statSync('nouvelle-image/' + a).mtimeMs - statSync('nouvelle-image/' + b).mtimeMs);
  const waiting = [...byId.values()].filter(p => !p.img).sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  for (const f of files) {
    const p = waiting.shift(); if (!p) break;
    const file = `img/${safe(p.id)}${f.slice(f.lastIndexOf('.')).toLowerCase()}`;
    renameSync('nouvelle-image/' + f, file); p.img = BASE + file; imgs++;
  }
}

const out = [...byId.values()].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
writeFileSync('actus.json', JSON.stringify(out, null, 1) + '\n');
console.log(`posts reçus ${posts.length}, nouveaux ${added}, images ${imgs}, total ${out.length}`);
