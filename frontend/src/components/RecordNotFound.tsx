import type { Ref } from "react";

import type { SearchKind } from "../collection/searchApi";
import { getT } from "../i18n";
import { shellA11yCatalog } from "../i18n/catalogs/shellA11y";
import { ActionLink } from "./Action";

const t = getT(shellA11yCatalog);

export type MissingRecordKind =
  SearchKind | "vegetative_lot" | "propagation_attempt";

/**
 * A detail route whose record answered 404 (SHELL-A11Y-001 UX-30), for example a QR label of a
 * deleted plant: says so, and leads back to the directory and to the collection search.
 */
export function RecordNotFound({
  kind,
  directoryHref,
  directoryLabel,
  headingRef,
  titleId = "record-not-found-title",
}: {
  kind: MissingRecordKind;
  directoryHref: string;
  directoryLabel: string;
  /** The page's detail heading, for pages that focus it when the record settles. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The heading id, when the page frame already names it in aria-labelledby. */
  titleId?: string;
}) {
  const searchKind =
    kind === "vegetative_lot" || kind === "propagation_attempt" ? null : kind;
  return (
    <section className="empty-state record-not-found" aria-labelledby={titleId}>
      <h1 id={titleId} ref={headingRef} tabIndex={-1}>
        {t("recordNotFound.title", { kind })}
      </h1>
      <p>{t("recordNotFound.message", { kind })}</p>
      <p className="actions">
        <ActionLink icon="back" variant="secondary" href={directoryHref}>
          {t("recordNotFound.backTo", { directory: directoryLabel })}
        </ActionLink>
        <ActionLink
          variant="secondary"
          icon="search"
          href={searchKind ? `#/dashboard?kind=${searchKind}` : "#/dashboard"}
        >
          {t("recordNotFound.searchCollection")}
        </ActionLink>
      </p>
    </section>
  );
}
