import type { MouseEvent } from "react";

import { Icon } from "../components/Icon";
import { useOutboxWaitingCount } from "../field-capture/outbox/context";
import { useServerCapability } from "../mobile/capabilities";
import {
  getRecordChoices,
  type RecordChoice,
  type RecordChoiceId,
} from "./choices";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";
import "./record.css";

const t = getT(recordCatalog);

export function RecordChoiceGrid({
  choices,
  disabled = false,
  compact = false,
  ariaLabel,
  onSelect,
}: {
  /** Optional filtered/ordered subset; defaults to all visible choices. */
  choices?: readonly RecordChoice[];
  disabled?: boolean;
  compact?: boolean;
  ariaLabel?: string;
  onSelect?: (
    choice: RecordChoice,
    event: MouseEvent<HTMLAnchorElement>,
  ) => void;
}) {
  const hasFieldCapture = useServerCapability("field-capture");
  const waitingCount = useOutboxWaitingCount();
  const list = (choices ?? getRecordChoices()).filter(
    (choice) => hasFieldCapture || !choice.requiresFieldCapture,
  );

  return (
    <ul
      className={`record-grid${compact ? " record-grid--compact" : ""}`}
      aria-label={ariaLabel ?? t("page.allChoices")}
    >
      {list.map((choice) => (
        <li key={choice.id} className="record-grid__item">
          {disabled ? (
            <button
              type="button"
              className="record-tile"
              disabled
              aria-disabled="true"
            >
              <span className="record-tile__icon" aria-hidden="true">
                <Icon name={choice.icon} />
              </span>
              <span className="record-tile__body">
                <span className="record-tile__label">{choice.label}</span>
                {!compact && (
                  <span className="record-tile__desc">
                    {choice.description}
                  </span>
                )}
              </span>
            </button>
          ) : (
            <a
              href={choice.href}
              className="record-tile"
              data-choice-id={choice.id satisfies RecordChoiceId}
              onClick={(event) => {
                onSelect?.(choice, event);
              }}
            >
              <span className="record-tile__icon" aria-hidden="true">
                <Icon name={choice.icon} />
              </span>
              <span className="record-tile__body">
                <span className="record-tile__label">
                  {choice.label}
                  {choice.id === "wild-capture" && waitingCount > 0 && (
                    <span className="wb-outbox-badge">{waitingCount}</span>
                  )}
                </span>
                {!compact && (
                  <span className="record-tile__desc">
                    {choice.description}
                  </span>
                )}
              </span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
