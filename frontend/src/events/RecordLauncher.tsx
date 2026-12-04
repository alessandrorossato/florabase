import { useState } from "react";
import { OverflowMenu } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { ScheduleTargetPicker } from "../schedule/ScheduleTargetPicker";
import { recordWorkflows } from "./recordWorkflows";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
const t = getT(eventsCatalog);

type NotebookTarget = "plant" | "plant_group";
export function RecordLauncher() {
  const [task, setTask] = useState<"journal" | "germination" | null>(null);
  const [kind, setKind] = useState<NotebookTarget>("plant");
  const [targetId, setTargetId] = useState("");
  const targetKind = task === "germination" ? "sowing" : kind;
  const title =
    task === "germination"
      ? t("recordLauncher.recordGermination")
      : t("recordLauncher.recordAJournalEntry");
  const targetHref =
    task === "germination"
      ? `#/sowings/${targetId}?tab=germination`
      : `#/${kind === "plant" ? "plants" : "plant-groups"}/${targetId}?tab=events`;
  function choose(next: "journal" | "germination") {
    setTargetId("");
    setTask(next);
  }
  return (
    <>
      <OverflowMenu
        label={t("recordLauncher.record")}
        ariaLabel={t("recordLauncher.recordPlain")}
      >
        <nav
          className="dashboard-quick-add"
          aria-label={t("recordLauncher.recordChoices")}
        >
          <button
            type="button"
            onClick={() => {
              choose("journal");
            }}
          >
            {t("recordLauncher.addObservationNote")}
          </button>
          {recordWorkflows.map(({ label, href }) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
          <button
            type="button"
            onClick={() => {
              choose("germination");
            }}
          >
            {t("recordLauncher.recordGermination")}
          </button>
          <button
            type="button"
            onClick={() => {
              choose("journal");
            }}
          >
            {t("recordLauncher.otherJournalEntry")}
          </button>
        </nav>
      </OverflowMenu>
      {task && (
        <TaskDialog
          title={title}
          className="journal-entry-dialog"
          dismissOnBackdrop
          onClose={() => {
            setTask(null);
          }}
        >
          <h3>{title}</h3>
          {task === "journal" ? (
            <label className="field">
              {t("recordLauncher.recordType")}
              <select
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value as NotebookTarget);
                  setTargetId("");
                }}
              >
                <option value="plant">{t("recordLauncher.plant")}</option>
                <option value="plant_group">
                  {t("recordLauncher.plantGroup")}
                </option>
              </select>
            </label>
          ) : (
            <p>{t("recordLauncher.chooseTheSowingToOpen")}</p>
          )}
          <ScheduleTargetPicker
            key={targetKind}
            allowInactive
            kind={targetKind}
            value={targetId}
            selected={null}
            onChange={setTargetId}
          />
          <div className="actions">
            {targetId && (
              <a
                className="button-link"
                href={targetHref}
                onClick={() => {
                  setTask(null);
                }}
              >
                {task === "journal"
                  ? t("recordLauncher.continueToJournal")
                  : t("recordLauncher.openGerminationObservations")}
              </a>
            )}
            <button
              className="button--secondary"
              type="button"
              onClick={() => {
                setTask(null);
              }}
            >
              {t("recordLauncher.cancel")}
            </button>
          </div>
        </TaskDialog>
      )}
    </>
  );
}
