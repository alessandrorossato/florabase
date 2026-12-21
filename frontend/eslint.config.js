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
      // UI-POLISH-009 (A6): use ConfirmDialog / useUnsavedChangesGuard instead of native dialogs.
      "no-restricted-globals": [
        "error",
        {
          name: "confirm",
          message:
            "Use ConfirmDialog or useUnsavedChangesGuard instead of native confirm().",
        },
        {
          name: "alert",
          message:
            "Use inline notices or TaskDialog instead of native alert().",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "window",
          property: "confirm",
          message:
            "Use ConfirmDialog or useUnsavedChangesGuard instead of window.confirm().",
        },
        {
          object: "globalThis",
          property: "confirm",
          message:
            "Use ConfirmDialog or useUnsavedChangesGuard instead of globalThis.confirm().",
        },
        {
          object: "window",
          property: "alert",
          message:
            "Use inline notices or TaskDialog instead of window.alert().",
        },
        {
          object: "globalThis",
          property: "alert",
          message:
            "Use inline notices or TaskDialog instead of globalThis.alert().",
        },
      ],
    },
  },
  {
    // FORM-VALIDATION-001: one form contract (docs/develop/ui-contract.md, "Forms").
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      // The shared tab bar.
      "src/components/detail/RecordTabs.tsx",
      // Until the identity editor moves to the form contract.
      "src/components/FormSections.tsx",
      "src/components/FormSections.test.tsx",
      "src/botanical-identities/BotanicalIdentityScreen.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: 'Property[key.name="match"] > Literal[regex]',
          message:
            "Do not find a field by the words of an error message. Use formErrorsFrom() with an error spec and Field.",
        },
        {
          selector:
            'JSXAttribute[name.name="role"] > Literal[value="tablist"]',
          message:
            "Use RecordTabs for record tabs. Forms show all sections on one page with FormSection.",
        },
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
