import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  parse as parseMessage,
  TYPE,
} from "@formatjs/icu-messageformat-parser";

import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const packageJson = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version?: string };
const appVersion =
  typeof packageJson.version === "string" && packageJson.version.trim() !== ""
    ? packageJson.version.trim()
    : "0.0.0";

const parsedMaxWorkers = Number.parseInt(
  process.env.VITEST_MAX_WORKERS ?? "",
  10,
);
const maxWorkers =
  Number.isInteger(parsedMaxWorkers) && parsedMaxWorkers > 0
    ? parsedMaxWorkers
    : 3;

/**
 * The production image serves /LICENSE and /THIRD_PARTY_NOTICES.txt as static files (see the
 * Dockerfile). The development server would otherwise answer them with the app, so the About
 * page's licence links serve the same texts in DEV and UAT. Notices are generated once, lazily.
 */
function licenceFiles(): Plugin {
  let notices: Promise<string> | undefined;
  const buildNotices = () =>
    new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        ["build-notices.mjs"],
        {
          cwd: new URL(".", import.meta.url),
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
        },
        (error, stdout) => {
          if (error)
            reject(
              new Error("Could not build third-party notices", {
                cause: error,
              }),
            );
          else resolve(stdout);
        },
      );
    });
  return {
    name: "florabase-licence-files",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?", 1)[0];
        let body: Promise<string>;
        if (path === "/LICENSE")
          body = Promise.resolve(
            readFileSync(new URL("./LICENSE", import.meta.url), "utf8"),
          );
        else if (path === "/THIRD_PARTY_NOTICES.txt") {
          notices ??= buildNotices();
          // A failed build is not cached, so the next request retries it.
          notices.catch(() => {
            notices = undefined;
          });
          body = notices;
        } else {
          next();
          return;
        }
        body.then(
          (text) => {
            response.setHeader("Content-Type", "text/plain; charset=utf-8");
            response.end(text);
          },
          (error: unknown) => {
            next(error);
          },
        );
      });
    },
  };
}

const catalogDirectory = fileURLToPath(
  new URL("./src/i18n/locales/", import.meta.url),
);
const catalogPrefix = "\0florabase-i18n-catalog:";

/**
 * Message catalogs (`src/i18n/locales/<language>/<area>.json`) are compiled to ICU ASTs at build
 * time, so the browser bundle needs no message parser (it is aliased to the no-parser build below)
 * and a malformed message fails the build and the tests instead of a user's screen. Each catalog
 * stays in the chunk of the code that imports it.
 */
function i18nCatalogs(): Plugin {
  return {
    name: "florabase-i18n-catalogs",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.endsWith(".json") || importer === undefined) return null;
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (!resolved?.id.startsWith(catalogDirectory)) return null;
      // The suffix keeps Vite's own JSON plugin away from the compiled module.
      return `${catalogPrefix}${resolved.id}.js`;
    },
    load(id) {
      if (!id.startsWith(catalogPrefix)) return null;
      const file = id.slice(catalogPrefix.length, -".js".length);
      this.addWatchFile(file);
      const source = JSON.parse(readFileSync(file, "utf8")) as unknown;
      if (
        typeof source !== "object" ||
        source === null ||
        Array.isArray(source)
      )
        throw new Error(`${file}: a catalog must be a JSON object`);
      const compiled: Record<string, unknown> = {};
      for (const [key, message] of Object.entries(source)) {
        if (typeof message !== "string")
          throw new Error(`${file}: message "${key}" must be a string`);
        try {
          const ast = parseMessage(message);
          // Plain text ships as a string; only messages with arguments ship an AST.
          const [only] = ast;
          compiled[key] =
            ast.length === 1 && only.type === TYPE.literal ? only.value : ast;
        } catch (error) {
          throw new Error(`${file}: message "${key}" is not valid ICU`, {
            cause: error,
          });
        }
      }
      return `export default ${JSON.stringify(compiled)};`;
    },
    // The compiled module has its own id, so the dev server does not connect it to its file: without
    // this it keeps serving old messages, and a page that needs a new one fails to open.
    hotUpdate({ file }) {
      if (!file.startsWith(catalogDirectory) || !file.endsWith(".json")) return;
      const compiled = this.environment.moduleGraph.getModuleById(
        `${catalogPrefix}${file}.js`,
      );
      return compiled ? [compiled] : undefined;
    },
  };
}

export default defineConfig({
  plugins: [i18nCatalogs(), react(), licenceFiles()],
  resolve: {
    alias: [
      {
        // Messages arrive precompiled (see i18nCatalogs), so ship the parser-free build.
        find: /^@formatjs\/icu-messageformat-parser$/,
        replacement: "@formatjs/icu-messageformat-parser/no-parser.js",
      },
    ],
  },
  define: {
    __FLORABASE_APP_VERSION__: JSON.stringify(appVersion),
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.BACKEND_PROXY_URL ?? "http://backend:8000",
        changeOrigin: false,
      },
    },
  },
  test: {
    environment: "jsdom",
    fileParallelism: true,
    pool: "forks",
    maxWorkers,
    setupFiles: "./src/test/setup.ts",
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
    },
  },
});
