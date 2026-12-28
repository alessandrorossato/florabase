import type { Activity, ScheduleEvent } from "./api";
import { localDay, validDay, validMonth } from "./calendar";
import { formatShortDay } from "./recurrence";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);

export { localDay } from "./calendar";

export const activityLabels = {
  repot: t("state.repot"),
  water: t("state.water"),
  fertilize: t("state.fertilize"),
  prune: t("state.prune"),
  treat: t("state.treat"),
  move: t("state.moveRelocate"),
  check_germination: t("state.checkGermination"),
  check_rooting: t("state.checkRooting"),
  inspect: t("state.inspect"),
  harvest: t("state.harvest"),
  follow_up: t("state.generalFollowUp"),
} as const;
export const targetLabels = {
  botanical_identity: t("state.botanicalIdentity"),
  seed_lot: t("state.seedLot"),
  sowing: t("state.sowing"),
  plant: t("state.plant"),
  plant_group: t("state.plantGroup"),
  location: t("state.location"),
  vegetative_lot: t("state.vegetativeLot"),
  propagation_attempt: t("state.rootingAttempt"),
} as const;
export const windowLabels = {
  all: t("state.allDates"),
  overdue: t("state.overdue"),
  today: t("state.today"),
  next_seven_days: t("state.next7Days"),
  later: t("state.later"),
} as const;
export const statusLabels = {
  planned: t("state.plannedActive"),
  completed: t("state.completed"),
  cancelled: t("state.cancelled"),
} as const;
export type ScheduleStatus = keyof typeof statusLabels;
export type ActivityKind = keyof typeof activityLabels;
export type TargetKind = keyof typeof targetLabels;
export type DateWindow = keyof typeof windowLabels;
export interface ScheduleState {
  view: "list" | "calendar";
  month: string;
  date: string;
  status: ScheduleStatus[];
  window: DateWindow;
  activity_kind: ActivityKind[];
  target_kind: TargetKind[];
  target_id: string;
  routine_id?: string;
  q: string;
}
export const defaultState: ScheduleState = {
  view: "list",
  month: localDay().slice(0, 7),
  date: "",
  status: ["planned"],
  window: "all",
  activity_kind: [],
  target_kind: [],
  target_id: "",
  routine_id: "",
  q: "",
};
const UUID_RE = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export function readScheduleState(hash = window.location.hash): ScheduleState {
  const [path, query = ""] = hash.split("?", 2);
  const p = new URLSearchParams(path.startsWith("#/schedule") ? query : "");
  const statuses = (Object.keys(statusLabels) as ScheduleStatus[]).filter(
    (kind) => p.getAll("status").includes(kind),
  );
  const targets = (Object.keys(targetLabels) as TargetKind[]).filter((kind) =>
    p.getAll("target_kind").includes(kind),
  );
  const window = p.get("window") ?? "all";

  const id = p.get("target_id") ?? "";
  const routineId = p.get("routine_id") ?? "";
  const month = p.get("month") ?? "";
  const selected = p.get("date") ?? "";
  const period = validMonth(month) ? month : localDay().slice(0, 7);
  return {
    view: p.get("view") === "calendar" ? "calendar" : "list",
    month: period,
    date: validDay(selected) && selected.startsWith(period) ? selected : "",
    status:
      statuses.length === 3 ? [] : statuses.length ? statuses : ["planned"],
    window: Object.hasOwn(windowLabels, window)
      ? (window as DateWindow)
      : "all",
    activity_kind: (Object.keys(activityLabels) as ActivityKind[]).filter(
      (kind) => p.getAll("activity_kind").includes(kind),
    ),
    target_kind: targets,
    target_id: targets.length === 1 && UUID_RE.test(id) ? id.toLowerCase() : "",
    routine_id: UUID_RE.test(routineId) ? routineId.toLowerCase() : "",
    q: (p.get("q") ?? "").trim().slice(0, 200),
  };
}
export function scheduleParams(state: ScheduleState): URLSearchParams {
  const p = new URLSearchParams();
  for (const status of (Object.keys(statusLabels) as ScheduleStatus[]).filter(
    (status) => !state.status.length || state.status.includes(status),
  ))
    p.append("status", status);
  if (state.window !== "all") p.set("window", state.window);
  for (const kind of (Object.keys(activityLabels) as ActivityKind[]).filter(
    (kind) => state.activity_kind.includes(kind),
  ))
    p.append("activity_kind", kind);
  for (const kind of (Object.keys(targetLabels) as TargetKind[]).filter(
    (kind) => state.target_kind.includes(kind),
  ))
    p.append("target_kind", kind);
  if (state.target_kind.length === 1 && state.target_id)
    p.set("target_id", state.target_id);
  if (state.routine_id) p.set("routine_id", state.routine_id);
  if (state.q.trim()) p.set("q", state.q.trim());
  return p;
}
export function scheduleHash(state: ScheduleState): string {
  const p = scheduleParams(state);
  if (state.status.length === 1 && state.status[0] === "planned")
    p.delete("status");
  if (state.view === "calendar") p.set("view", "calendar");
  if (
    state.view === "calendar" ||
    state.month !== defaultState.month ||
    state.date
  )
    p.set("month", state.month);
  if (state.date) p.set("date", state.date);
  return `#/schedule${p.size ? `?${p}` : ""}`;
}
export function targetHref(target: { kind: TargetKind; id: string }): string {
  const routes = {
    botanical_identity: "identities",
    seed_lot: "seeds",
    sowing: "sowings",
    vegetative_lot: "cuttings/lots",
    propagation_attempt: "cuttings/attempts",
    plant: "plants",
    plant_group: "plant-groups",
    location: "locations",
  };
  return `#/${routes[target.kind]}/${target.id}`;
}

