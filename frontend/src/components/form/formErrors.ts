import { ApiError } from "../../auth/AuthProvider";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";

const t = getT(componentsCatalog);

/** One problem with a form, whichever side found it. */
export interface FormError {
  /** Form key such as "quantity.value" or "items.1.description"; null when no field owns it. */
  field: string | null;
  message: string;
}

export interface FormErrorSpec {
  /** Payload path prefix to form key, only where the two differ. The longest prefix wins. */
  aliases?: Record<string, string>;
  /** Domain error code to form key, for `detail: { code, message }`. */
  codes?: Record<string, string>;
  /** Wording for a domain error code; the server's sentence is used otherwise. */
  codeMessages?: Record<string, string>;
  /** Wording for "<form key>:<error type>", where the shared sentence is not enough. */
  messages?: Record<string, string>;
  /** Shown for 403, where the server's text would not help. */
  forbidden?: string;
  /** Shown when the failure carries no usable text, and for server failures. */
  fallback: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** True when `key` is `prefix` or a path below it. */
export function isWithin(key: string, prefix: string): boolean {
  return key === prefix || key.startsWith(`${prefix}.`);
}

function formKey(path: string, aliases: Record<string, string> = {}): string {
  const prefix = Object.keys(aliases)
    .filter((candidate) => isWithin(path, candidate))
    .sort((a, b) => b.length - a.length)
    .at(0);
  // An empty alias drops the prefix: "sowing.label" becomes "label".
  return prefix === undefined
    ? path
    : `${aliases[prefix]}${path.slice(prefix.length)}`.replace(/^\./, "");
}

/** The sentence for an error type. Types are part of the API; the English text is not. */
function sentenceFor(item: Record<string, unknown>): string {
  const ctx = isRecord(item.ctx) ? item.ctx : {};
  const limit = (name: string) => {
    const value = ctx[name];
    return typeof value === "number" || typeof value === "string"
      ? String(value)
      : null;
  };
  const type = typeof item.type === "string" ? item.type : "";
  switch (type) {
    case "missing":
    case "string_too_short":
      return t("form.required");
    case "string_too_long": {
      const max = limit("max_length");
      return max ? t("form.tooLongMax", { max }) : t("form.tooLong");
    }
    case "greater_than": {
      const min = limit("gt");
      return min ? t("form.greaterThan", { min }) : t("form.checkValue");
    }
    case "greater_than_equal": {
      const min = limit("ge");
      return min ? t("form.atLeast", { min }) : t("form.checkValue");
    }
    case "less_than": {
      const max = limit("lt");
      return max ? t("form.lessThan", { max }) : t("form.checkValue");
    }
    case "less_than_equal": {
      const max = limit("le");
      return max ? t("form.atMost", { max }) : t("form.checkValue");
    }
    case "value_error":
      // Florabase's own rules: Pydantic adds a fixed prefix to our sentence.
      return typeof item.msg === "string" && item.msg
        ? item.msg.replace(/^Value error, /, "")
        : t("form.checkValue");
    default:
      return t("form.checkValue");
  }
}

/** Every error in a failed request, each with the form key the API named. */
export function formErrorsFrom(
  failure: unknown,
  spec: FormErrorSpec,
): FormError[] {
  const fallback = [{ field: null, message: spec.fallback }];
  if (!(failure instanceof ApiError)) return fallback;
  if (failure.status === 403 && spec.forbidden)
    return [{ field: null, message: spec.forbidden }];
  if (!isRecord(failure.body)) return fallback;
  const detail = failure.body.detail;
  // A server failure speaks for itself only in Florabase's own words, with a code.
  if (failure.status >= 500 && !(isRecord(detail) && detail.code))
    return fallback;
  if (typeof detail === "string" && detail)
    return [{ field: null, message: detail }];
  if (Array.isArray(detail)) {
    const errors = detail.filter(isRecord).map((item): FormError => {
      const loc: unknown[] = Array.isArray(item.loc) ? item.loc : [];
      const path = loc.slice(1).map(String).join(".");
      const field = path ? formKey(path, spec.aliases) : null;
      const type = typeof item.type === "string" ? item.type : "";
      return {
        field,
        message: spec.messages?.[`${field ?? ""}:${type}`] ?? sentenceFor(item),
      };
    });
    return errors.length ? errors : fallback;
  }
  if (isRecord(detail)) {
    const code = typeof detail.code === "string" ? detail.code : "";
    const named =
      typeof detail.field === "string" && detail.field
        ? formKey(detail.field, spec.aliases)
        : null;
    const text =
      typeof detail.message === "string" && detail.message
        ? detail.message
        : spec.fallback;
    return [
      {
        field: named ?? spec.codes?.[code] ?? null,
        message: spec.codeMessages?.[code] ?? text,
      },
    ];
  }
  return fallback;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isControl(element: Element): element is Control {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  );
}

function nativeMessage(control: Control): string {
  const { validity } = control;
  if (validity.customError) return control.validationMessage;
  if (validity.valueMissing) return t("form.required");
  if (validity.tooLong) return t("form.tooLong");
  if (control instanceof HTMLInputElement) {
    if (validity.rangeUnderflow) return t("form.atLeast", { min: control.min });
    if (validity.rangeOverflow) return t("form.atMost", { max: control.max });
    if (validity.badInput) return t("form.enterNumber");
    if (validity.stepMismatch && Number(control.step || "1") === 1)
      return t("form.wholeNumber");
    if (validity.typeMismatch && control.type === "email")
      return t("form.enterEmail");
    if (validity.typeMismatch && control.type === "url")
      return t("form.enterUrl");
    // `inputMode` says which number a text input with a pattern expects.
    if (validity.patternMismatch && control.inputMode === "numeric")
      return t("form.wholeNumber");
    if (validity.patternMismatch && control.inputMode === "decimal")
      return t("form.enterNumber");
  }
  return t("form.checkValue");
}

/**
 * What the browser itself would refuse, in Florabase's words and next to the field. Forms use
 * `noValidate`, so this is the only place native limits and incomplete date drafts are read.
 */
export function nativeErrors(form: HTMLFormElement): FormError[] {
  const seen = new Set<string>();
  return [...form.elements].flatMap((element) => {
    if (!isControl(element) || !element.willValidate) return [];
    // The API refuses blank text in a required field; the browser accepts spaces.
    const blank =
      element.required &&
      !(element instanceof HTMLSelectElement) &&
      element.value.trim() === "";
    if (element.validity.valid && !blank) return [];
    const field =
      element.closest<HTMLElement>("[data-field]")?.dataset.field ?? null;
    if (field !== null) {
      if (seen.has(field)) return [];
      seen.add(field);
    }
    return [
      {
        field,
        message: blank ? t("form.required") : nativeMessage(element),
      },
    ];
  });
}

/** Client rules first, then native limits on fields that have no error yet. */
export function collectErrors(
  form: HTMLFormElement,
  own: FormError[] = [],
): FormError[] {
  const taken = new Set(own.map(({ field }) => field));
  return [
    ...own,
    ...nativeErrors(form).filter(
      ({ field }) => field === null || !taken.has(field),
    ),
  ];
}
