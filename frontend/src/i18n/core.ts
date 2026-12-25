import {
  createIntl,
  createIntlCache,
  ReactIntlErrorCode,
  type IntlShape,
  type MessageFormatElement,
  type PrimitiveType,
} from "react-intl";
import type { ReactNode } from "react";

import { activeLocale } from "./locale";

/**
 * A catalog JSON as TypeScript sees it (message text by key). At build time the Vite plugin
 * `florabase-i18n-catalogs` replaces each message with its precompiled ICU AST.
 */
export type CatalogSource = Readonly<Record<string, string>>;

export interface Catalog<Keys extends string> {
  readonly namespace: string;
  /** Plain text as a string; messages with arguments or tags as a precompiled ICU AST. */
  readonly messages: Readonly<
    Record<Keys, string | readonly MessageFormatElement[]>
  >;
}

export type MessageValues = Readonly<Record<string, PrimitiveType>>;
export type RichMessageValues = Readonly<
  Record<
    string,
    PrimitiveType | ReactNode | ((chunks: ReactNode[]) => ReactNode)
  >
>;

export interface Translate<Keys extends string> {
  (key: Keys, values?: MessageValues): string;
  /** Formats a message that embeds React elements (`<link>…</link>` tags or node values). */
  rich: (key: Keys, values: RichMessageValues) => ReactNode;
}

const cache = createIntlCache();
let intl: IntlShape | undefined;

function onError(error: Error & { code?: unknown }): void {
  // An English catalog message that fails to format is a bug: fail loudly outside production. A
  // missing one also fails the tests, but it must not take a whole page down for whoever tries the
  // development version: the message shows its key instead.
  const missing =
    error.code === ReactIntlErrorCode.MISSING_TRANSLATION &&
    import.meta.env.MODE !== "test";
  if (import.meta.env.PROD || missing) console.error(error);
  else throw error;
}

/** The app-wide formatter. `I18nProvider` exposes the same instance to react-intl components. */
export function appIntl(): IntlShape {
  intl ??= createIntl(
    {
      locale: activeLocale(),
      defaultLocale: activeLocale(),
      messages: {},
      onError,
    },
    cache,
  );
  return intl;
}

export function defineCatalog<Source extends CatalogSource>(
  namespace: string,
  source: Source,
): Catalog<Extract<keyof Source, string>> {
  return {
    namespace,
    messages: source,
  };
}

/** Returns the translate function for one catalog. Safe at module scope and outside React. */
export function getT<Keys extends string>(
  catalog: Catalog<Keys>,
): Translate<Keys> {
  const format = (key: Keys, values?: Readonly<Record<string, unknown>>) => {
    const message = catalog.messages[key];
    // Plain text needs no formatter (and never takes values).
    if (typeof message === "string") return message;
    return appIntl().formatMessage(
      {
        id: `${catalog.namespace}.${key}`,
        defaultMessage: message as MessageFormatElement[],
      },
      values as Record<string, PrimitiveType | ReactNode> | undefined,
    );
  };
  const translate = ((key: Keys, values?: MessageValues): string =>
    format(key, values) as string) as Translate<Keys>;
  translate.rich = (key, values) => format(key, values);
  return translate;
}
