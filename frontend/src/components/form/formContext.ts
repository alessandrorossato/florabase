import { createContext, useContext, useId, useLayoutEffect } from "react";

export interface FormFieldState {
  /** Messages the form resolved to this key. */
  messagesFor: (key: string) => string[];
  register: (key: string, label: string) => () => void;
  /** Drops the messages of a key and of the groups around it. */
  clear: (key: string) => void;
}

export const FormContext = createContext<FormFieldState | null>(null);

/** Error id of an enclosing group whose rule spans its controls, such as minimum and maximum. */
export const GroupErrorContext = createContext<string | undefined>(undefined);

export interface FieldErrorState {
  messages: string[];
  /** Set on the element that shows `messages`. */
  errorId: string;
  /** The id a control must reference, from its own error or its group's. */
  describedBy: string | undefined;
  clear: () => void;
}

/**
 * Connects a control to the enclosing FormLayout. Outside a form, or without a name, it reports
 * no error, so shared controls such as pickers can always call it.
 */
export function useFieldError(
  name: string | undefined,
  label: string,
): FieldErrorState {
  const form = useContext(FormContext);
  const group = useContext(GroupErrorContext);
  const errorId = `${useId()}-error`;
  const register = form?.register;
  useLayoutEffect(
    () => (name === undefined ? undefined : register?.(name, label)),
    [register, name, label],
  );
  const messages = name === undefined ? [] : (form?.messagesFor(name) ?? []);
  return {
    messages,
    errorId,
    describedBy: messages.length ? errorId : group,
    clear: () => {
      if (name !== undefined) form?.clear(name);
    },
  };
}
