import {
  useContext,
  useId,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { FieldHelp } from "../ContextualHelp";
import { FieldLabel } from "../FieldLabel";
import { Icon } from "../Icon";
import { describedBy } from "../aria";
import { GroupErrorContext, useFieldError } from "./formContext";
import "./form.css";

/** Spread on the one input, select or textarea a Field wraps. */
export interface FieldControl {
  id: string;
  name: string;
  required?: true;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

export function FieldError({
  id,
  messages,
}: {
  id: string;
  messages: string[];
}) {
  if (!messages.length) return null;
  return (
    <span className="field-error" id={id}>
      <Icon name="warning" />
      <span>{messages.join(" ")}</span>
    </span>
  );
}

/** Label, required mark, help and error of one control. */
export function Field({
  name,
  label,
  context,
  hideLabel = false,
  help,
  required = false,
  id: givenId,
  className,
  children,
}: {
  /** Form key: the path of the value in the request, such as "quantity.value". */
  name: string;
  label: string;
  /** Told only to assistive technology and the summary, such as the line number. */
  context?: string;
  /** Keeps the label for assistive technology only, where the section title says the same. */
  hideLabel?: boolean;
  help?: ReactNode;
  required?: boolean;
  id?: string;
  className?: string;
  children: (control: FieldControl) => ReactNode;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const helpId = `${id}-help`;
  const error = useFieldError(name, context ? `${label} ${context}` : label);
  const invalid = error.describedBy !== undefined;
  return (
    <div
      className={["field", className].filter(Boolean).join(" ")}
      data-field={name}
    >
      <FieldLabel
        htmlFor={id}
        required={required}
        className={hideLabel ? "sr-only" : undefined}
      >
        {label}
        {context && <span className="sr-only"> {context}</span>}
      </FieldLabel>
      {children({
        id,
        name,
        required: required || undefined,
        "aria-invalid": invalid || undefined,
        "aria-describedby": describedBy(
          help ? helpId : null,
          error.describedBy,
        ),
      })}
      {help && <FieldHelp id={helpId}>{help}</FieldHelp>}
      <FieldError id={error.errorId} messages={error.messages} />
    </div>
  );
}

/** Several controls that answer one question, with one error line for rules that span them. */
export function FieldGroup({
  name,
  label,
  hideLabel = false,
  help,
  required = false,
  className,
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<"fieldset">, "name"> & {
  name: string;
  label: string;
  hideLabel?: boolean;
  help?: ReactNode;
  required?: boolean;
}) {
  const helpId = `${useId()}-help`;
  const error = useFieldError(name, label);
  return (
    <fieldset
      {...rest}
      className={["field-group", className].filter(Boolean).join(" ")}
      data-field={name}
      aria-describedby={describedBy(help ? helpId : null, error.describedBy)}
    >
      <FieldLabel
        as="legend"
        required={required}
        className={hideLabel ? "sr-only" : undefined}
      >
        {label}
      </FieldLabel>
      <GroupErrorContext.Provider value={error.describedBy}>
        {children}
      </GroupErrorContext.Provider>
      {help && <FieldHelp id={helpId}>{help}</FieldHelp>}
      <FieldError id={error.errorId} messages={error.messages} />
    </fieldset>
  );
}

/** A control of a FieldGroup that shows no error of its own: the group explains for all. */
export function GroupControl({
  children,
}: {
  children: (
    control: Pick<FieldControl, "aria-invalid" | "aria-describedby">,
  ) => ReactNode;
}) {
  const errorId = useContext(GroupErrorContext);
  return children({
    "aria-invalid": errorId !== undefined || undefined,
    "aria-describedby": errorId,
  });
}
