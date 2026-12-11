// Merges the raw LinkedIn posts sent by Make (make/raw.json) into actus.json,
// downloads each new post image into img/ (LinkedIn image links expire), keeps history.
// Posts with several photos: the first is `img`, the others go to `imgs` (used by the Occasions gallery on the site).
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
    // every picture of a multi-photo post (LinkedIn: content.multiImage.images[].id)
    mediaIds: (() => { const a = pick(q, 'content.multiImage.images', 'Content.MultiImage.Images', 'mediaIds'); return Array.isArray(a) ? a.map(x => typeof x === 'string' ? x : (x.id || x.ID || '')).filter(Boolean) : []; })(),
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
  // No image link from Make: read the pictures from LinkedIn's official embed page of this public post,
  // keeping only those whose key matches one of the post's media ids (urn:li:image:KEY), in the post's order.
  const ids = p.mediaIds.length ? p.mediaIds : (p.mediaId ? [p.mediaId] : []);
  const needMain = !entry.img && !p.imgUrl, needMore = ids.length > 1 && !entry.imgs;
  let urls = [];
  if ((needMain || needMore) && ids.length) {
    try {
      const r = await fetch('https://www.linkedin.com/embed/feed/update/' + p.id, { headers: { 'user-agent': 'Mozilla/5.0 (dorey-actus)' } });
      const html = r.ok ? (await r.text()).replace(/&amp;/g, '&') : '';
      urls = ids.map(id => { const key = String(id).split(':').pop();
        const m = html.match(new RegExp(String.raw`https://media\.licdn\.com/dms/image/[^"\s<>]*` + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`[^"\s<>]*`)); return m ? m[0] : ''; });
      if (!urls.some(Boolean)) console.warn('embed sans image', p.id, r.status);
    } catch (e) { console.warn('embed', p.id, e.message); }
  }
  if (needMain && !p.imgUrl) p.imgUrl = urls[0] || '';
  const save = async (url, n) => {
    try {
      const r = await fetch(url);
      if (!r.ok) { console.warn('image', p.id, r.status); return ''; }
      const type = r.headers.get('content-type') || '';
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      const file = `img/${safe(p.id)}${n ? '-' + (n + 1) : ''}.${ext}`;
      writeFileSync(file, Buffer.from(await r.arrayBuffer())); imgs++;
      return BASE + file;
    } catch (e) { console.warn('image', p.id, e.message); return ''; }
  };
  if (!entry.img && p.imgUrl) entry.img = await save(p.imgUrl, 0);
  if (needMore && urls.length > 1) {
    const more = [];
    for (let k = 1; k < urls.length; k++) if (urls[k]) { const u = await save(urls[k], k); if (u) more.push(u); }
    if (more.length) entry.imgs = more;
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
