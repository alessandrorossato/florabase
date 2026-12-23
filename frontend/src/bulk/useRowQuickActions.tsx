import { useState, type ReactNode } from "react";

import { useAuth } from "../auth/context";
import { SwipeActions, type SwipeAction } from "../components/SwipeActions";
import { getT } from "../i18n";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { MoveDialog } from "../move/MoveDialog";
import { BulkCareDialog, BulkCareSuccessNotice } from "./BulkCare";
import type { BulkCareApplyResponse, BulkCareRecordReference } from "./careApi";
import type { BulkChoice } from "./useBulkSelection";

const t = getT(mobileNativeCatalog);

function careRecord(choice: BulkChoice): BulkCareRecordReference | null {
  return choice.kind === "plant" || choice.kind === "plant_group"
    ? { kind: choice.kind, id: choice.id }
    : null;
}

/**
 * MOBILE-NATIVE-001: the swipe actions of a directory's rows. They open the same dialogs as
 * "Select records", for one record.
 */
export function useRowQuickActions({
  selecting,
  onMoved,
}: {
  /** While records are being selected a row belongs to the selection. */
  selecting: boolean;
  onMoved: () => void;
}): { rowActions: (choice: BulkChoice) => ReactNode; dialogs: ReactNode } {
  const { state } = useAuth();
  const [task, setTask] = useState<{
    kind: "care" | "move";
    choice: BulkChoice;
  } | null>(null);
  const [careResult, setCareResult] = useState<BulkCareApplyResponse | null>(
    null,
  );
  const canWrite =
    state.status === "authenticated" && !state.session.demo_readonly;
  const start = (kind: "care" | "move", choice: BulkChoice) => () => {
    setCareResult(null);
    setTask({ kind, choice });
  };
  const close = () => {
    setTask(null);
  };
  const care = task?.kind === "care" ? careRecord(task.choice) : null;
  return {
    rowActions: (choice) => {
      if (!canWrite || selecting || !choice.eligible) return null;
      const actions: SwipeAction[] = [
        ...(careRecord(choice)
          ? [
              {
                label: t("rowActions.logCare"),
                icon: "journal" as const,
                onSelect: start("care", choice),
              },
            ]
          : []),
        {
          label: t("rowActions.move"),
          icon: "pin",
          onSelect: start("move", choice),
        },
      ];
      return <SwipeActions label={choice.label} actions={actions} />;
    },
    dialogs: (
      <>
        {careResult && (
          <BulkCareSuccessNotice
            result={careResult}
            onDismiss={() => {
              setCareResult(null);
            }}
          />
        )}
        {care && (
          <BulkCareDialog
            targets={{ mode: "records", records: [care] }}
            onClose={close}
            onSuccess={(result) => {
              close();
              setCareResult(result);
            }}
          />
        )}
        {task?.kind === "move" && (
          <MoveDialog
            targets={[{ kind: task.choice.kind, id: task.choice.id }]}
            onCancel={close}
            onDone={(result) => {
              close();
              if (result) onMoved();
            }}
          />
        )}
      </>
    ),
  };
}
