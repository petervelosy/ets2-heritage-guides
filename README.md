# Euro Truck Simulator 2: the real places

GuideJSON guides to the real-world landmarks that Euro Truck Simulator 2 recreates, one guide per country. Each guide places the landmarks on the map where they really stand, and shows the game's roads as a highlight under the real ones. They open in [Basilical Heritage](https://basilicalheritage.com).

| Country | Guide | Open on the map |
|---|---|---|
| Romania (Road to the Black Sea) | [romania/romania.guide.json](romania/romania.guide.json) | [basilicalheritage.com/guides/ets2/romania](https://basilicalheritage.com/guides/ets2/romania) |
| Iceland | [iceland/iceland.guide.json](iceland/iceland.guide.json) | [basilicalheritage.com/guides/ets2/iceland](https://basilicalheritage.com/guides/ets2/iceland) |

On a phone with Basilical Heritage installed, the link opens the app. Elsewhere it opens the web map.

The guides are published on basilicalheritage.com, each in a folder with the files it names, for example `https://basilicalheritage.com/guides/ets2/iceland/iceland.guide.json` and its `roads.geojson`. Another GuideJSON viewer can read them from there.

## Editing on GitHub

Open a guide file, press the pencil, change it and commit. A change reaches the links above once the guide is published again: from a clone of the app's repository, `deploy/publish-guides.sh iceland` (see its `deploy/README.md`, "The ETS2 guides"). The site then shows it within five minutes.

To try a change before publishing it, open the guide from GitHub: `https://basilicalheritage.com/map?guide=https://raw.githubusercontent.com/petervelosy/ets2-heritage-guides/<branch or commit>/iceland/iceland.guide.json`. GitHub caches raw files for about five minutes, so a commit hash shows a change at once where a branch's name may not.

What you can change by hand:
- a landmark's `title`, `subtitle` and `content` (text in paragraphs, by language);
- `links` and pictures;
- the guide's `title`, `description` and the like, in `guide.config.json`. A rebuild copies them into the guide.

A rebuild keeps whatever was written into a station by hand, except the fields the build makes itself: `title`, `subtitle`, `anchor`, `sources`, `extensions`. Titles and places therefore belong in `landmarks.tsv`.

### Photos

A landmark with no picture of its own gets one from Wikimedia Commons when it is built: the first of its OpenStreetMap `image` (a Commons file), its `wikimedia_commons` file, its Wikidata image (P18), or the picture of its Wikipedia article (from the `wikipedia` tag, else the Wikidata item's article in the guide's languages). The build writes it as the station's `images`, a 960 px Commons thumbnail with its author, licence and file page, and notes it in `extensions.photo`. The app shows it on the landmark's card where Basilical Heritage has no photo of its own.

A rebuild picks the photo again, so a better one on Wikidata or Commons replaces it. To choose a photo yourself, write it into `images` with a different `url`, or add a second one: a rebuild then leaves the station's `images` alone. To have none, set `"images": []`.

The build caches what it asked Wikidata, Wikipedia and Commons in `.cache/photos.json` (not committed). Delete the file to ask again.

## Building a guide

Needs Node 18+ and [osmium-tool](https://osmcode.org/osmium-tool/), plus a [Geofabrik](https://download.geofabrik.de/europe.html) extract of the country:

```
node tools/build.mjs iceland iceland-latest.osm.pbf
```

- `landmarks.tsv`: one landmark per row, with the OpenStreetMap object it stands on (`way/108335182`). An empty `osm` column means the landmark is listed but not placed (an entrance sign, a mural nobody has mapped yet). To place one, add its object here and rebuild.
- `roads.tsv`: the game's roads, as road numbers from one place to another (a place's name, or `lat,lon`). The build takes the OpenStreetMap ways carrying that number between the two places and writes them to `roads.geojson`, which the guide names in its `roads` field (GuideJSON's own field for a guide's road network; for now also in `extensions.ets2.roads`, where apps read it before the field existed). A `way/<id>` row adds one way whole, or with `lat,lon` points in its `from` and `to` columns only the part between them; a `!way/<id>` row leaves out a way that a road number brought in but the game does not have.

Every landmark carries its OpenStreetMap tags, so the app can say what each one is. A rebuild on a fresh extract therefore picks up any tagging done since the last one.

## Sources and licences

- Guides: [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). They are built from OpenStreetMap's places, tags and road geometry, which makes each guide a database derived from OpenStreetMap; anything made from a guide is shared under the ODbL too, with OpenStreetMap credited.
- Landmark lists: [Truck Simulator Wiki](https://truck-simulator.fandom.com), CC BY-SA 3.0.
- Places, tags and road geometry: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.
- The format: GuideJSON 1.0.
