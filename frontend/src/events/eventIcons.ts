import type { IconName } from "../components/Icon";
import type { EventResponse } from "../collection/api";
import type { ActivityKind } from "../schedule/state";

/** One icon per Journal action, wherever the action is listed. The text label always stays. */
export const eventIcons: Record<EventResponse["kind"], IconName> = {
  observation: "eye",
  watering: "drop",
  feeding: "flask",
  movement: "pin",
  repotting: "pot",
  flowering: "flower",
  fruiting: "fruit",
  pruning: "scissors",
  treatment: "shield",
  harvest: "harvest",
  extraction: "split",
  reintegration: "merge",
  transfer: "exchange",
  death: "wilted",
  loss: "minus",
  discarded: "bin",
  measurement: "ruler",
  other: "journal",
};

/** Scheduled work uses the icon of the Journal action it leads to, where there is one. */
export const activityIcons: Record<ActivityKind, IconName> = {
  repot: eventIcons.repotting,
  water: eventIcons.watering,
  fertilize: eventIcons.feeding,
  prune: eventIcons.pruning,
  treat: eventIcons.treatment,
  move: eventIcons.movement,
  check_germination: "sprout",
  check_rooting: "cutting",
  inspect: eventIcons.observation,
  harvest: eventIcons.harvest,
  follow_up: "check",
};
