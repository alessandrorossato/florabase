# Stable API (API-001)

> Summary: The stable subset of `/api/v1` that scripts and other tools may rely on within 1.x: personal access tokens, the operation list, cursor pagination, errors with request ids, the compatibility rule, and `curl` examples.

Florabase's HTTP API is the boundary between its own frontend and backend. A small part of it is
declared **stable**: those operations keep working the same way across every 1.x release, and
they are the only ones a personal access token can call. Everything else is internal and may
change in any release ([ADR 0021](../decisions/0021-public-api-and-personal-access-tokens.md)),
within the limits that keep Florabase's own
[Android app](../operate/versioning.md#android-app-and-server) working.

The machine-readable description of the stable subset is served by every instance at
`GET /api/v1/openapi-public.json` (no sign-in needed; it holds no collection data). The committed
snapshot that tests compare against is
[`backend/tests/fixtures/openapi-public-v1.json`](../../backend/tests/fixtures/openapi-public-v1.json).
The full `/openapi.json` and the interactive `/docs` stay hidden in production.

## Personal access tokens

Create a token in **Settings → Account → API tokens**, signed in with the web app:

- **Name**: what will use it, such as `Nightly backup`.
- **Access**: *Read only* (`read`) or *Read and write* (`read_write`).
- **Expires after**: 30, 90 (default) or 365 days, or *Never* (warned; prefer an expiry).

The token (it starts with `fbt_`, so secret scanners can recognise it) is shown **once**. Florabase
stores only its SHA-256 digest, the first eight characters as a hint, and when it was last used
(refreshed at most every five minutes). Send it as a bearer token:

```bash
curl -H "Authorization: Bearer $FLORABASE_TOKEN" https://florabase.example/api/v1/plants?limit=50
```

Tokens need no CSRF header and no `Origin`. A token:

- reaches only the stable operations below; anything else answers `403`;
- with `read` access, reaches only the stable reads; writes answer `403`;
- cannot list, create or revoke tokens, change the password, or reach maintenance features;
- keeps working after an online password change, unless *Also revoke all API tokens* is ticked;
- is revoked by the offline `reset_password` recovery command, and by **Revoke** in Settings;
- cannot be created on a public read-only demo instance.

Failed token lookups back off per client address in the same way as failed sign-ins (`429` with
`Retry-After`); a valid token is always accepted, even while bad ones are backing off. The
back-off limits noise and database writes, not guessing: tokens carry 256 random bits. A missing, wrong, revoked or expired token answers `401` with
`WWW-Authenticate: Bearer`.

## Stable operations

| Area | Operation ids |
| --- | --- |
| Service | `getHealth`, `getReadiness`, `getSystemInfo`, `getPublicOpenApi` |
| Search | `searchCollection` (offset-paged with `offset`/`limit` ≤ 50; result `href` values are not stable) |
| Botanical identities | `listBotanicalIdentities`, `getBotanicalIdentity` |
| Plants and groups | `listPlants`, `getPlant`, `createPlant`, `listPlantGroups`, `getPlantGroup` |
| Seeds and sowings | `listSeedLots`, `getSeedLot`, `createSeedLot`, `listSowings`, `getSowing` |
| Cuttings | `listVegetativeLots` (offset-paged with `offset`/`limit`, as today), `getVegetativeLot` |
| Harvests | `listHarvests`, `getHarvest` |
| Places and suppliers | `listLocations`, `getLocation`, `listSuppliers`, `getSupplier` |
| Journal | `listEvents`, `getEvent`, `createPlantEvent`, `createPlantGroupEvent` |
| Moves | `previewMove`, `createMove` |
| CSV | `previewCsvImport`, `applyCsvImport`, `exportCollectionCsv` |
| Export | `exportFullDataZip` (streamed ZIP; `read` access is enough) |

Write operations take the same payloads as the web app. Every operation in the full OpenAPI
document carries `x-florabase-stability: stable` or `internal`.

## Pagination

`listBotanicalIdentities`, `listPlants`, `listPlantGroups`, `listSeedLots`, `listSowings`,
`listHarvests`, `listLocations`, `listSuppliers` and `listEvents` answer a JSON array. Pass `limit`
(1–200) to receive one page; when more rows follow, the response carries the cursor for the next
page in `X-Next-Cursor` and as `Link: <...>; rel="next"`. Pass it back as `cursor` (a cursor
without `limit` uses 50). Without `limit` and `cursor` the whole list is returned.

```bash
url="/api/v1/plants?limit=200"
while [ -n "$url" ]; do
  curl -sS -D headers.txt -H "Authorization: Bearer $FLORABASE_TOKEN" "https://florabase.example$url" >> plants.jsonl
  url=$(sed -n 's/^link: <\(.*\)>; rel="next".*/\1/Ip' headers.txt | tr -d '\r')
done
```

Pages follow the list's documented order, which is part of the contract: changing a list's order
is a breaking change. The cursor is opaque; it resumes after the last row you received, and if that
row was deleted meanwhile it resumes at the same position. An invalid cursor answers `400`.

## Errors

Errors are JSON with a `detail` field. Every response carries `X-Request-ID`; server errors also
include `request_id` in the body. Quote it when reporting a problem.

## Compatibility rule (1.x)

Within 1.x a stable operation **may** gain optional request fields, response fields, new
operations, and new enum values in responses; clients must ignore what they do not recognise.
It **may not** remove or rename fields, change a field's type or meaning, start returning `null`
where it did not, require a new request field, drop an accepted enum value, or drop a success
status code. A backend contract test compares the stable slice with the committed snapshot and
fails on any of these; an additive change is recorded deliberately with
`python scripts/export_openapi.py --public-snapshot`.
