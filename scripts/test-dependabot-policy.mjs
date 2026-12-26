#!/usr/bin/env node
// Use the already pinned OpenAPI toolchain's YAML parser; no new dependency or bot emulator.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = process.argv[2] ?? path.resolve(import.meta.dirname, "..");
const frontend = createRequire(path.join(process.cwd(), "package.json"));
const openapi = createRequire(frontend.resolve("openapi-typescript"));
const redocly = createRequire(openapi.resolve("@redocly/openapi-core"));
const { load } = redocly("js-yaml");
const eslint = createRequire(frontend.resolve("typescript-eslint"));
const estree = createRequire(
  eslint.resolve("@typescript-eslint/typescript-estree"),
);
const semver = estree("semver");
const config = load(
  readFileSync(path.join(root, ".github/dependabot.yml"), "utf8"),
);
const pkg = JSON.parse(
  readFileSync(path.join(root, "frontend/package.json"), "utf8"),
);
const pins = { ...pkg.dependencies, ...pkg.devDependencies };
assert.equal(config.version, 2);
assert.equal(config.updates.length, 7);
const byKey = Object.fromEntries(
  config.updates.map((rule) => [
    `${rule["package-ecosystem"]} ${rule.directory ?? rule.directories.join(",")}`,
    rule,
  ]),
);
assert.deepEqual(Object.keys(byKey).sort(), [
  "docker /backend,/frontend,/postgres",
  "github-actions /",
  "gradle /mobile/android",
  "npm /frontend",
  "npm /mobile",
  "pip /backend",
  "pip /release",
]);
for (const rule of config.updates) {
  assert.deepEqual(rule.schedule, { interval: "weekly" });
  assert.equal(rule["open-pull-requests-limit"], undefined);
  assert.equal(rule.allow, undefined);
  assert.equal(Object.keys(rule.groups).length, 1);
  assert.deepEqual(Object.values(rule.groups)[0], {
    "update-types": ["minor", "patch"],
  });
}
const rules = {
  pip: byKey["pip /backend"],
  npm: byKey["npm /frontend"],
  docker: byKey["docker /backend,/frontend,/postgres"],
};
assert.equal(rules.pip.directory, "/backend");
assert.equal(rules.npm.directory, "/frontend");
assert.equal(rules.docker.directory, undefined);
for (const directory of rules.docker.directories)
  assert.ok(existsSync(path.join(root, directory.slice(1), "Dockerfile")));
assert.ok(existsSync(path.join(root, "mobile/pnpm-lock.yaml")));
assert.ok(
  existsSync(
    path.join(root, "mobile/android/gradle/wrapper/gradle-wrapper.properties"),
  ),
);
assert.ok(existsSync(path.join(root, "release/requirements.txt")));
for (const key of [
  "github-actions /",
  "gradle /mobile/android",
  "pip /release",
])
  assert.equal(byKey[key].ignore, undefined);
