import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { useAuth } from "../auth/context";
import {
  createReminderCoordinator,
  getActiveReminderCoordinator,
  type ReminderCoordinator,
} from "./reminders";
import { isValidReminderTime } from "./remindersPlan";
import "./native-onboarding.css";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
import { formatDateTime } from "../i18n/format";
const t = getT(mobileCatalog);

function formatUpdatedTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatDateTime(
    date,
    {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
    "device",
  );
}

export interface NativeRemindersSettingsProps {
  coordinator?: ReminderCoordinator;
}

export function NativeRemindersSettings({
  coordinator,
}: NativeRemindersSettingsProps) {
  const { capability } = useAuth();
  const resolvedCoordinator = useMemo<ReminderCoordinator>(
    () =>
      coordinator ??
      getActiveReminderCoordinator() ??
      createReminderCoordinator(),
    [coordinator],
  );
  const snapshot = useSyncExternalStore(
    resolvedCoordinator.subscribe,
    resolvedCoordinator.getSnapshot,
    resolvedCoordinator.getSnapshot,
  );
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    void resolvedCoordinator.refreshState();
  }, [resolvedCoordinator]);

  const { settings, permission, plan, syncing, error } = snapshot;
  const controlsDisabled = busy || syncing;
  const permissionDenied = permission === "denied";

  async function handleToggleEnabled(checked: boolean) {
    if (busy) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      if (checked) {
        const outcome = await resolvedCoordinator.enableWithPermission(
          {
            time: settings.time,
            includeOverdue: settings.includeOverdue,
          },
          capability,
        );
        if (outcome.granted) {
          setStatusMessage(
            t("nativeRemindersSettings.dailyRemindersEnabledForThis"),
          );
        }
      } else {
        await resolvedCoordinator.disable();
        setStatusMessage(
          t("nativeRemindersSettings.dailyRemindersTurnedOffOn"),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTimeChange(nextTime: string) {
    if (!isValidReminderTime(nextTime) || busy) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      await resolvedCoordinator.updateSettings(
        { ...settings, time: nextTime },
        capability,
      );
      setStatusMessage(
        settings.enabled
          ? t("nativeRemindersSettings.reminderTimeUpdatedTo", { nextTime })
          : t("nativeRemindersSettings.defaultReminderTimeSavedAs", {
              nextTime,
            }),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleIncludeOverdueChange(checked: boolean) {
    if (busy) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      await resolvedCoordinator.updateSettings(
        { ...settings, includeOverdue: checked },
        capability,
      );
      setStatusMessage(
        checked
          ? t("nativeRemindersSettings.overdueActivitiesWillBeIncluded")
          : t("nativeRemindersSettings.overdueActivitiesExcludedFromReminders"),
      );
    } finally {
      setBusy(false);
    }
  }

  const scheduledDayCount = plan?.days.length ?? 0;

  return (
    <section className="settings-panel" aria-labelledby="reminders-heading">
      <h3 id="reminders-heading">{t("nativeRemindersSettings.reminders")}</h3>
      <p>
        {t("nativeRemindersSettings.scheduleOneDailyLocalDigest")}
        {plan !== null
          ? t("nativeRemindersSettings.lastUpdated", {
              updatedTimestamp: formatUpdatedTimestamp(plan.updatedAt),
            })
          : "."}
      </p>

      <div className="mobile-reminders__controls">
        <label className="mobile-reminders__checkbox">
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={controlsDisabled}
            onChange={(event) => {
              void handleToggleEnabled(event.currentTarget.checked);
            }}
          />
          <span>
            {t("nativeRemindersSettings.enableDailyScheduleRemindersOn")}
          </span>
        </label>

        <div className="field mobile-reminders__time">
          <label htmlFor="mobile-reminder-time">
            {t("nativeRemindersSettings.dailyReminderTimeDeviceLocal")}
          </label>
          <input
            id="mobile-reminder-time"
            type="time"
            value={settings.time}
            disabled={controlsDisabled}
            onChange={(event) => {
              void handleTimeChange(event.currentTarget.value);
            }}
          />
        </div>

        <label className="mobile-reminders__checkbox">
          <input
            type="checkbox"
            checked={settings.includeOverdue}
            disabled={controlsDisabled}
            onChange={(event) => {
              void handleIncludeOverdueChange(event.currentTarget.checked);
            }}
          />
          <span>{t("nativeRemindersSettings.includeOverdueActivities")}</span>
        </label>
      </div>

      {permissionDenied && (
        <div className="notice notice--warning" role="alert">
          <p>
            {t.rich(
              "nativeRemindersSettings.notificationsAreDisabledInAndroid",
              {
                strong: (chunks) => <strong>{chunks}</strong>,
                strong2: (chunks) => <strong>{chunks}</strong>,
              },
            )}
          </p>
        </div>
      )}

      {error !== null && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}

      {statusMessage !== null && <p role="status">{statusMessage}</p>}

      {settings.enabled && !permissionDenied && (
        <p className="mobile-reminders__meta" aria-live="polite">
          {syncing
            ? t("nativeRemindersSettings.updatingReminderSchedule")
            : plan === null
              ? t("nativeRemindersSettings.waitingForFirstScheduleSync")
              : scheduledDayCount === 0
                ? t("nativeRemindersSettings.noUpcomingActivitiesInThe")
                : t("nativeRemindersSettings.upcomingScheduledNext14Days", {
                    scheduledDayCount: String(scheduledDayCount),
                    value: t("nativeRemindersSettings.days", {
                      count: scheduledDayCount,
                    }),
                  })}
        </p>
      )}

      <p className="mobile-reminders__meta">
        {t("nativeRemindersSettings.lockScreenNotificationsHideActivity")}
      </p>
    </section>
  );
}
