/**
 * I18N-001 guard: user-visible text in JSX must come from a message catalog (see
 * docs/develop/i18n.md). Reports JSX text and string literals with letters in JSX children and in
 * user-visible props, including expressions inside template literals and object literal properties
 * with UI keys (`label`, `title`, `help`, …). Strings without letters (punctuation, symbols, `{" "}`) and the allowlist
 * below (units, botanical rank markers, product and data-source names) stay literal.
 */

/** Exact strings, after trimming, that may stay literal. */
export const ALLOWED_LITERALS = new Set([
  // botanical rank markers and hybrid sign used when formatting scientific names
  "subsp.",
  "var.",
  "f.",
  "cv.",
  "sp.",
  "spp.",
  "agg.",
  "aff.",
  "cf.",
  "nothosubsp.",
  "nothovar.",
  "s.l.",
  "s.str.",
  "×",
  "x",
  // units and symbols
  "cm",
  "mm",
  "m",
  "km",
  "g",
  "kg",
  "mg",
  "ml",
  "l",
  "%",
  "°C",
  "°F",
  "h",
  "min",
  "s",
  // names that are not translated
  "Florabase",
  "GBIF",
  "WFO",
  "WCVP",
  "POWO",
  "IPNI",
  "CLDR",
  "Natural Earth",
  "OpenStreetMap",
  "CSV",
  "XLSX",
  "ZIP",
  "JSON",
  "QR",
  "APK",
  "PWA",
  "ID",
  "OK",
  "CC0",
  "EUR",
]);

/** Elements whose text is code or data, not copy. */
const LITERAL_ELEMENTS = new Set([
  "code",
  "pre",
  "kbd",
  "samp",
  "style",
  "script",
]);

const UI_PROP =
  /^(aria-(label|description|placeholder|roledescription|valuetext)|title|alt|placeholder|label|description|help|hint|heading|caption|summary|tooltip|message|legend|text|[a-z][A-Za-z]*(Label|Title|Text|Message|Description|Placeholder|Hint|Heading|Caption|Summary|Tooltip))$/;

function isCopy(value) {
  const text = value.trim();
  // A bare example URL (placeholders) is not copy.
  if (/^https?:\/\/\S+$/.test(text)) return false;
  return /\p{L}/u.test(text) && !ALLOWED_LITERALS.has(text);
}

function elementName(node) {
  const name = node.openingElement.name;
  if (name.type === "JSXIdentifier") return name.name;
  return "";
}

function insideLiteralElement(node) {
  for (let parent = node.parent; parent; parent = parent.parent)
    if (
      parent.type === "JSXElement" &&
      LITERAL_ELEMENTS.has(elementName(parent))
    )
      return true;
  return false;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow hard-coded user-visible strings in JSX (I18N-001)",
    },
    schema: [],
    messages: {
      literal:
        'User-visible text must come from a message catalog (t("…")). See docs/develop/i18n.md.',
    },
  },
  create(context) {
    const checkExpression = (node) => {
      if (!node) return;
      switch (node.type) {
        case "Literal":
          if (typeof node.value === "string" && isCopy(node.value))
            context.report({ node, messageId: "literal" });
          break;
        case "TemplateLiteral":
          if (node.quasis.some((quasi) => isCopy(quasi.value.cooked ?? "")))
            context.report({ node, messageId: "literal" });
          else node.expressions.forEach(checkExpression);
          break;
        case "ConditionalExpression":
          checkExpression(node.consequent);
          checkExpression(node.alternate);
          break;
        case "LogicalExpression":
          checkExpression(node.left);
          checkExpression(node.right);
          break;
        case "BinaryExpression":
          if (node.operator === "+") {
            checkExpression(node.left);
            checkExpression(node.right);
          }
          break;
        default:
          break;
      }
    };
    return {
      JSXText(node) {
        if (isCopy(node.value) && !insideLiteralElement(node))
          context.report({ node, messageId: "literal" });
      },
      "JSXElement > JSXExpressionContainer, JSXFragment > JSXExpressionContainer"(
        node,
      ) {
        if (!insideLiteralElement(node)) checkExpression(node.expression);
      },
      JSXAttribute(node) {
        const name =
          node.name.type === "JSXNamespacedName"
            ? node.name.name.name
            : node.name.name;
        if (!UI_PROP.test(name) || !node.value || insideLiteralElement(node))
          return;
        if (node.value.type === "Literal") checkExpression(node.value);
        else if (node.value.type === "JSXExpressionContainer")
          checkExpression(node.value.expression);
      },
      // Object literals that describe UI (`{ label: "…" }`, breadcrumbs, key facts, options).
      Property(node) {
        if (node.kind !== "init" || node.computed) return;
        const key =
          node.key.type === "Identifier"
            ? node.key.name
            : typeof node.key.value === "string"
              ? node.key.value
              : "";
        if (UI_PROP.test(key)) checkExpression(node.value);
      },
    };
  },
};