// Deferred majors/mainlines stay bounded, so the next supported line is proposed again instead of being hidden.
assert.deepEqual(rules.docker.ignore, [
  { "dependency-name": "node", versions: [">=25, <27"] },
  { "dependency-name": "nginx/nginx-unprivileged", versions: [">=1.31, <1.32"] },
  { "dependency-name": "python", versions: [">=3.15, <3.16"] },
  { "dependency-name": "library/postgres", versions: [">=20, <21"] },
]);
const dockerNode = rules.docker.ignore[0].versions[0].replace(/,\s*/g, " ");
assert.equal(semver.satisfies("24.99.0", dockerNode), false);
assert.equal(semver.satisfies("25.0.0", dockerNode), true);
assert.equal(semver.satisfies("26.15.0", dockerNode), true);
assert.equal(semver.satisfies("27.0.0", dockerNode), false);
const dockerNginx = rules.docker.ignore[1].versions[0].replace(/,\s*/g, " ");
assert.equal(semver.satisfies("1.30.10", dockerNginx), false);
assert.equal(semver.satisfies("1.31.0", dockerNginx), true);
assert.equal(semver.satisfies("1.31.11", dockerNginx), true);
assert.equal(semver.satisfies("1.32.0", dockerNginx), false);
const dockerPython = rules.docker.ignore[2].versions[0].replace(/,\s*/g, " ");
assert.equal(semver.satisfies("3.14.99", dockerPython), false);
assert.equal(semver.satisfies("3.15.0", dockerPython), true);
assert.equal(semver.satisfies("3.15.9", dockerPython), true);
assert.equal(semver.satisfies("3.16.0", dockerPython), false);
const dockerPostgres = rules.docker.ignore[3].versions[0].replace(/,\s*/g, " ");
assert.equal(semver.satisfies("19.99.0", dockerPostgres), false);
assert.equal(semver.satisfies("20.0.0", dockerPostgres), true);
assert.equal(semver.satisfies("20.9.0", dockerPostgres), true);
assert.equal(semver.satisfies("21.0.0", dockerPostgres), false);
assert.deepEqual(byKey["npm /mobile"].ignore, [
  { "dependency-name": "typescript", versions: [">=7.0.0 <8.0.0"] },
]);
const mobileTypescript = byKey["npm /mobile"].ignore[0].versions[0];
assert.equal(semver.satisfies("6.0.3", mobileTypescript), false);
assert.equal(semver.satisfies("7.0.2", mobileTypescript), true);
assert.equal(semver.satisfies("8.0.0", mobileTypescript), false);
// Each deferral still describes the pin it protects; a deliberate upgrade must remove its rule.
assert.match(
  readFileSync(path.join(root, "frontend/Dockerfile"), "utf8"),
  /^FROM node:24\./m,
);
assert.match(
  readFileSync(path.join(root, "frontend/Dockerfile"), "utf8"),
  /^FROM nginx\/nginx-unprivileged:1\.30\./m,
);
assert.match(
  readFileSync(path.join(root, "backend/Dockerfile"), "utf8"),
  /^FROM python:3\.14-slim-bookworm@/m,
);
assert.match(
  readFileSync(path.join(root, "backend/Dockerfile"), "utf8"),
  /^FROM python:3\.14-alpine3\.25@/m,
);
assert.match(
  readFileSync(path.join(root, "backend/pyproject.toml"), "utf8"),
  /^requires-python = ">=3\.14,<3\.15"$/m,
);
assert.match(
  readFileSync(path.join(root, "postgres/Dockerfile"), "utf8"),
  /^FROM docker\.io\/library\/postgres:19\./m,
);
assert.match(
  JSON.parse(readFileSync(path.join(root, "mobile/package.json"), "utf8"))
    .devDependencies.typescript,
  /^6\./,
);
assert.deepEqual(rules.pip.groups, {
  "backend-minor-patches": { "update-types": ["minor", "patch"] },
});
assert.deepEqual(rules.npm.groups, {
  "frontend-minor-patches": { "update-types": ["minor", "patch"] },
});
assert.deepEqual(rules.pip.ignore, [
  { "dependency-name": "sqlalchemy", versions: [">=2.1,<2.2"] },
]);
const expected = {
  react: ">=19.3.0 <20.0.0",
  "react-dom": ">=19.3.0 <20.0.0",
  "@types/react": ">=19.3.0 <20.0.0",
  "@types/react-dom": ">=19.3.0 <20.0.0",
  jsdom: ">=30.1.0",
  "@types/node": ">=25.0.0",
};
assert.equal(rules.npm.ignore.length, Object.keys(expected).length);
for (const rule of rules.npm.ignore) {
  assert.ok(
    Object.hasOwn(pins, rule["dependency-name"]),
    "ignore name must exist in manifest",
  );
  assert.deepEqual(rule, {
    "dependency-name": rule["dependency-name"],
    versions: [expected[rule["dependency-name"]]],
  });
}
// Exercise native npm range semantics at the maintained/deferred boundaries.
for (const name of ["react", "react-dom", "@types/react", "@types/react-dom"]) {
  assert.equal(semver.satisfies("19.2.99", expected[name]), false);
  assert.equal(semver.satisfies("19.3.0", expected[name]), true);
  assert.equal(semver.satisfies("19.3.99", expected[name]), true);
  assert.equal(semver.satisfies("19.4.0", expected[name]), true);
}
assert.equal(semver.satisfies("30.0.99", expected.jsdom), false);
assert.equal(semver.satisfies("30.1.0", expected.jsdom), true);
assert.equal(semver.satisfies("31.0.0", expected.jsdom), true);
assert.equal(semver.satisfies("24.99.0", expected["@types/node"]), false);
assert.equal(semver.satisfies("25.0.0", expected["@types/node"]), true);
assert.equal(semver.satisfies("26.6.4", expected["@types/node"]), true);
assert.equal(semver.satisfies("27.0.0", expected["@types/node"]), true);
assert.equal(pkg.engines.node, ">=24 <25");
assert.match(pins.react, /^19\.2\./);
assert.match(pins["react-dom"], /^19\.2\./);
assert.match(pins["@types/react"], /^19\.2\./);
assert.match(pins["@types/react-dom"], /^19\.2\./);
assert.match(pins.jsdom, /^30\.0\./);
assert.match(pins["@types/node"], /^24\./);
for (const filename of [
  "backend/pyproject.toml",
  "backend/requirements.lock",
  "backend/requirements-dev.lock",
]) {
  assert.match(
    readFileSync(path.join(root, filename), "utf8"),
    /sqlalchemy==2\.0\./,
  );
}
const lock = readFileSync(path.join(root, "frontend/pnpm-lock.yaml"), "utf8");
for (const name of Object.keys(expected))
  assert.ok(lock.includes(`${name}@${pins[name]}`));
