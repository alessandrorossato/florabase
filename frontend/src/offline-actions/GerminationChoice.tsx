import { formatPartialDate } from "../events/eventData";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type { GerminationAddAction } from "./api";
import { dayOf } from "./describe";

const t = getT(offlineActionsCatalog);

/** Both numbers of one day. They may be the same count written twice, so nobody adds them unasked. */
export function GerminationNumbers({
  action,
  existingCount,
}: {
  action: GerminationAddAction;
  existingCount: number | null;
}) {
  const date = formatPartialDate(dayOf(action.observed_on));
  const mine = action.newly_germinated_count;
  return (
    <p>
      {existingCount === null
        ? t("germination.onlyMine", { date, mine })
        : t("germination.both", {
            date,
            server: existingCount,
            mine,
            together: existingCount + mine,
          })}
    </p>
  );
}

export function GerminationChoiceButtons({
  existingCount,
  busy,
  inDialog = false,
  onAdd,
  onKeep,
}: {
  existingCount: number | null;
  busy: boolean;
  /** A dialog has its main button last. */
  inDialog?: boolean;
  onAdd: () => void;
  onKeep: () => void;
}) {
  const add = (
    <button
      type="button"
      className="button button--primary"
      disabled={busy}
      onClick={onAdd}
    >
      {t(existingCount === null ? "germination.addMine" : "germination.add")}
    </button>
  );
  return (
    <>
      {!inDialog && add}
      <button
        type="button"
        className="button button--secondary"
        disabled={busy}
        onClick={onKeep}
      >
        {t(existingCount === null ? "card.leaveIt" : "germination.keep")}
      </button>
      {inDialog && add}
    </>
  );
}
