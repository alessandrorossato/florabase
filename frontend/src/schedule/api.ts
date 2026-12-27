import type { components } from "../api/schema";
import {
  requestJson,
  type ProtectedRequestCapability,
  type ProtectedRequestInit,
} from "../auth/api";
import { hasServerCapability } from "../mobile/capabilities";
import { monthDays } from "./calendar";
import { notifyScheduleChanged } from "./changes";
import {
  localDay,
  scheduleParams,
  type ActivityKind,
  type ScheduleState,
  type TargetKind,
} from "./state";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);

export type Activity = components["schemas"]["ScheduleResponse"];
export type ScheduleCompleteResponse =
  components["schemas"]["ScheduleCompleteResponse"];
export type ScheduleCompleteResult = Activity &
  Partial<
    Pick<
      ScheduleCompleteResponse,
      | "next_activity"
      | "logged_event_count"
      | "location_empty"
      | "routine_ended_reason"
    >
  >;
export type SchedulePage = components["schemas"]["SchedulePage"];
export type ScheduleExpectedOccurrence =
  components["schemas"]["ScheduleExpectedOccurrence"];
export type ScheduleExpectedPage =
  components["schemas"]["ScheduleExpectedPage"];
export type RoutineSummary = components["schemas"]["RoutineSummary"];
export type RoutineRuleWrite = components["schemas"]["RoutineRuleWrite"];
export type RoutineListItem = components["schemas"]["RoutineListItem"];
export type RoutinePage = components["schemas"]["RoutinePage"];
export type RoutineState = components["schemas"]["RoutineListItem"]["state"];
export type RoutineStopResponse = components["schemas"]["RoutineStopResponse"];
export type Target = components["schemas"]["ScheduleTargetResponse"];
export type TargetPage = components["schemas"]["ScheduleTargetPage"];
export type ScheduleWrite = components["schemas"]["ScheduleWrite"];
export type ScheduleUpdate = components["schemas"]["ScheduleUpdate"];
export type ScheduleEvent = components["schemas"]["ScheduleEvent"];
export function listSchedule(
  state: ScheduleState,
  offset = 0,
  limit = 50,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  dueDay?: string,
): Promise<SchedulePage> {
  const p = scheduleParams(state);
  if (dueDay) {
    p.set("due_from", dueDay);
    p.set("due_to", dueDay);
  }
  p.set("today", localDay());
  p.set("offset", String(offset));
  p.set("limit", String(limit));
  return requestJson<SchedulePage>(`/api/v1/schedule?${p}`, {
    capability,
    signal,
  }).then((page) => {
    if (!Array.isArray(page.items) || typeof page.total !== "number")
      throw new Error(t("api.invalidScheduleResponse"));
    return page;
  });
}
export function getActivity(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<Activity> {
  return requestJson(
    `/api/v1/schedule/${encodeURIComponent(id)}?today=${localDay()}`,
    { capability, signal },
  );
}

/** Only the visible month, through the existing capped and ordered list API. */
export function listCalendar(
  state: ScheduleState,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SchedulePage> {
  const days = monthDays(state.month);
  return listWhole(
    state,
    { from: days[0], to: days.at(-1) },
    capability,
    signal,
  );
}

/** Every planned activity of a period (or of one date window), whatever page the list shows. */
export async function listPlanned(
  state: ScheduleState,
  asked: { from?: string; to?: string; window?: ScheduleState["window"] },
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<Activity[]> {
  const { items } = await listWhole(
    { ...state, status: ["planned"], window: asked.window ?? "all" },
    asked,
    capability,
    signal,
  );
  return items;
}

async function listWhole(
  state: ScheduleState,
  { from, to }: { from?: string; to?: string },
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SchedulePage> {
  const p = scheduleParams(state);
  if (from) p.set("due_from", from);
  if (to) p.set("due_to", to);
  p.set("today", localDay());
  p.set("limit", "100");
  const items: Activity[] = [];
  const seen = new Set<string>();
  let first: SchedulePage | undefined;
  for (let offset = 0; offset <= 100000; offset += 100) {
    p.set("offset", String(offset));
    const page = await requestJson<SchedulePage>(`/api/v1/schedule?${p}`, {
      capability,
      signal,
    });
    if (
      !Array.isArray(page.items) ||
      !Number.isInteger(page.total) ||
      page.total < 0
    )
      throw new Error(t("api.invalidScheduleResponse"));
    first ??= page;
    for (const item of page.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
    if (offset + 100 >= first.total || !page.items.length)
      return { ...first, items };
  }
  throw new Error(t("api.calendarPeriodExceedsTheSchedule"));
}
export function getTarget(
  kind: TargetKind,
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<Target> {
  return requestJson(
    `/api/v1/schedule/targets/${kind}/${encodeURIComponent(id)}`,
    { capability, signal },
  );
}
export function listTargets(
  kind: TargetKind,
  q: string,
  offset: number,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<TargetPage> {
  const p = new URLSearchParams({ q, offset: String(offset), limit: "50" });
  return requestJson(`/api/v1/schedule/targets/${kind}?${p}`, {
    capability,
    signal,
  });
}
export function writeActivity(
  id: string | null,
  payload: ScheduleWrite | components["schemas"]["ScheduleUpdate"],
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<Activity> {
  return requestJson<Activity>(
    `/api/v1/schedule${id ? `/${encodeURIComponent(id)}` : ""}?today=${localDay()}`,
    mutation(id ? "PUT" : "POST", payload, csrf, capability),
  ).then((activity) => {
    notifyScheduleChanged();
    return activity;
  });
}
export function transitionActivity(
  item: Activity,
  action: "complete" | "cancel",
  csrf: string,
  capability: ProtectedRequestCapability,
  event: ScheduleEvent | null = null,
  completedOn?: string,
): Promise<ScheduleCompleteResult> {
  const supportsRoutines = hasServerCapability("schedule-routines");
  const body: Record<string, unknown> = { expected_version: item.version };
  if (action === "complete") {
    body.event = event;
    if (supportsRoutines && completedOn) {
      body.completed_on = completedOn;
    }
  }
  return requestJson<ScheduleCompleteResult>(
    `/api/v1/schedule/${item.id}/${action}?today=${localDay()}`,
    mutation("POST", body, csrf, capability),
  ).then((activity) => {
    notifyScheduleChanged();
    return activity;
  });
}

export function postponeActivity(
  item: Pick<Activity, "id" | "version">,
  dueOn: string,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<Activity> {
  return requestJson<Activity>(
    `/api/v1/schedule/${encodeURIComponent(item.id)}/postpone?today=${localDay()}`,
    mutation(
      "POST",
      { expected_version: item.version, due_on: dueOn },
      csrf,
      capability,
    ),
  ).then((activity) => {
    notifyScheduleChanged();
    return activity;
  });
}

export function postponeLateActivities(
  items: readonly Pick<Activity, "id" | "version">[],
  dueOn: string,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<{ items: Activity[] }> {
  return requestJson<{ items: Activity[] }>(
    `/api/v1/schedule/postpone-late?today=${localDay()}`,
    mutation(
      "POST",
      {
        items: items.map((item) => ({
          id: item.id,
          expected_version: item.version,
        })),
        due_on: dueOn,
      },
      csrf,
      capability,
    ),
  ).then((result) => {
    notifyScheduleChanged();
    return result;
  });
}

export function skipActivity(
  item: Pick<Activity, "id" | "version">,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<ScheduleCompleteResponse> {
  return requestJson<ScheduleCompleteResponse>(
    `/api/v1/schedule/${encodeURIComponent(item.id)}/skip?today=${localDay()}`,
    mutation("POST", { expected_version: item.version }, csrf, capability),
  ).then((result) => {
    notifyScheduleChanged();
    return result;
  });
}

export function undoCompleteActivity(
  item: Pick<Activity, "id" | "version">,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<Activity> {
  return requestJson<Activity>(
    `/api/v1/schedule/${encodeURIComponent(item.id)}/undo-complete?today=${localDay()}`,
    mutation("POST", { expected_version: item.version }, csrf, capability),
  ).then((result) => {
    notifyScheduleChanged();
    return result;
  });
}

export function listExpected(
  state: Pick<
    ScheduleState,
    "activity_kind" | "target_kind" | "target_id" | "q"
  >,
  dueFrom: string,
  dueTo: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<ScheduleExpectedPage> {
  const p = new URLSearchParams();
  p.set("due_from", dueFrom);
  p.set("due_to", dueTo);
  p.set("today", localDay());
  for (const kind of state.activity_kind) p.append("activity_kind", kind);
  for (const kind of state.target_kind) p.append("target_kind", kind);
  if (state.target_kind.length === 1 && state.target_id)
    p.set("target_id", state.target_id);
  if (state.q.trim()) p.set("q", state.q.trim());
  return requestJson<ScheduleExpectedPage>(`/api/v1/schedule/expected?${p}`, {
    capability,
    signal,
  });
}

export interface RoutineFilters {
  state?: RoutineState[];
  activity_kind?: ActivityKind[];
  target_kind?: TargetKind[];
  target_id?: string;
  q?: string;
}

export function listRoutines(
  filters: RoutineFilters,
  offset = 0,
  limit = 50,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<RoutinePage> {
  const p = new URLSearchParams();
  p.set("today", localDay());
  p.set("offset", String(offset));
  p.set("limit", String(limit));
  for (const s of filters.state ?? []) p.append("state", s);
  for (const k of filters.activity_kind ?? []) p.append("activity_kind", k);
  for (const tk of filters.target_kind ?? []) p.append("target_kind", tk);
  if (filters.target_kind?.length === 1 && filters.target_id)
    p.set("target_id", filters.target_id);
  if (filters.q?.trim()) p.set("q", filters.q.trim());
  return requestJson<RoutinePage>(`/api/v1/schedule/routines?${p}`, {
    capability,
    signal,
  });
}

export function getRoutine(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<RoutineListItem> {
  return requestJson<RoutineListItem>(
    `/api/v1/schedule/routines/${encodeURIComponent(id)}?today=${localDay()}`,
    { capability, signal },
  );
}

export function pauseRoutine(
  routine: Pick<RoutineListItem, "id" | "version">,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<RoutineListItem> {
  return requestJson<RoutineListItem>(
    `/api/v1/schedule/routines/${encodeURIComponent(routine.id)}/pause?today=${localDay()}`,
    mutation("POST", { expected_version: routine.version }, csrf, capability),
  ).then((result) => {
    notifyScheduleChanged();
    return result;
  });
}

export function resumeRoutine(
  routine: Pick<RoutineListItem, "id" | "version">,
  nextDueOn: string,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<RoutineListItem> {
  return requestJson<RoutineListItem>(
    `/api/v1/schedule/routines/${encodeURIComponent(routine.id)}/resume?today=${localDay()}`,
    mutation(
      "POST",
      { expected_version: routine.version, next_due_on: nextDueOn },
      csrf,
      capability,
    ),
  ).then((result) => {
    notifyScheduleChanged();
    return result;
  });
}

export function stopRoutine(
  routine: Pick<RoutineListItem, "id" | "version">,
  keepOpenActivity: boolean,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<RoutineStopResponse> {
  return requestJson<RoutineStopResponse>(
    `/api/v1/schedule/routines/${encodeURIComponent(routine.id)}/stop?today=${localDay()}`,
    mutation(
      "POST",
      {
        expected_version: routine.version,
        keep_open_activity: keepOpenActivity,
      },
      csrf,
      capability,
    ),
  ).then((result) => {
    notifyScheduleChanged();
    return result;
  });
}
function mutation(
  method: string,
  payload: unknown,
  csrf: string,
  capability: ProtectedRequestCapability,
): ProtectedRequestInit {
  return {
    capability,
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: JSON.stringify(payload),
  };
}
