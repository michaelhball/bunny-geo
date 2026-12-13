# Public source data

Natural Earth vectors: `nvkelso/natural-earth-vector`, revision
`ca96624a56bd078437bca8184e78163e5039ad19`, downloaded 2026-11-09.

- `ne_10m_admin_0_map_units`
- `ne_10m_geography_marine_polys`
- `ne_10m_lakes`
- `ne_10m_geography_regions_polys`
- `ne_10m_admin_0_disputed_areas`
- `ne_10m_admin_1_states_provinces`
- `ne_10m_rivers_lake_centerlines`

Natural Earth data is public domain: https://www.naturalearthdata.com/about/terms-of-use/

The source downloads are ignored by Git. Use `scripts/download-geography.py` to obtain them. `scripts/prepare-geography.py` strips unused attributes, simplifies and rounds geometry, maps it to the place list, combines constituent units where needed, and retains an approximate marker for the Bering Strait. The prepared geometry is checked into the repository. The generator needs Shapely 2.1 or later: `uv run --python 3.13 --with 'shapely>=2.1' python -B scripts/prepare-geography.py`.

The Pacific and Atlantic Oceans each join Natural Earth's northern and southern halves into one outline, so that no line runs along the equator.

The Celtic Sea uses the headland and offshore limits in [NOAA NCEI’s Celtic Sea record](https://www.ncei.noaa.gov/archive/archive-management-system/OAS/bin/prd/jquery/seaname/details/51). The generator uses Shapely to subtract Natural Earth land, including offshore islands, so the highlight and pin grading use the same water polygon.

Melanesia, Micronesia, and Polynesia follow the island lists in Wikipedia's article on each region. Melanesia holds New Guinea (including Indonesia's Papua provinces), the Aru and Torres Strait Islands, the Solomon Islands, Vanuatu, New Caledonia, and Fiji. Micronesia holds Palau, the Federated States of Micronesia, the Mariana Islands, the Marshall Islands, Nauru, Wake Island, and Kiribati's Gilbert Islands. Polynesia holds New Zealand and its subantarctic islands, Hawaii, Midway, Tuvalu, the rest of Kiribati, Samoa, Tonga, Wallis and Futuna, Tokelau, Niue, the Cook Islands, French Polynesia, Pitcairn, Easter Island, Sala y Gómez, and the United States islands of the central Pacific. The generator divides the sea of the western and central Pacific among all Natural Earth land by nearest island (a Voronoi partition), so neighbouring regions meet halfway between their islands. Each region's outline is the convex hull of its islands, widened by 1.5° and cut to the region's share of the sea. Oceania applies the same rule to Australia and the three island regions together, and adds Macquarie Island as a separate patch. Norfolk Island belongs to Oceania and to none of the three island regions. Timor, Halmahera, Seram, and the Kai and Tanimbar Islands belong to Asia and stay outside every Pacific outline. Outlines that cross 180° are split there for rendering and answer checking. The outlines are study conventions, not official boundaries.

The Denmark Strait has no entry in the International Hydrographic Organization's [Limits of Oceans and Seas (S-23, 1953)](https://iho.int/uploads/user/pubs/standards/s-23/S-23_Ed3_1953_EN.pdf). Its northern limit is the IHO's south-western limit of the Greenland Sea, from Straumnes, the north-western point of Iceland, to Cape Nansen in Greenland (68°15′N, 29°30′W). Its southern limit is a study convention: a line from Bjargtangar, the western point of Iceland, parallel to the northern limit until it reaches Greenland. The generator subtracts Natural Earth land from the water between the two lines.