const ci = load(
  readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8"),
);
const {
  "release-migration": releaseMigration,
  "restore-smoke": restoreSmoke,
  ...requiredJobs
} = ci.jobs;
assert.deepEqual(Object.keys(requiredJobs).sort(), [
  "build",
  "integration",
  "quality",
]);
assert.deepEqual(ci.on, {
  pull_request: { branches: ["main"] },
  push: { branches: ["main"] },
});
for (const [name, job] of Object.entries(requiredJobs)) {
  assert.equal(job.name, name);
  assert.equal(job.if, undefined);
  assert.equal(job.needs, undefined);
  assert.equal(job["continue-on-error"], undefined);
  assert.equal(job.steps[0].with["fetch-depth"], 2);
  assert.equal(job.steps[0].with.ref, undefined);
  assert.equal(job.steps[0].with["persist-credentials"], false);
  assert.equal(job.steps[1].if, undefined);
  assert.equal(job.steps[1]["continue-on-error"], undefined);
  assert.match(job.steps[1].run, /set -o pipefail/);
  assert.ok(
    job.steps[1].run.includes(
      `python3 scripts/ci-verify.py ${name} 2>&1 | tee`,
    ),
  );
  assert.equal(job.steps[2].if, "always()");
  assert.equal(job.steps[2].with["retention-days"], 14);
}
assert.equal(releaseMigration.name, "release-migration");
assert.equal(
  releaseMigration.if,
  "github.event_name == 'push' && github.ref == 'refs/heads/main'",
);
assert.equal(releaseMigration.needs, undefined);
assert.equal(releaseMigration["continue-on-error"], undefined);
assert.equal(releaseMigration.steps[0].with["fetch-depth"], 0);
assert.equal(releaseMigration.steps[0].with["persist-credentials"], false);
assert.equal(releaseMigration.steps[1].if, undefined);
assert.equal(releaseMigration.steps[1]["continue-on-error"], undefined);
assert.match(releaseMigration.steps[1].run, /set -euo pipefail/);
assert.match(
  releaseMigration.steps[1].run,
  /verify-migration-cycle\.sh "\$BASE_SHA" --force-cycle/,
);
assert.equal(releaseMigration.steps[2].if, "always()");
assert.equal(restoreSmoke.name, "restore-smoke");
assert.equal(restoreSmoke.if, undefined);
assert.equal(restoreSmoke.needs, undefined);
assert.equal(restoreSmoke["continue-on-error"], undefined);
assert.equal(restoreSmoke.steps[0].with["fetch-depth"], 2);
assert.equal(restoreSmoke.steps[0].with["persist-credentials"], false);
assert.ok(
  restoreSmoke.steps[1].run.includes(
    "python3 scripts/ci-verify.py restore-smoke-scope",
  ),
);
assert.equal(restoreSmoke.steps[2].if, "steps.scope.outputs.skip != 'true'");
assert.match(restoreSmoke.steps[2].run, /set -o pipefail/);
assert.ok(restoreSmoke.steps[2].run.includes("make smoke-restore 2>&1 | tee"));
assert.equal(restoreSmoke.steps[3].if, "always()");
assert.equal(restoreSmoke.steps[3].with["retention-days"], 14);
console.log(
  "WORKFLOW POLICY PASSED: valid YAML; stable required jobs and failure propagation; dependency names/ranges and weekly groups intact",
);
