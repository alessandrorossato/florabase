# GeoNames town list

`towns.tsv.gz` contains data from [GeoNames](https://www.geonames.org/), licensed under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). The data is provided
"as is" without warranty or any representation of accuracy, timeliness or completeness.

`backend/scripts/generate_town_list.py` derives the file offline from two archives downloaded from
`https://download.geonames.org/export/dump/` on 23 December 2026 (both last modified that day). GeoNames
replaces its files daily, so the checksums identify the copies used here:

| File                   | Bytes      | SHA-256                                                            |
| ---------------------- | ---------- | ------------------------------------------------------------------ |
| `cities1000.zip`       | 11,124,047 | `605801ab52c8e9e5d3e3af34bfe104e00d2f522231ffd423c1b6ba382b61568b` |
| `admin1CodesASCII.txt` | 149,456    | `f8f097f17c62ce2d751a235be3cae5ca5d099c5794d8eab3afb0385f08f05813` |

Changes made: only the name, region, country, coordinates (rounded to four decimals) and population
of 162,556 towns are kept, ordered by population. Parts of a town and places that no longer exist are
left out. Other names in Latin letters are kept for towns of at least 100,000 people. Names are also
stored without case, accents and punctuation for searching.
