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

// Make may send our short names or LinkedIn's own field names (Transform to JSON keeps those).
const pick = (o, ...ks) => { for (const k of ks) { const v = k.split('.').reduce((a, x) => a == null ? a : a[x], o); if (v != null && v !== '') return v; } return ''; };
const toIso = v => typeof v === 'number' ? new Date(v).toISOString() : v;
for (const q of posts) {
  if (!q) continue;
  const p = {
    id: pick(q, 'id', 'Post ID', 'postId'),
    text: pick(q, 'text', 'commentary', 'Post Text', 'postText'),
    publishedAt: toIso(pick(q, 'publishedAt', 'Published at', 'createdAt')),
    lifecycle: pick(q, 'lifecycle', 'lifecycleState', 'Lifecycle State'),
    visibility: pick(q, 'visibility', 'Visibility'),
    mediaId: pick(q, 'mediaId', 'content.media.id', 'Content.Media.ID', 'content.multiImage.images.0.id'),
    imgUrl: pick(q, 'imgUrl'),
  };
  if (!p.id) continue;
  if (p.lifecycle && p.lifecycle !== 'PUBLISHED') continue;
  if (p.visibility && p.visibility !== 'PUBLIC') continue;
  // A hand-entered entry (activity id) published the same day is the same post: the LinkedIn one replaces it.
  if (!byId.has(p.id)) { const day = String(p.publishedAt).slice(0, 10);
    for (const [k, e] of byId) if (k.startsWith('urn:li:activity:') && String(e.date).slice(0, 10) === day) byId.delete(k); }
  const cur = byId.get(p.id);
  const entry = cur || { id: p.id, date: '', text: '', img: '' };
  if (!cur) { entry.date = p.publishedAt || p.date || ''; entry.text = p.text || ''; added++; }
  else if (!cur.title && p.text) entry.text = p.text; // raw entries follow LinkedIn edits
  // No image link from Make: read it from LinkedIn's official embed page of this public post,
  // keeping only the picture whose key matches the post's media id (urn:li:image:KEY).
  if (!entry.img && !p.imgUrl && p.mediaId) {
    const key = String(p.mediaId).split(':').pop();
    try {
      const r = await fetch('https://www.linkedin.com/embed/feed/update/' + p.id, { headers: { 'user-agent': 'Mozilla/5.0 (dorey-actus)' } });
      const html = r.ok ? await r.text() : '';
      const m = html.replace(/&amp;/g, '&').match(new RegExp(String.raw`https://media\.licdn\.com/dms/image/[^"\s<>]*` + key + String.raw`[^"\s<>]*`));
      if (m) p.imgUrl = m[0]; else console.warn('embed sans image', p.id, r.status);
    } catch (e) { console.warn('embed', p.id, e.message); }
  }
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
