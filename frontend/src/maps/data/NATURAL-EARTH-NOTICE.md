# Natural Earth map background

Made with Natural Earth. **Public domain**; attribution is optional under the
[source terms](https://www.naturalearthdata.com/about/terms-of-use/).

`scripts/generate_map_basemap.py` derives both files offline from these archives, downloaded from
`https://naturalearth.s3.amazonaws.com/` on 22 December 2026 and pinned there by SHA-256:

| Archive                                               | Version                                  | Used for                     |
| ----------------------------------------------------- | ---------------------------------------- | ---------------------------- |
| `50m_physical/ne_50m_land.zip`                        | 4.1.0                                    | land and coast               |
| `50m_physical/ne_50m_lakes.zip`                       | 5.0.0                                    | larger lakes                 |
| `50m_physical/ne_50m_rivers_lake_centerlines.zip`     | 5.0.0                                    | main rivers                  |
| `50m_cultural/ne_50m_admin_0_boundary_lines_land.zip` | 5.1.0                                    | borders                      |
| `50m_cultural/ne_50m_admin_0_countries.zip`           | 5.1.1                                    | where each country name goes |
| `50m_raster/NE1_50M_SR_W.zip`                         | Natural Earth I, shaded relief and water | relief                       |

- `basemap-50m.json`: 1:50m lines, simplified by at most 0.01 degrees. Country names are not taken from
  the source: the browser names each ISO 3166-1 code.
- `relief.webp`: the raster reprojected to Web Mercator, 4096 x 4096 pixels.

Borders are Natural Earth's de facto lines at a small scale. They are orientation, not a statement
about any territory and not a survey. Native ranges uses its own 1:50m file of the same release, joined to
territory codes and simplified like these lines.
