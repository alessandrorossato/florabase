import type { OutboxContextValue } from "../field-capture/outbox/context";
import type { MoveKind } from "../move/api";
import { newActionEntry } from "../offline-actions/save";

/** The queue of a phone on which one record waits to be moved to the Greenhouse. */
export function outboxWithWaitingMove(
  kind: MoveKind,
  id: string,
): OutboxContextValue {
  const scope = { serverUrl: "http://server.test", userId: "ann" };
  const entry = newActionEntry(
    scope,
    {
      key: "waiting-move",
      label: "One item",
      destinationLabel: "Greenhouse",
      action: {
        type: "move",
        targets: [{ kind, id, seen_location_id: null }],
        to_location_id: "greenhouse",
        occurred_on: { precision: "day", year: 2026, month: 12, day: 20 },
        reason: null,
      },
    },
    Date.now(),
  );
  return { scope, entries: [entry] } as unknown as OutboxContextValue;
}
