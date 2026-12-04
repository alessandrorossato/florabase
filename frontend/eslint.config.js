import eslint from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

import noLiteralUiString from "./eslint-rules/no-literal-ui-string.js";

export default tseslint.config(
  { ignores: ["dist", ".pnpm-store", "src/api/schema.d.ts"] },
  { ...eslint.configs.recommended, files: ["**/*.js"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.strictTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
  {
    // I18N-001: user-visible text comes from message catalogs (docs/develop/i18n.md).
    files: ["src/**/*.tsx"],
    ignores: [
      "src/**/*.test.tsx",
      "src/test/**",
      // Development-only surfaces stay literal.
      "src/ui-lab/**",
      "src/ui-pages/ScaffoldDirectoryExample/**",
      "src/ui-pages/ScheduleUxPrototype/**",
    ],
    plugins: {
      florabase: { rules: { "no-literal-ui-string": noLiteralUiString } },
    },
    rules: { "florabase/no-literal-ui-string": "error" },
  },
);
