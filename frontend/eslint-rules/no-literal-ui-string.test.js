import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import rule from "./no-literal-ui-string.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run("no-literal-ui-string", rule, {
  valid: [
    'const a = <p>{t("plants.title")}</p>;',
    "const a = <p>{name} · {count}</p>;",
    'const a = <p>{t("a")}{" "}→ {t("b")}</p>;',
    'const a = <span className="badge badge--wide" data-kind="seed_lot" />;',
    "const a = <em>subsp.</em>;",
    "const a = <p>{value} cm</p>;",
    "const a = <code>GET /api/v1/plants</code>;",
    'const a = <input aria-label={t("search")} type="search" />;',
  ],
  invalid: [
    { code: "const a = <p>Hello</p>;", errors: [{ messageId: "literal" }] },
    {
      code: 'const a = <p>{busy ? "Saving…" : t("save")}</p>;',
      errors: [{ messageId: "literal" }],
    },
    {
      code: 'const a = <button aria-label="Close dialog" />;',
      errors: [{ messageId: "literal" }],
    },
    {
      code: "const a = <Field label={`Notes for ${name}`} />;",
      errors: [{ messageId: "literal" }],
    },
    {
      code: 'const a = <img alt="Plant photo" />;',
      errors: [{ messageId: "literal" }],
    },
  ],
});
