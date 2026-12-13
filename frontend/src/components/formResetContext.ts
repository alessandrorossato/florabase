import { createContext } from "react";

/**
 * Changes when an enclosing FormSections switches records or resets a new-record draft,
 * allowing inputs with internal draft/search state to reset without remounting the form.
 */
export const FormResetContext = createContext<string | undefined>(undefined);
