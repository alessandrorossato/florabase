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
    'const a = <Row aria-label={`${open ? t("collapse") : t("expand")} ${name}`} />;',
    'const a = <Picker help={t("plants.help")} />;',
    'const crumbs = [{ label: t("plants.edit"), to: "/plants" }];',
    'const option = { value: "active", label: t("active") };',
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
    {
      code: 'const a = <Row aria-label={`${open ? "Collapse" : "Expand"} ${name}`} />;',
      errors: [{ messageId: "literal" }, { messageId: "literal" }],
    },
    {
      code: 'const a = <Picker help="Optional. Choose the sowing." />;',
      errors: [{ messageId: "literal" }],
    },
    {
      code: 'const crumbs = [{ label: "Edit seed lot", to: "/seed-lots" }];',
      errors: [{ messageId: "literal" }],
    },
    {
      code: 'const facts = [{ "title": length === 1 ? "sowing" : "sowings" }];',
      errors: [{ messageId: "literal" }, { messageId: "literal" }],
    },
  ],
});
