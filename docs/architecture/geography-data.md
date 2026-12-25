# Canonical geography data

> Summary: Unicode CLDR canonical territory seed data, mapping, and licensing contract.

Florabase's canonical GeographicPlace hierarchy is a normalized extract of Unicode Common Locale
Data Repository (CLDR) JSON 48.2.1. Unicode published that stable package release on 2026-07-08.
The source files are maintained by the Unicode Consortium and CLDR's territory containment is based
on UN M.49 macro-regions.

## Source, attribution, and license

- Dataset: Unicode Common Locale Data Repository (CLDR)
- Pinned package release: 48.2.1
- Containment source:
  `cldr-json/cldr-core/supplemental/territoryContainment.json`
- English display-name source:
  `cldr-json/cldr-localenames-full/main/en/territories.json`
- Copyright: © 1991–2026 Unicode, Inc.
- License: Unicode License v3, SPDX `Unicode-3.0`; the redistributed notice is in
  `backend/alembic/data/UNICODE-LICENSE.txt`

The two verified upstream SHA-256 values are:

```text
9f7d2eed5278ebb7c302b7536e391708b237945c314d09a206c632c2fab45ee2  territoryContainment.json
158c1d575308f7e46912edbeda435c8fe2ef5dad280798231f3a432e406b1807  territories.json
```

## Reproducing the snapshot

Download only the two pinned official Unicode repository files outside normal application runtime:

```bash
curl -fsSLo /tmp/cldr-territoryContainment.json \
  https://raw.githubusercontent.com/unicode-org/cldr-json/48.2.1/cldr-json/cldr-core/supplemental/territoryContainment.json
curl -fsSLo /tmp/cldr-territories-en.json \
  https://raw.githubusercontent.com/unicode-org/cldr-json/48.2.1/cldr-json/cldr-localenames-full/main/en/territories.json
sha256sum /tmp/cldr-territoryContainment.json /tmp/cldr-territories-en.json
python3 scripts/generate_geographic_places.py \
  /tmp/cldr-territoryContainment.json \
  /tmp/cldr-territories-en.json \
  backend/alembic/data/geographic_places_cldr_48_2_1.json
```

The normalized snapshot has 287 records and SHA-256
`ecf0c2750a6a85d8c3e128323bb7c7dcf52bccb29697740acb53119a27d4fd6b`. The generator removes
deprecated and overlapping grouping-only CLDR containment entries, retains grouping code `419` to
preserve the applicable Latin America and Caribbean intermediate level in one coherent tree,
uses English display names (`World` capitalization and UN M.49's formal `Latin America and the
Caribbean` label are retained for the two corresponding region codes), assigns typed upstream
codes, and deterministically derives stable UUIDv7 identities. Its validation and backend tests
reject missing parents, multiple parents,
cycles, multiple roots, duplicate source identifiers, duplicate UUIDs, and missing representative
nodes.

The complete upstream repository is not vendored. The committed normalized JSON and license are the
only runtime inputs. Alembic revision `20260830_0007` seeds them during normal migration without
internet access; startup and API requests never fetch geography data.

## Native-range presentation geometry

[EXPLORE-002](../features/explore/native-ranges-explore.md) reads the existing hierarchy and native-range relationships.
Its separately reviewed Natural Earth 1:50m geometry is bundled frontend presentation data.
ISO alpha-2 codes map to drawing units; M49 areas use canonical descendant territories only for
rendering. Eight CLDR-only codes remain explicitly unsupported rather than relabelled ISO/M49.
Custom places retain their exact list entries and never borrow ancestor polygons. This changes
neither the CLDR snapshot nor GeographicPlace/native-range persistence or authority.

## Optional satellite map background (NASA GIBS)

Every Leaflet map defaults to the bundled offline Natural Earth relief background and can be
switched between **Plain** (offline), **Relief** (default, offline), and **Satellite** (online
only, loaded directly by the browser only after the visitor chooses it).

- Source: NASA Blue Marble with shaded relief and bathymetry via WMTS in Web Mercator
  (`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`).
- Resolution and zoom limits: regional detail (about 500 m), native matrix set through zoom 8
  (`maxNativeZoom: 8`, `noWrap: true`, Web Mercator world bounds). Beyond zoom 8 tiles are
  enlarged; from zoom 11 upward the imagery is hidden and the plain map is shown instead.
- Caching and privacy: tiles are never proxied, bundled, prefetched, or cached by the service
  worker; the browser's normal HTTP cache applies. Choosing Satellite sends the browser's IP
  address and the viewed tile coordinates to `gibs.earthdata.nasa.gov` and never sends species
  names, sites, records, or the address of the installation (`no-referrer`). Operators can disable the option with `mapSatelliteEnabled: false`
  (web) or `FLORABASE_MAP_SATELLITE_ENABLED=false` (Android app).
- Attribution: while Satellite is active, maps display "Imagery: NASA Global Imagery Browse
  Services (GIBS)" linking to `https://www.earthdata.nasa.gov/gibs`.
- Acknowledgment: We acknowledge the use of imagery provided by services from NASA's Global
  Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System
  (ESDIS).
