#!/usr/bin/env node
// Builds a country's guide: <country>/<file>.guide.json and <country>/roads.geojson.
//
//   node tools/build.mjs <country folder> <country.osm.pbf>
//   node tools/build.mjs iceland iceland-latest.osm.pbf
//
// <country>/guide.config.json  the guide's id, titles, region and where its landmark list comes from.
// <country>/landmarks.tsv      the landmarks, each with the OpenStreetMap object it was matched to by hand (empty: no
//                              object to stand on, e.g. a town's entrance sign; listed, not placed).
// <country>/roads.tsv          the game's road network as its map shows it: each road number from one place to another
//                              (a place's name, or `lat,lon` where OpenStreetMap has no place of that name), or a
//                              street with no number by its way: `way/29472765`, the other columns empty.
//                              The geometry is OpenStreetMap's: the ways carrying that number in an ellipse round the two
//                              places, which keeps the stretch between them and drops the rest of the road. Optional.
//
// Every landmark carries its OSM tags in `extensions.osm.tags`, so the app can say what it is. What was written into a
// station by hand on GitHub (its text, links, pictures: any field this script does not make) is kept on a rebuild.
//
// Needs osmium (osmium-tool) on the PATH, and the network for the Heritage index (only to count which landmarks are
// heritage sites on the map already).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [country, pbf] = process.argv.slice(2);
if (!country || !pbf) { console.error("usage: node tools/build.mjs <country folder> <country.osm.pbf>"); process.exit(1); }
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", country);
const config = JSON.parse(fs.readFileSync(path.join(dir, "guide.config.json"), "utf8"));
const outFile = path.join(dir, config.file);

const round = v => Math.round(v * 1e6) / 1e6;
const HERITAGE = "https://data.basilicalheritage.com/v1/heritage";
// Tags that say nothing to a reader and only make the document bigger.
const NOISE = /^(source|note|fixme|FIXME|created_by|check_date|survey|addr:|ref:ro:siruta|is_in|old_ref|description:|import|osak:|nhd)/;

const rows = fs.readFileSync(path.join(dir, "landmarks.tsv"), "utf8").trim().split("\n").slice(1)
  .map(l => { const [n, city, locality, en, local, osm] = l.split("\t"); return { n: +n, city, locality, en, local, osm }; });

