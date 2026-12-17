// A photo for each landmark, from Wikimedia Commons, for the build (tools/build.mjs) to write into the guide as the
// station's `images`, so the app shows it without looking anything up.
//
// The first of these that names a file on Commons:
//   1. the OSM `image` tag, when it points at a file on Commons (or on Wikipedia, which shows Commons' files);
//   2. the OSM `wikimedia_commons` tag, when it names a file (`File:…`, not a category);
//   3. the Wikidata item's image (P18), for the station's `wikidata`;
//   4. the page image of its Wikipedia article: the OSM `wikipedia` tag, then the item's article in each of the guide's
//      languages. A file a Wikipedia keeps for itself (a logo used as fair use) is not on Commons and is passed over.
//
// The picture is Commons' 960 px thumbnail, with its author, licence and file page. Every answer is cached in
// .cache/photos.json (not committed): a rebuild asks again only for what it has not asked before. Delete the file to
// ask everything again.
import fs from "node:fs";
import path from "node:path";

const UA = "ets2-heritage-guides build (https://github.com/petervelosy/ets2-heritage-guides)";
// One of the widths Commons keeps thumbnails at; 640 came back as 960 anyway.
const WIDTH = 960;
const BATCH = 50;

// The file a link or a tag value names on Commons, as "File:Name.jpg" with spaces, or undefined.
export function commonsFile(value) {
  if (!value) return undefined;
  let v = value.trim();
  let m;
  if ((m = /^(?:File|Image):(.+)$/i.exec(v))) return `File:${clean(m[1])}`;
  if (!/^https?:\/\//.test(v)) return undefined;
  let u;
  try { u = new URL(v); } catch { return undefined; }
  if (!/(^|\.)(wikimedia|wikipedia)\.org$/.test(u.hostname)) return undefined;
  const p = decodeURIComponent(u.pathname);
  // https://upload.wikimedia.org/wikipedia/commons/a/ab/Name.jpg, …/commons/thumb/a/ab/Name.jpg/640px-Name.jpg
  if ((m = /^\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/]+)/.exec(p))) return `File:${clean(m[1])}`;
  // https://commons.wikimedia.org/wiki/File:Name.jpg, https://en.wikipedia.org/wiki/File:Name.jpg,
  // …/wiki/Special:FilePath/Name.jpg
  if ((m = /^\/wiki\/(?:File|Image):(.+)$/i.exec(p))) return `File:${clean(m[1])}`;
  if ((m = /^\/wiki\/Special:FilePath\/(.+)$/i.exec(p))) return `File:${clean(m[1])}`;
  const title = u.searchParams.get("title");
  if (title && (m = /^(?:File|Image):(.+)$/i.exec(title))) return `File:${clean(m[1])}`;
  return undefined;
}
const clean = s => { const t = s.replace(/_/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

// "lang:Title" -> { lang, title }
export function wikipediaRef(value) {
  const m = /^([a-z][a-z0-9-]*):(.+)$/.exec((value ?? "").trim());
  return m ? { lang: m[1], title: m[2].replace(/_/g, " ").trim() } : undefined;
}

const plain = html => (html ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#0?39;/g, "'")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ")
  .replace(/This file was uploaded with Commonist\s*\.?/i, "").trim();

// Commons' thumbnail url without the tracking it appends (?utm_source=…).
const bare = u => { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (k.startsWith("utm_")) x.searchParams.delete(k); return x.toString(); };

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
    if ((r.status === 429 || r.status === 503) && attempt < 5) {
      const after = Number(r.headers.get("retry-after"));
      await sleep((Number.isFinite(after) && after > 0 ? after : 5 * 2 ** attempt) * 1000);
      continue;
    }
    if (!r.ok) throw new Error(`${r.status} from ${url}`);
    const j = await r.json();
    if (j.error?.code === "maxlag" && attempt < 5) { await sleep(5000 * (attempt + 1)); continue; }
    if (j.error) throw new Error(`${j.error.code}: ${j.error.info} (${url})`);
    return j;
  }
}
const api = (host, params) => get(`https://${host}/w/api.php?` + new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params }));
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// One photo per station: { image, from } or undefined. `stations`: [{ id, tags, wikidata }].
export async function resolvePhotos(stations, { languages, cacheFile }) {
  const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {};
  cache.wikidata ??= {}; cache.pageimage ??= {}; cache.file ??= {};
  const save = () => { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1) + "\n"); };

  // The Wikidata items: their image and their articles.
  const qids = [...new Set(stations.map(s => s.wikidata).filter(q => /^Q\d+$/.test(q ?? "")))].filter(q => !(q in cache.wikidata));
  for (const ids of chunks(qids, BATCH)) {
    const j = await get("https://www.wikidata.org/w/api.php?" + new URLSearchParams({
      action: "wbgetentities", ids: ids.join("|"), props: "claims|sitelinks", format: "json", maxlag: "5" }));
    for (const q of ids) {
      const e = j.entities?.[q];
      if (!e || "missing" in e) { cache.wikidata[q] = null; continue; }
      const p18 = e.claims?.P18?.find(c => c.rank === "preferred") ?? e.claims?.P18?.find(c => c.rank !== "deprecated");
      const v = p18?.mainsnak?.datavalue?.value;
      cache.wikidata[q] = { p18: v ? `File:${clean(v)}` : null,
        sitelinks: Object.fromEntries(Object.entries(e.sitelinks ?? {}).filter(([k]) => /^[a-z-]+wiki$/.test(k) && k !== "commonswiki").map(([k, s]) => [k, s.title])) };
    }
    save();
  }

  // The candidates, in order, for each station.
  const candidates = new Map();
  for (const s of stations) {
    const c = [], t = s.tags ?? {};
    const img = commonsFile(t.image); if (img) c.push({ file: img, from: "osm:image" });
    const wc = /^File:/i.test(t.wikimedia_commons ?? "") ? commonsFile(t.wikimedia_commons) : undefined;
    if (wc) c.push({ file: wc, from: "osm:wikimedia_commons" });
    const wd = s.wikidata ? cache.wikidata[s.wikidata] : null;
    if (wd?.p18) c.push({ file: wd.p18, from: "wikidata" });
    const articles = [];
    const tagged = wikipediaRef(t.wikipedia); if (tagged) articles.push({ ...tagged, from: "osm:wikipedia" });
    for (const lang of languages) { const title = wd?.sitelinks?.[`${lang}wiki`]; if (title) articles.push({ lang, title, from: "wikidata:sitelink" }); }
    for (const a of articles) c.push({ article: a, from: `wikipedia:${a.lang}` });
    candidates.set(s.id, c);
  }

  // The articles' page images, a wiki at a time.
  const byLang = new Map();
  for (const c of candidates.values()) for (const x of c) if (x.article) {
    const key = `${x.article.lang}:${x.article.title}`;
    if (key in cache.pageimage) continue;
    if (!byLang.has(x.article.lang)) byLang.set(x.article.lang, new Set());
    byLang.get(x.article.lang).add(x.article.title);
  }
  for (const [lang, titles] of byLang) {
    for (const part of chunks([...titles], BATCH)) {
      const j = await api(`${lang}.wikipedia.org`, { action: "query", prop: "pageimages", piprop: "name", titles: part.join("|"), redirects: "1" });
      // Asked-for title -> the page's title, through normalisation and redirects.
      const to = new Map(part.map(t => [t, t]));
      for (const n of j.query?.normalized ?? []) for (const [k, v] of to) if (v === n.from) to.set(k, n.to);
      for (const r of j.query?.redirects ?? []) for (const [k, v] of to) if (v === r.from) to.set(k, r.to);
      const pages = new Map((j.query?.pages ?? []).map(p => [p.title, p]));
      for (const t of part) { const p = pages.get(to.get(t)); cache.pageimage[`${lang}:${t}`] = p?.pageimage ? `File:${clean(p.pageimage)}` : null; }
    }
    save();
  }
  for (const c of candidates.values()) for (const x of c) if (x.article) x.file = cache.pageimage[`${x.article.lang}:${x.article.title}`] ?? undefined;

  // The files on Commons: thumbnail, size, author, licence. A file only a Wikipedia has comes back missing.
  const files = [...new Set([...candidates.values()].flat().map(x => x.file).filter(Boolean))].filter(f => !(f in cache.file));
  for (const part of chunks(files, BATCH)) {
    const j = await api("commons.wikimedia.org", { action: "query", prop: "imageinfo", titles: part.join("|"),
      iiprop: "url|size|extmetadata|mime", iiurlwidth: String(WIDTH), iiextmetadatafilter: "Artist|Credit|LicenseShortName|UsageTerms" });
    const to = new Map(part.map(t => [t, t]));
    for (const n of j.query?.normalized ?? []) for (const [k, v] of to) if (v === n.from) to.set(k, n.to);
    const pages = new Map((j.query?.pages ?? []).map(p => [p.title, p]));
    for (const f of part) {
      const p = pages.get(to.get(f)), ii = p?.imageinfo?.[0];
      if (!p || p.missing || !ii || !/^image\//.test(ii.mime ?? "")) { cache.file[f] = null; continue; }
      const m = ii.extmetadata ?? {};
      cache.file[f] = { url: bare(ii.thumburl ?? ii.url), width: ii.thumbwidth ?? ii.width, height: ii.thumbheight ?? ii.height,
        page: ii.descriptionurl, artist: plain(m.Artist?.value) || plain(m.Credit?.value) || null, license: plain(m.LicenseShortName?.value) || null };
    }
    save();
  }
  save();

  const out = new Map();
  for (const s of stations) {
    const hit = candidates.get(s.id).find(x => x.file && cache.file[x.file]);
    if (!hit) continue;
    const f = cache.file[hit.file];
    out.set(s.id, { from: hit.from, file: hit.file, image: {
      url: f.url,
      ...(f.artist ? { credit: `${f.artist} / Wikimedia Commons` } : { credit: "Wikimedia Commons" }),
      ...(f.license ? { license: f.license } : {}),
      source: f.page,
      ...(f.width && f.height ? { width: f.width, height: f.height } : {}),
    } });
  }
  return out;
}