Scandinavia covers Denmark, Norway, and Sweden, the countries [Wikipedia's article on Scandinavia](https://en.wikipedia.org/wiki/Scandinavia) gives as its most common meaning. Natural Earth's feature of that name is the Scandinavian Peninsula, which leaves out Denmark and includes part of northern Finland, so the generator joins the three countries' map units instead. Svalbard, Jan Mayen, Greenland, and the Faroe Islands are separate units and stay outside.

Natural Earth's continent outlines leave out Central America and most islands, and their coarse coastlines cut off land such as the Yucatán Peninsula. Each of Europe, Asia, Africa, North America, and South America also takes every piece of its countries' and territories' land that lies outside all continent outlines, following the continent tags in `data/notes.json`. Slivers thinner than 0.1° along a coast are left out. Smaller places claim land first, so an overseas territory such as Réunion or Guadeloupe follows its own continent. A country with most of its land inside one continent outline gives its outlying pieces to that continent. Russia's islands west of 70°E, such as Novaya Zemlya and Franz Josef Land, join Europe, and those east of it join Asia. Western New Guinea stays in Oceania, and Timor and the Maluku islands join Asia. Russia and the Caucasus countries keep Natural Earth's Europe–Asia boundary along the Urals and the Caucasus. The joined outlines are simplified to 0.02°, as the Pacific regions are.

Balkan Peninsula maps to the `BALKAN PEN.` / `Balkans` feature (`WIKIDATAID: Q23522`) in `ne_10m_geography_regions_polys`. This is a regional outline across country borders, separate from the `Balkan Mts.` feature. Natural Earth's [physical-region boundaries](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-physical-labels/) are generalized study outlines, not surveyed borders.

Deserts use Natural Earth's desert outlines from `ne_10m_geography_regions_polys`. `scripts/deserts.py` corrects seven of them where they disagree with Britannica's and Wikipedia's descriptions of the desert, and `scripts/prepare-physical.py` takes the deserts from it. Run it alone with `uv run --python 3.13 --with 'shapely>=2.1' python -B scripts/deserts.py`.

- Sahara: the southern edge follows the 150 mm rainfall line near 15°N. Natural Earth reaches 10°N in Chad and Sudan.
- Libyan Desert: eastern Libya, western Egypt, and the far north-west of Sudan, ending at 20°N. Natural Earth reaches 9°N at the border of South Sudan.
- Kyzyl Kum: between the Amu Darya and the Syr Darya, south-east of the Aral Sea. Natural Earth crosses the Syr Darya and covers the North Aral Sea.
- Karakum: from the Uzboy and the Kopet Dag to the Amu Darya, ending at the Khorezm oasis near 42°N. Natural Earth reaches 45.5°N over the Ustyurt Plateau.
- Kalahari: almost all of Botswana, Namibia east of 18.5°E, and South Africa's Northern Cape north of 28.5°S and west of 24.6°E. Natural Earth's outline runs from the Angolan coast through western and central Namibia instead.
- Namib: the Atlantic coast from Namibe in Angola to the Olifants River in South Africa. Natural Earth stops at 27°S and reaches inland to 17°E there.
- Sonoran Desert: adds the Baja California peninsula from El Rosario (30°N) south to 24°N, and its Gulf coast north to 32°N. Natural Earth leaves out the peninsula.

Rivers come from `scripts/rivers.py`, which draws each river as one line from its source to its mouth. Natural Earth's 10m river network splits a river into named parts with gaps between them, and names some parts in the local language. The script snaps a source and a mouth point for each river to the network and takes the shortest route between them. A route prefers lines carrying the river's name, and crosses a gap of up to 30 km only where no line connects. Natural Earth draws the lower St. Lawrence, Amazon, Yangtze, and Columbia as water areas in `ne_10m_geography_marine_polys`. Those four rivers continue along the centre line of that water to the sea. Every line keeps the points that move it by more than 0.01°. Some rivers end where their estuary begins, such as the Elbe at Hamburg and the Congo at Boma, because Natural Earth draws no water area for the estuary.

Ranges use Natural Earth's outlines from `ne_10m_geography_regions_polys`. `scripts/ranges.py` redraws two of them from Wikipedia's descriptions, each as a band around a crest line.

- Cordillera Blanca: a band 21 km wide along a crest from 8°09′S to 9°57′S through Huascarán, running north-west between 77°00′W and 77°52′W. Natural Earth's outline runs 2,700 km from Colombia to central Peru.
- Drakensberg: a band 60 km wide from the Baziya mountains near Tsolo, along Lesotho's eastern border and the border of KwaZulu-Natal with the Free State and with Mpumalanga, then north along the Mpumalanga escarpment past Graskop and the Blyde River Canyon to Tzaneen. Natural Earth's outline also covers the KwaZulu-Natal coast and the Lebombo Mountains on the Mozambique border.

The Alps and the Ural Mountains have a crest line, which a drawn line is graded against: `scripts/ranges.py` traces the longest path along the middle of the range's largest outline piece (the skeleton of its Voronoi diagram), in an equal-area projection, and simplifies it.

Each river lists the countries it flows through or along in `scripts/rivers.py`, and each range the countries it lies in in `scripts/ranges.py`. `scripts/place_countries.py` measures each country's share of the river's length or of the range's area, where a river along a border counts for the countries on both banks. A countries card asks for the listed countries that hold at least 1%, and accepts the other listed countries and any country that holds at least 0.1%. Liechtenstein in the Alps and Moldova on the Danube are listed but hold less than 1%.

Each desert's centre is the centroid of its outline. A pin within half the radius of a circle with the desert's area counts as the right place (860 km for the Sahara, 130 km for the Syrian Desert). Deserts under 125,000 km², and deserts whose circle would lie mostly outside them (the Namib, along a coast, and the Sonoran, around the Gulf of California), take a pin anywhere inside the outline instead. Each desert lists the countries Britannica and Wikipedia name for it. Other countries that hold at least 0.1% of its outline, such as Chad for the Libyan Desert, are accepted but not required.

`data/notes.json` contains the 319 public place names, country notes, and tags extracted from an Ultimate Geography Extended collection. Original Anki IDs, card schedules, review history, flags, capitals, and media are not included. IDs have been replaced with independent slugs. The upstream license for non-image deck content is included here.

`data/answer-aliases.json` lists additional accepted answers for individual places, including North Cyprus, DRC, and shorter island names. The atlas generator adds these to `data/places.json`. Bare “Congo” is excluded because it does not distinguish the two countries. Existing collections can receive additions through `PATCH /api/places/:id` while preserving their current aliases and schedules.

The Browse terrain viewer uses GMT's pixel-registered 10 arc-minute SRTM15+ v2.7 relief grid (Tozer et al., 2019, https://doi.org/10.1029/2019EA000658). Download earth_relief_10m_p.grd from https://oceania.generic-mapping-tools.org/server/earth/earth_relief/ and run `gdal_translate -unscale -ot Int16 -of ENVI earth_relief_10m_p.grd relief.bin` on a little-endian host, then `gzip -nc relief.bin > public/data/relief.i16.gz`. The asset stores metres in north-to-south rows. Heights are exaggerated in the viewer to show regional relief.

English capital names, hints, notes and flag similarity notes, plus unmodified flag images, come from [Ultimate Geography](https://github.com/anki-geo/ultimate-geography/tree/46ce8fe14ec84eb39763310179f25d6ff9ca4c73). The existing East Timor card maps to the upstream Timor-Leste record. Per-image source and license details are in public/flags/sources.csv and public/flags/LICENSE.md.

US, Canadian and Australian subdivision cards and the atlas’s interior borders use the same Natural Earth administrative polygons. Shared edges are drawn once. The US pack includes 50 states, Canada includes all 13 provinces and territories, and Australia includes its six states, the Northern Territory and the Australian Capital Territory. The generator groups [Lord Howe Island with New South Wales](https://www.lhib.nsw.gov.au/environment/world-heritage) and [Macquarie Island with Tasmania](https://parks.tas.gov.au/explore-our-parks/macquarie-island-world-heritage-area). Natural Earth's administrative polygons run out to the borders in the middle of lakes such as the Great Lakes. The card outlines leave out every lake the maps draw from zoom 3 that an outline crosses or touches, so a state ends at the shore the map shows. A lake wholly inside one state or province, such as the Great Salt Lake, stays part of it. The interior borders on the atlas still run through the lakes.

Abkhazia, South Ossetia and Transnistria come from Natural Earth's disputed areas, because the map units leave them inside Georgia and Moldova. The atlas draws each one's edge inside that country as an internal border.

City packs use Natural Earth's public-domain 1:10m populated places (the same revision as the atlas). Each country offers up to ten distinct city names ranked by the source's population estimate. The ranking selects study examples and is not a current census.

The flat atlas Terrain layer uses NOAA NCEI's [ETOPO 2022 Global Relief Model](https://doi.org/10.25921/fd45-gt74). scripts/prepare-terrain-tiles.py shades the 60-arc-second surface worldwide and the 15-arc-second surface across New Zealand's main islands (S30E165, S45E165). North-up WebP tiles match Leaflet's geographic projection, with 512 source pixels per 256 CSS pixels. The separate tiltable regional model uses the GMT grid above.

The inland lake pack uses the same pinned Natural Earth lake and alkaline lake polygons and simplification as the unlabeled map. The generator groups multipart names, distinguishes homonyms, and includes named bays in their parent Great Lake outlines. It skips unnamed features without a usable group name, reservoirs, and water already covered by the original deck. Natural Earth feature IDs supply stable card identifiers. Continent filters use the enclosing or nearest continental outline.

### City populations

`server/city-populations.json` is the offline reference. Each observation records the place counted, year, boundary, population in people, and source. Most entries use UN DESA’s *World Urbanization Prospects 2025*, [capital settlements (F20)](https://population.un.org/wup/assets/Download/Cities/WUP2025-F20-DEGURBA-Capital_Cities.xlsx) and [cities (F21)](https://population.un.org/wup/assets/Download/Cities/WUP2025-F21-DEGURBA-Cities_Pop.xlsx). Both workbooks report thousands. The UN groups contiguous settlement cells by population density. This can join neighbouring municipalities or split a metropolitan area. The Delhi and Colombo prompts explicitly identify the wider settlement.

The six New Zealand entries use Table 2 of the [Stats NZ June 2025 estimates](https://www.stats.govt.nz/information-releases/subnational-population-estimates-at-30-june-2025/) so comparisons use the same council boundaries and year. Local sources supplement the UN where the settlement footprint would teach a misleading figure, such as Rome's population for Vatican City. Ngerulmud uses its explicitly labelled enclosing state. Ciudad de la Paz uses a reported 2022 town estimate, before the capital moved. Each card identifies its own reference, including older censuses.