export function activityState(item: Activity, today: string): string {
  if (item.status === "completed") return t("state.completed");
  if (item.status === "cancelled") return t("state.cancelled");
  if (item.due_on < today) return t("state.plannedOverdue");
  if (item.due_on === today) return t("state.plannedDueToday");
  return t("state.planned");
}

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD), independent of time zone. */
function dayDistance(from: string, to: string): number {
  const utc = (day: string) =>
    Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/**
 * The planning distance in words (M8 final): how late or how soon planned work is. It says
 * nothing about whether the work happened; completed and cancelled work has no age.
 */
export function activityAge(item: Activity, today: string): string | null {
  if (item.status !== "planned") return null;
  const days = dayDistance(today, item.due_on);
  if (days === 0) return t("state.dueToday");
  if (days < 0)
    return `${String(-days)} ${days === -1 ? "day" : "days"} overdue`;
  return t("state.inDays", { count: days });
}

/** Planning state for styling: overdue, today, upcoming, completed or cancelled. */
export function activityTone(item: Activity, today: string): string {
  if (item.status !== "planned") return item.status;
  if (item.due_on < today) return "overdue";
  return item.due_on === today ? "today" : "upcoming";
}

/** Due date written in words for the redesigned Schedule row (mockup image 2). */
export function formatDueInWords(item: Activity, today: string): string {
  if (item.status !== "planned") {
    return formatShortDay(item.due_on, { yearIfDifferentFrom: today });
  }
  const days = dayDistance(today, item.due_on);
  if (days < 0) return t("scheduleScreen.daysLate", { count: -days });
  if (days === 0) return t("scheduleScreen.today");
  return formatShortDay(item.due_on, {
    weekday: true,
    yearIfDifferentFrom: today,
  });
}

const BETA19_EVENT_KINDS: Partial<
  Record<ActivityKind, ScheduleEvent["kind"][]>
> = {
  repot: ["repotting"],
  move: ["movement"],
  inspect: ["observation"],
  follow_up: ["observation", "other"],
};

const ALL_EVENT_KINDS: Partial<Record<ActivityKind, ScheduleEvent["kind"][]>> =
  {
    water: ["watering"],
    fertilize: ["feeding"],
    repot: ["repotting"],
    prune: ["pruning"],
    treat: ["treatment"],
    move: ["movement"],
    inspect: ["observation"],
    follow_up: ["observation", "other"],
  };

const LOCATION_CARE_KINDS: Partial<
  Record<ActivityKind, ScheduleEvent["kind"]>
> = {
  water: "watering",
  fertilize: "feeding",
  prune: "pruning",
  treat: "treatment",
};

export function compatibleEventKinds(
  item: Activity | null,
  supportsRoutines: boolean,
  lookOnly: boolean,
): ScheduleEvent["kind"][] {
  if (item?.target?.lifecycle !== "active") return [];
  if (item.target.kind === "plant" || item.target.kind === "plant_group") {
    const map = supportsRoutines ? ALL_EVENT_KINDS : BETA19_EVENT_KINDS;
    return (map[item.activity_kind] ?? []).filter(
      (kind) => !lookOnly || kind !== "movement",
    );
  }
  if (supportsRoutines && item.target.kind === "location") {
    const locKind = LOCATION_CARE_KINDS[item.activity_kind];
    return locKind ? [locKind] : [];
  }
  return [];
}
