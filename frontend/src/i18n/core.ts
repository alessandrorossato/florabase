import {
  createIntl,
  createIntlCache,
  type IntlShape,
  type MessageFormatElement,
  type PrimitiveType,
} from "react-intl";
import { isLiteralElement } from "@formatjs/icu-messageformat-parser";
import type { ReactNode } from "react";

import { activeLocale } from "./locale";

/**
 * A catalog JSON as TypeScript sees it (message text by key). At build time the Vite plugin
 * `florabase-i18n-catalogs` replaces each message with its precompiled ICU AST.
 */
export type CatalogSource = Readonly<Record<string, string>>;

export interface Catalog<Keys extends string> {
  readonly namespace: string;
  readonly messages: Readonly<Record<Keys, readonly MessageFormatElement[]>>;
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

function onError(error: Error): void {
  // An English catalog message that fails to format is a bug: fail loudly outside production.
  if (import.meta.env.PROD) console.error(error);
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
    messages: source as unknown as Catalog<
      Extract<keyof Source, string>
    >["messages"],
  };
}

function literalText(
  message: readonly MessageFormatElement[],
): string | undefined {
  // A message made of one literal needs no formatter.
  const [only] = message;
  return message.length === 1 && isLiteralElement(only)
    ? only.value
    : undefined;
}

/** Returns the translate function for one catalog. Safe at module scope and outside React. */
export function getT<Keys extends string>(
  catalog: Catalog<Keys>,
): Translate<Keys> {
  const descriptor = (key: Keys) => ({
    id: `${catalog.namespace}.${key}`,
    defaultMessage: catalog.messages[key] as MessageFormatElement[],
  });
  const translate = ((key: Keys, values?: MessageValues): string => {
    const message = catalog.messages[key];
    if (values === undefined) {
      const text = literalText(message);
      if (text !== undefined) return text;
    }
    return appIntl().formatMessage(descriptor(key), values);
  }) as Translate<Keys>;
  translate.rich = (key, values) =>
    appIntl().formatMessage(
      descriptor(key),
      values as Record<string, PrimitiveType | ReactNode>,
    );
  return translate;
}
