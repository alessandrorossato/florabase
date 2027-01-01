import { afterEach, expect, test, vi } from "vitest";
import { ApiError, requestJson, StaleAuthEpochError } from "../auth/api";
import {
  listReferenceCatalogWfoFamilies,
  listReferenceCatalogWfoFamilyGenera,
  listReferenceCatalogWfoGenusTaxa,
} from "../reference-catalog/api";
import { subscribeServerError } from "../shell/serverErrorNotice";
import * as readCache from "../cache/readCache";
import { acquireTestAuth } from "../test/auth";
import { searchCandidates, searchNames } from "./api";
import { getTaxon } from "./taxaApi";

afterEach(() => vi.restoreAllMocks());

const unavailable = {
  detail: { code: "taxonomy_unavailable", message: "Missing index" },
};
function failure(body: unknown, status = 503, id = "req-test") {
  return new Response(JSON.stringify(body), {
    status,
    headers: id ? { "X-Request-ID": id } : {},
  });
}

test("only documented WFO read failures stay local", async () => {
  const { capability } = await acquireTestAuth();
  const notify = vi.fn();
  const unsubscribe = subscribeServerError(notify);
  const fetch = vi.spyOn(globalThis, "fetch");
  const signal = new AbortController().signal;
  try {
    for (const read of [
      () => listReferenceCatalogWfoFamilies(null, capability),
      () => listReferenceCatalogWfoFamilyGenera("family", null, capability),
      () =>
        listReferenceCatalogWfoGenusTaxa(
          { genusId: "genus", includeSynonyms: true },
          capability,
        ),
      () => getTaxon("wfo-123", capability),
      () => searchNames("Ac", capability, signal),
      () => searchCandidates("id", "Ac", capability, signal),
    ]) {
      for (const code of ["taxonomy_unavailable", "taxonomy_preparing"]) {
        fetch.mockResolvedValueOnce(
          failure({ detail: { code, message: "Local index" } }),
        );
        await expect(read()).rejects.toMatchObject({
          status: 503,
          requestId: "req-test",
        });
      }
    }
    expect(notify).not.toHaveBeenCalled();
    for (const body of [
      null,
      [],
      { detail: "taxonomy_unavailable" },
      { detail: { code: 12 } },
      { detail: { code: "other" } },
    ]) {
      fetch.mockResolvedValueOnce(failure(body));
      await expect(
        searchNames("Ac", capability, signal),
      ).rejects.toBeInstanceOf(ApiError);
      expect(notify).toHaveBeenLastCalledWith("req-test");
      notify.mockClear();
    }
    for (const status of [500, 502]) {
      fetch.mockResolvedValueOnce(failure(unavailable, status));
      await expect(
        searchCandidates("id", "Ac", capability, signal),
      ).rejects.toBeInstanceOf(ApiError);
      expect(notify).toHaveBeenLastCalledWith("req-test");
      notify.mockClear();
    }
    fetch.mockResolvedValueOnce(failure(unavailable, 500, ""));
    await expect(searchNames("Ac", capability, signal)).rejects.toMatchObject({
      requestId: null,
    });
    expect(notify).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(failure(unavailable));
    await expect(
      requestJson("/api/v1/plants", { capability }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(notify).toHaveBeenCalledWith("req-test");
    notify.mockClear();
    fetch.mockResolvedValueOnce(failure(unavailable));
    await expect(
      requestJson("/api/v1/botanical-identities/from-catalog", {
        capability,
        method: "POST",
        handledServerErrorCodes: ["taxonomy_unavailable"],
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(notify).toHaveBeenCalledWith("req-test");
  } finally {
    unsubscribe();
  }
});

test.each([200, 401, 500])(
  "cancellation during JSON parsing of %s wins over completion",
  async (status) => {
    const { capability } = await acquireTestAuth();
    const controller = new AbortController();
    const response = failure(unavailable, status);
    const notify = vi.fn();
    const unsubscribe = subscribeServerError(notify);
    vi.spyOn(response, "json").mockImplementation(() => {
      controller.abort();
      return Promise.resolve(unavailable);
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(response);
    try {
      await expect(
        requestJson("/api/v1/plants", {
          capability,
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(capability.isAuthorized()).toBe(true);
      expect(notify).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  },
);

test("a retired provider cannot surface a late server error", async () => {
  const { capability, unmount } = await acquireTestAuth();
  const response = failure(unavailable, 500);
  const notify = vi.fn();
  const unsubscribe = subscribeServerError(notify);
  vi.spyOn(response, "json").mockImplementation(() => {
    unmount();
    return Promise.resolve(unavailable);
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(response);
  try {
    await expect(
      requestJson("/api/v1/plants", { capability }),
    ).rejects.toBeInstanceOf(StaleAuthEpochError);
    expect(notify).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

// Bulk care and Field capture cancel a save when they close: the server has saved it all the same.
test.each(["with the headers", "before the parsed body", "during the body"])(
  "a successful write cancelled %s still outdates cached reads",
  async (when) => {
    const { capability } = await acquireTestAuth();
    const outdated = vi.spyOn(readCache, "markReadCacheOutdated");
    const controller = new AbortController();
    const response = new Response("{}", { status: 200 });
    vi.spyOn(response, "json").mockImplementation(() => {
      controller.abort();
      return when === "during the body"
        ? Promise.reject(new DOMException("Aborted", "AbortError"))
        : Promise.resolve({});
    });
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => {
      if (when === "with the headers") controller.abort();
      return Promise.resolve(response);
    });
    await expect(
      requestJson("/api/v1/bulk/care", {
        capability,
        method: "POST",
        body: "{}",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(outdated).toHaveBeenCalledTimes(1);
  },
);

test("a refused write, a read and a write of a retired provider leave cached reads alone", async () => {
  const { capability, unmount } = await acquireTestAuth();
  const outdated = vi.spyOn(readCache, "markReadCacheOutdated");
  const fetch = vi.spyOn(globalThis, "fetch");
  const save = () =>
    requestJson("/api/v1/bulk/care", { capability, method: "POST" });
  fetch.mockResolvedValueOnce(failure({ detail: "invalid" }, 422));
  await expect(save()).rejects.toBeInstanceOf(ApiError);
  fetch.mockResolvedValueOnce(new Response("[]", { status: 200 }));
  await requestJson("/api/v1/plants", { capability });
  const response = new Response("{}", { status: 200 });
  vi.spyOn(response, "json").mockImplementation(() => {
    unmount();
    return Promise.resolve({});
  });
  fetch.mockResolvedValueOnce(response);
  await expect(save()).rejects.toBeInstanceOf(StaleAuthEpochError);
  expect(outdated).not.toHaveBeenCalled();
});
