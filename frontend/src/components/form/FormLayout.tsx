import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import { FormResetContext } from "../formResetContext";
import { FormContext, type FormFieldState } from "./formContext";
import { isWithin, type FormError } from "./formErrors";
import { useKeyboardInset } from "./useKeyboardInset";
import "./form.css";

const t = getT(componentsCatalog);
const noErrors: FormError[] = [];
const focusable =
  "input:not([type='hidden']), select, textarea, button, [tabindex='0']";

/** The mounted field that owns a path: the path itself, or the nearest group around it. */
function ownerOf(path: string | null, fields: ReadonlyMap<string, string>) {
  let key = path;
  while (key !== null) {
    if (fields.has(key)) return key;
    const cut = key.lastIndexOf(".");
    key = cut < 0 ? null : key.slice(0, cut);
  }
  return null;
}

function focusField(root: HTMLElement, keys: ReadonlySet<string>): boolean {
  // Page order, not the order in which the errors were found.
  for (const field of root.querySelectorAll<HTMLElement>("[data-field]")) {
    if (!keys.has(field.dataset.field ?? "")) continue;
    const controls = [...field.querySelectorAll<HTMLElement>(focusable)].filter(
      (control) => !control.matches(":disabled"),
    );
    const target =
      controls.find((control) => control.matches("[aria-invalid='true']")) ??
      controls.at(0);
    if (!target) continue;
    for (
      let details = target.closest("details");
      details;
      details = details.parentElement?.closest("details") ?? null
    )
      details.open = true;
    target.focus();
    // Bring the message below the control into view too.
    if (typeof field.scrollIntoView === "function")
      field.scrollIntoView({ block: "nearest" });
    return true;
  }
  return false;
}

export function FormSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const headingId = `${useId()}-heading`;
  return (
    <section
      className="form-layout__section"
      data-form-section={id}
      aria-labelledby={headingId}
    >
      <h3 id={headingId}>{title}</h3>
      {description && (
        <p className="field-help form-layout__description">{description}</p>
      )}
      {children}
    </section>
  );
}

/**
 * The one form contract: every error next to its field, a summary from two errors up, focus on
 * the first invalid field and one action bar. The screen owns values, checks and the request.
 */
export function FormLayout({
  errors = noErrors,
  onSubmit,
  pending = false,
  submit,
  cancel,
  header,
  children,
  className,
  resetKey,
  formRef,
  ...rest
}: Omit<
  ComponentPropsWithoutRef<"form">,
  "onSubmit" | "onChange" | "noValidate"
> & {
  errors?: FormError[];
  onSubmit: (event: SyntheticEvent<HTMLFormElement, SubmitEvent>) => void;
  pending?: boolean;
  submit: ReactNode;
  cancel?: ReactNode;
  /** Breadcrumbs, title and notices above the error summary. */
  header?: ReactNode;
  /** Changes when the form switches record or starts a new draft, without a remount. */
  resetKey?: string;
  formRef?: RefObject<HTMLFormElement | null>;
}) {
  const ownRef = useRef<HTMLFormElement>(null);
  const root = formRef ?? ownRef;
  const summary = useRef<HTMLDivElement>(null);
  const keyboardInset = useKeyboardInset();
  const [fields, setFields] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  const [seenErrors, setSeenErrors] = useState(errors);
  if (seenErrors !== errors) {
    setSeenErrors(errors);
    setCleared(new Set());
  }

  const { byField, unowned } = useMemo(() => {
    const owned = new Map<string, string[]>();
    const rest: string[] = [];
    for (const { field, message } of errors) {
      const owner = ownerOf(field, fields);
      if (owner === null) {
        if (!rest.includes(message)) rest.push(message);
      } else if (!cleared.has(owner)) {
        const messages = owned.get(owner) ?? [];
        if (!messages.includes(message)) messages.push(message);
        owned.set(owner, messages);
      }
    }
    return { byField: owned, unowned: rest };
  }, [errors, fields, cleared]);

  const register = useCallback(
    (key: string, label: string) => {
      // A field revealed later joins at its place on the page, which is the summary's order.
      const page = [
        ...(root.current?.querySelectorAll<HTMLElement>("[data-field]") ?? []),
      ].map((element) => element.dataset.field ?? "");
      setFields((current) => {
        const next = new Map(current).set(key, label);
        return page.length
          ? new Map(
              [...next].sort(([a], [b]) => page.indexOf(a) - page.indexOf(b)),
            )
          : next;
      });
      return () => {
        setFields((current) => {
          const next = new Map(current);
          next.delete(key);
          return next;
        });
      };
    },
    [root],
  );
  const clear = useCallback((key: string) => {
    setCleared((current) => {
      const next = new Set(current);
      const parts = key.split(".");
      for (let length = parts.length; length > 0; length -= 1)
        next.add(parts.slice(0, length).join("."));
      return next;
    });
  }, []);
  const state = useMemo<FormFieldState>(
    () => ({
      messagesFor: (key) => byField.get(key) ?? [],
      register,
      clear,
    }),
    [byField, register, clear],
  );

  // Once per failed attempt, and only when the controls are enabled again.
  const focused = useRef<FormError[]>(noErrors);
  useEffect(() => {
    if (pending || focused.current === errors) return;
    // Fields shown together with their errors: wait until they have registered.
    const shown = root.current?.querySelectorAll<HTMLElement>("[data-field]");
    if ([...(shown ?? [])].some((el) => !fields.has(el.dataset.field ?? "")))
      return;
    focused.current = errors;
    if (!errors.length || !root.current) return;
    if (!focusField(root.current, new Set(byField.keys())))
      summary.current?.focus();
  }, [errors, pending, byField, fields, root]);

  const invalid = [...fields].filter(([key]) => byField.has(key));
  return (
    <FormContext.Provider value={state}>
      <FormResetContext.Provider value={resetKey}>
        <form
          {...rest}
          ref={root}
          className={["form-layout", className].filter(Boolean).join(" ")}
          noValidate
          aria-busy={pending || undefined}
          onSubmit={onSubmit}
          onChange={(event) => {
            // Groups clear together with the control inside them.
            const key = (event.target as Element).closest<HTMLElement>(
              "[data-field]",
            )?.dataset.field;
            if (
              key !== undefined &&
              [...byField.keys()].some((error) => isWithin(key, error))
            )
              clear(key);
          }}
        >
          <div className="form-layout__body">
            {header}
            {(unowned.length > 0 || invalid.length > 1) && (
              <div
                className="notice notice--error form-layout__summary"
                role="alert"
                tabIndex={-1}
                ref={summary}
              >
                {unowned.map((message) => (
                  <p key={message}>{message}</p>
                ))}
                {invalid.length > 1 && (
                  <>
                    <p>
                      {t("form.fieldsNeedAttention", { count: invalid.length })}
                    </p>
                    <ul>
                      {invalid.map(([key, label]) => (
                        <li key={key}>
                          <button
                            type="button"
                            className="form-layout__summary-link"
                            onClick={() => {
                              if (root.current)
                                focusField(root.current, new Set([key]));
                            }}
                          >
                            {label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {children}
          </div>
          <div
            className="form-layout__actions"
            style={
              keyboardInset
                ? { insetBlockEnd: `${String(keyboardInset)}px` }
                : undefined
            }
          >
            <div className="form-layout__cancel">{cancel}</div>
            <div className="form-layout__submit">{submit}</div>
          </div>
        </form>
      </FormResetContext.Provider>
    </FormContext.Provider>
  );
}