// The matched objects with their tags and geometry, straight from the extract.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ets2-"));
const ids = rows.filter(r => r.osm).map(r => r.osm.replace(/^(\w)\w*\//, "$1"));
execFileSync("osmium", ["getid", "-r", "-O", pbf, ...ids, "-o", path.join(tmp, "sel.osm.pbf")]);
execFileSync("osmium", ["export", "-O", path.join(tmp, "sel.osm.pbf"), "-f", "geojsonseq", "-a", "type,id",
  "-x", "print_record_separator=false", "-o", path.join(tmp, "sel.geojsonseq")]);
const objects = new Map();
for (const line of fs.readFileSync(path.join(tmp, "sel.geojsonseq"), "utf8").split("\n").filter(Boolean)) {
  const f = JSON.parse(line); const key = `${f.properties["@type"]}/${f.properties["@id"]}`;
  if (!rows.some(r => r.osm === key)) continue;
  const prev = objects.get(key);
  if (!prev || (prev.geometry.type === "LineString" && f.geometry.type !== "LineString")) objects.set(key, f);   // area wins
}

// The road network: places, then every numbered main road, then the stretches roads.tsv names.
let roads = null;
const roadsTsv = path.join(dir, "roads.tsv");
if (fs.existsSync(roadsTsv)) {
  const strip = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const rowsOf = fs.readFileSync(roadsTsv, "utf8").trim().split("\n").slice(1).map(l => { const [ref, from, to] = l.split("\t"); return { ref, from, to }; });
  // `way/<id>` rows: a street with no number, taken whole (the road to the fuel depot at Keflavík airport).
  const namedWays = rowsOf.filter(s => /^way\/\d+$/.test(s.ref)).map(s => s.ref);
  const sections = rowsOf.filter(s => !/^way\/\d+$/.test(s.ref));
  const wanted = new Set(sections.flatMap(s => [strip(s.from), strip(s.to)]));
  // A town before a village of the same name; a farm or a locality only where nothing bigger is called so (Geysir).
  const rank = { city: 0, town: 1, village: 2, hamlet: 3, isolated_dwelling: 4, farm: 4, locality: 5 }, towns = new Map();
  execFileSync("osmium", ["tags-filter", "-O", pbf, `n/place=${Object.keys(rank).join(",")}`, "-o", path.join(tmp, "places.osm.pbf")]);
  execFileSync("osmium", ["export", "-O", path.join(tmp, "places.osm.pbf"), "-f", "geojsonseq", "--geometry-types=point", "-x", "print_record_separator=false", "-o", path.join(tmp, "places.geojsonseq")]);
  for (const line of fs.readFileSync(path.join(tmp, "places.geojsonseq"), "utf8").split("\n").filter(Boolean)) {
    const f = JSON.parse(line), n = strip(f.properties.name ?? "");
    if (!wanted.has(n)) continue;
    const prev = towns.get(n);
    if (!prev || rank[f.properties.place] < prev.rank) towns.set(n, { rank: rank[f.properties.place], c: f.geometry.coordinates });
  }
  execFileSync("osmium", ["tags-filter", "-O", pbf, "w/highway=motorway,trunk,primary,secondary,tertiary,motorway_link,trunk_link,primary_link", "-o", path.join(tmp, "roads.osm.pbf")]);
  execFileSync("osmium", ["export", "-O", path.join(tmp, "roads.osm.pbf"), "-f", "geojsonseq", "-a", "id", "--geometry-types=linestring", "-x", "print_record_separator=false", "-o", path.join(tmp, "roads.geojsonseq")]);
  const roadLines = fs.readFileSync(path.join(tmp, "roads.geojsonseq"), "utf8").split("\n").filter(Boolean);
  const km = (a, b) => { const r = Math.PI / 180; return 6371 * Math.hypot((b[0] - a[0]) * r * Math.cos((a[1] + b[1]) / 2 * r), (b[1] - a[1]) * r); };
  const refsOf = t => (t.ref ?? "").split(/[;,]/).map(x => x.replace(/\s+/g, "")).filter(Boolean);
  // The road's class as the basemap (OpenMapTiles) has it, so the app can draw it at the width the map draws it:
  // `class`, `ramp` for a slip road, `brunnel` for a bridge or a tunnel.
  const kind = t => {
    const h = (t.highway ?? "").replace(/_link$/, "");
    const cls = ["motorway", "trunk", "primary", "secondary", "tertiary"].includes(h) ? h : "minor";
    return { class: cls, ...(/_link$/.test(t.highway ?? "") ? { ramp: 1 } : {}),
      ...(t.bridge && t.bridge !== "no" ? { brunnel: "bridge" } : t.tunnel && t.tunnel !== "no" ? { brunnel: "tunnel" } : {}) };
  };
  // Douglas-Peucker to about 30 cm, and six decimals: the line is drawn over the map's own roads at street scale, the
  // same width, so it has to follow them exactly. 15 m put it beside them; 2 m turned a roundabout into an octagon
  // off its circle. Every node kept would cost Romania a fifth more. A closed way (a roundabout) is simplified as two halves: with its ends on one
  // point, it had no line to measure from and came out as nothing.
  function simplify(pts, tol = 0.000003) {
    if (pts.length < 3) return pts;
    if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) {
      const h = Math.floor(pts.length / 2);
      return [...simplify(pts.slice(0, h + 1), tol).slice(0, -1), ...simplify(pts.slice(h), tol)];
    }
    const [a, b] = [pts[0], pts[pts.length - 1]]; let best = -1, at = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1e-12;
      const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / l;
      if (d > best) { best = d; at = i; }
    }
    return best <= tol ? [a, b] : [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
  }
  const roadWays = new Map();   // way id -> feature, once however many sections it is in
  const report = [];
  for (const s of sections) {
    // A place by its name, or by `lat,lon` where OpenStreetMap has no place of that name (Geysir, a hotel on a pass).
    const at = v => /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(v) ? v.split(",").map(Number).reverse() : towns.get(strip(v))?.c;
    const A = at(s.from), B = at(s.to);
    if (!A || !B) throw new Error(`roads.tsv: no place called ${!A ? s.from : s.to} in the extract`);
    const reach = km(A, B) * 1.2 + 8;   // an ellipse with the two places as its foci
    let length = 0;
    for (const line of roadLines) {
      if (!line.includes(`"${s.ref}`)) continue;   // cheap test before parsing
      const f = JSON.parse(line);
      if (!refsOf(f.properties).includes(s.ref)) continue;
      const c = f.geometry.coordinates, mid = c[Math.floor(c.length / 2)];
      if (km(mid, A) + km(mid, B) > reach) continue;
      for (let i = 1; i < c.length; i++) length += km(c[i - 1], c[i]);
      roadWays.set(f.properties["@id"], { type: "Feature", properties: { ref: s.ref, way: String(f.properties["@id"]), ...kind(f.properties) },
        geometry: { type: "LineString", coordinates: simplify(c).map(p => p.map(round)) } });
    }
    report.push(`${s.ref} ${s.from}–${s.to}: ${Math.round(length)} km${length < km(A, B) * 0.8 ? "  <-- shorter than the straight line: check the number" : ""}`);
  }
  if (namedWays.length) {
    execFileSync("osmium", ["getid", "-r", "-O", pbf, ...namedWays.map(w => w.replace("way/", "w")), "-o", path.join(tmp, "ways.osm.pbf")]);
    execFileSync("osmium", ["export", "-O", path.join(tmp, "ways.osm.pbf"), "-f", "geojsonseq", "-a", "id", "--geometry-types=linestring", "-x", "print_record_separator=false", "-o", path.join(tmp, "ways.geojsonseq")]);
    const got = new Set();
    for (const line of fs.readFileSync(path.join(tmp, "ways.geojsonseq"), "utf8").split("\n").filter(Boolean)) {
      const f = JSON.parse(line), id = f.properties["@id"];
      if (!namedWays.includes(`way/${id}`)) continue;
      got.add(`way/${id}`);
      roadWays.set(id, { type: "Feature", properties: { ref: f.properties.ref ?? f.properties.name ?? "", way: String(id), ...kind(f.properties) },
        geometry: { type: "LineString", coordinates: simplify(f.geometry.coordinates).map(p => p.map(round)) } });
    }
    const missing = namedWays.filter(w => !got.has(w));
    if (missing.length) throw new Error(`roads.tsv: ${missing.join(", ")} not in the extract`);
    report.push(`${namedWays.length} streets by their way`);
  }
  roads = { type: "FeatureCollection", features: [...roadWays.values()] };
  console.log(report.join("\n"));
}
fs.rmSync(tmp, { recursive: true });

function centre(g) {
  const pts = []; (function walk(c) { if (typeof c[0] === "number") pts.push(c); else c.forEach(walk); })(g.coordinates);
  if (g.type === "LineString") { const p = pts[Math.floor(pts.length / 2)]; return { lon: p[0], lat: p[1] }; }   // on the line, not beside it
  const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length, lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return { lon, lat };
}

async function inHeritageIndex(key, c) {
  const d = 0.004, bbox = [c.lon - d, c.lat - d, c.lon + d, c.lat + d].join(",");
  try {
    const r = await fetch(`${HERITAGE}?bbox=${bbox}&limit=1000`, { headers: { "User-Agent": "ets2-heritage-guides build" } });
    return r.ok && (await r.json()).features.some(f => f.id === key);
  } catch { return false; }
}

// What a hand edit on GitHub put into the guide stays: the fields this script does not make, by station.
const previous = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : null;
const made = new Set(["id", "title", "subtitle", "anchor", "sources", "extensions"]);
const kept = id => Object.fromEntries(Object.entries(previous?.stations?.find(s => s.id === id) ?? {}).filter(([k]) => !made.has(k)));

const L = config.local;
const stations = [], unplaced = [];
let inIndex = 0;
for (const r of rows) {
  const where = r.locality ? `${r.locality}, near ${r.city}` : r.city;
  const title = { en: r.en, ...(r.local && r.local !== r.en ? { [L]: r.local } : {}) };
  if (!r.osm) { unplaced.push({ title, city: r.city, ...(r.locality ? { locality: r.locality } : {}) }); continue; }
  const f = objects.get(r.osm);
  if (!f) throw new Error(`${r.osm} (${r.en}) is not in ${pbf}: deleted or merged in OSM, match it again`);
  const [type, id] = r.osm.split("/");
  const tags = Object.fromEntries(Object.entries(f.properties).filter(([k]) => !k.startsWith("@") && !NOISE.test(k)));
  const c = centre(f.geometry);
  if (await inHeritageIndex(r.osm, c)) inIndex++;
  stations.push({
    id: `l${r.n}`,
    title,
    subtitle: { en: where },
    anchor: { type: "osm", osm: { type, id: +id }, ...(tags.wikidata ? { wikidata: tags.wikidata } : {}), location: { lat: round(c.lat), lon: round(c.lon) } },
    content: { en: [] },
    sources: [{ id: "wiki", title: config.source.title, url: config.source.url, publisher: "Truck Simulator Wiki", license: "CC-BY-SA-3.0" }],
    ...kept(`l${r.n}`),
    // Every station with its tags: the app makes a site of each station from the guide alone, and without them it
    // called everything a historic building (Piatra Teiului, a rock in a lake).
    extensions: { osm: { tags } },
  });
}

const lats = stations.map(s => s.anchor.location.lat), lons = stations.map(s => s.anchor.location.lon);
const bbox = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)].map(v => Math.round(v * 100) / 100);
const today = new Date().toISOString().slice(0, 10);
const doc = {
  guidejson: "1.0",
  id: config.id,
  kind: "collection",
  version: "1.0.0",
  title: config.title,
  subtitle: config.subtitle,
  description: config.description,
  languages: ["en", L],
  defaultLanguage: "en",
  publisher: { name: "Basilical Heritage", url: "https://basilicalheritage.com" },
  license: "CC-BY-SA-4.0",
  attribution: [
    { text: "Map data © OpenStreetMap contributors, ODbL", url: "https://www.openstreetmap.org/copyright" },
    { text: "Landmark list: Truck Simulator Wiki, CC BY-SA 3.0", url: config.source.url },
  ],
  created: previous?.created ?? today, updated: today,
  region: { ...config.region, bbox },
  tags: ["games"],
  stations,
  extensions: {
    ets2: {
      ...config.ets2,
      // Landmarks with no OSM object to stand on (entrance signs, a mural): listed, not placed.
      unplaced,
      // The game's roads, in a file of their own next to this one: they are most of the data, and this file stays
      // small enough to edit on GitHub.
      ...(roads ? { roads: "roads.geojson" } : {}),
    },
  },
};
fs.writeFileSync(outFile, JSON.stringify(doc, null, 2) + "\n");
// One road per line: a diff shows which ways changed.
if (roads) fs.writeFileSync(path.join(dir, "roads.geojson"),
  `{"type":"FeatureCollection","features":[\n${roads.features.map(f => JSON.stringify(f)).join(",\n")}\n]}\n`);
console.log(`${stations.length} placed (${inIndex} of them heritage sites on the map already), ${unplaced.length} unplaced${roads ? `, ${roads.features.length} road lines` : ""} → ${path.relative(process.cwd(), outFile)}`);
