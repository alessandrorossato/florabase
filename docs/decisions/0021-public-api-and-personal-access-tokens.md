# ADR 0021: Public API and personal access tokens

Status: accepted (`API-001`, beta.14 / batch 17c). Scope change approved by the operator on
2026-12-04 (decision 4 amended in [scope-v1.md](../release/scope-v1.md)).

## Context

SemVer needs a declared public API. Florabase declared database upgrades, paired backups and CSV
columns ([versioning](../operate/versioning.md)), while `/api/v1` was the application's own
boundary. Scripts and other tools had no supported way in: cookie sessions need a browser and
CSRF, and device sessions ([ADR 0011](0011-mobile-device-sessions.md)) belong to the Android app.

## Decision

1. **Stable subset.** A fixed set of operation ids (`STABLE_OPERATIONS` in
   `backend/src/florabase/api/stability.py`, listed in [public-api.md](../reference/public-api.md))
   is stable; every generated OpenAPI operation carries `x-florabase-stability: stable|internal`.
   "Public" keeps meaning *unauthenticated* in `backend/scripts/check_api_routes.py`, so code says
   "stable" and only the exported slice uses the OpenAPI tag `public`.
2. **Published slice.** `GET /api/v1/openapi-public.json` serves the stable operations and the
   schemas they reach, unauthenticated (no data, no secrets). `/openapi.json` and `/docs` stay
   hidden in production.
3. **Compatibility rule.** Additive changes only (optional request fields, response fields,
   operations, response enum values). A small in-repo checker
   (`backend/tests/support/openapi_compat.py`) compares the slice with the committed snapshot
   `backend/tests/fixtures/openapi-public-v1.json`; refreshing it is a deliberate command. An
   external diff tool (`oasdiff`) was not adopted: it would add a pinned binary and a supply-chain
   surface for a check that fits in ~150 lines of reviewed code.
4. **Personal access tokens.** A new table `personal_access_tokens` (migration `20261212_0058`):
   `user_id`, `name`, `scope` (`read` | `read_write`), SHA-256 `token_digest` (unique, as for
   sessions), `token_hint` (`fbt_` + 4 characters), `created_at`, optional `expires_at`,
   `last_used_at`, `revoked_at`. A separate table keeps `auth_sessions` and its transport checks
   unchanged. Tokens are `fbt_` + 32 random bytes; session tokens never start with `fbt_`, so a
   bearer value is routed by prefix and device sessions are unaffected. At most 50 active tokens.
5. **Boundary.** Token management is cookie-only (`require_cookie_actor` / `require_cookie_csrf`);
   a token reaches only stable operations, and a `read` token only stable reads, enforced once in
   `require_authenticated_actor`. Tokens skip CSRF like other bearer credentials. A demo instance
   refuses token creation.
6. **Password changes.** An online password change keeps tokens unless the owner ticks *Also
   revoke all API tokens*; offline `reset_password` revokes every token.
7. **Side effects outside the request.** `last_used_at` is refreshed at most every five minutes in
   a separate short transaction that skips a locked row. Failed lookups are recorded in
   `login_throttles` under `pat:<client address>` and committed on the request's own connection
   before the `401`, so no second pooled connection is needed per failure. Only failed lookups
   meet the throttle: behind the bundled proxy every client shares one address, so the bucket
   is effectively shared, and a stale token must not lock valid tokens out.
8. **Pagination.** The nine stable lists keep their JSON array body (installed Android apps bundle
   the frontend and read arrays). `limit` (1–200) and `cursor` page them; the next cursor travels
   in `X-Next-Cursor` and `Link: rel="next"`. Without either parameter the whole list is returned.
   The opaque cursor anchors on the last row's id and position; the page is sliced from the
   endpoint's existing order in memory (moving keyset predicates into SQL later stays compatible).
   `searchCollection` and `listVegetativeLots` keep their existing offset paging.

## Consequences

- Changing a stable list's order, or any breaking change to a stable schema, now needs a 2.0.
- New fields on shared response models (for example `PlantResponse`) change the slice and need the
  snapshot refreshed in the same change.
- The web app still loads whole lists; the ENG-07 "unbounded list" finding is closed for API
  clients only. Response compression stays an ENG-07 item.
