import stylelint from "stylelint";

const ruleName = "florabase/no-literal-var-fallback";
const messages = stylelint.utils.ruleMessages(ruleName, {
  rejected: (fallback) =>
    `Unexpected literal fallback "${fallback}". Use a semantic token, or fall back to another var(--token).`,
});

/**
 * Extract the fallback text of every var() whose fallback is not itself a
 * single var(--token) reference. Literal lengths and colours are rejected;
 * `var(--a, var(--b))` is allowed because both sides stay semantic.
 */
export function literalVarFallbacks(value) {
  const fallbacks = [];
  let index = 0;
  while (index < value.length) {
    const start = value.indexOf("var(", index);
    if (start === -1) break;
    let depth = 0;
    let cursor = start + "var(".length;
    for (; cursor < value.length; cursor += 1) {
      if (value[cursor] === "(") depth += 1;
      else if (value[cursor] === ")") {
        if (depth === 0) break;
        depth -= 1;
      }
    }
    const inner = value.slice(start + "var(".length, cursor);
    let nested = 0;
    let comma = -1;
    for (let position = 0; position < inner.length; position += 1) {
      if (inner[position] === "(") nested += 1;
      else if (inner[position] === ")") nested -= 1;
      else if (inner[position] === "," && nested === 0) {
        comma = position;
        break;
      }
    }
    if (comma !== -1) {
      const fallback = inner.slice(comma + 1).trim();
      if (!/^var\(--[a-z0-9-]+\)$/i.test(fallback)) fallbacks.push(fallback);
    }
    index = cursor + 1;
  }
  return fallbacks;
}

const rule = (primary) => (root, result) => {
  const validOptions = stylelint.utils.validateOptions(result, ruleName, {
    actual: primary,
  });
  if (!validOptions) return;
  root.walkDecls((declaration) => {
    for (const fallback of literalVarFallbacks(declaration.value)) {
      stylelint.utils.report({
        message: messages.rejected(fallback),
        node: declaration,
        result,
        ruleName,
        word: fallback,
      });
    }
  });
};

export default {
  plugins: [stylelint.createPlugin(ruleName, rule)],
  ignoreFiles: ["src/styles/tokens.css"],
  rules: {
    // Colour literals must come from semantic tokens.
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": ["rgb", "rgba", "hsl", "hsla"],
    // A declaration may not win by force; fix the cascade instead.
    "declaration-no-important": true,
    // Layering is owned by tokens.css.
    "declaration-property-value-allowed-list": {
      "z-index": ["/^var\\(--z-[a-z0-9-]+\\)$/"],
    },
    [ruleName]: true,
  },
};
