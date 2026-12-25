import { Icon, type IconName } from "./Icon";
import "./action-icon.css";

/** The round icon of a Journal or Schedule action. Hidden from assistive technology: the action's name stays beside it. */
export function ActionIcon({
  name,
  outlined = false,
}: {
  name: IconName;
  /** A dashed outline marks work that did not happen: planned or cancelled. */
  outlined?: boolean;
}) {
  return (
    <span
      className={`action-icon${outlined ? " action-icon--outlined" : ""}`}
      aria-hidden="true"
    >
      <Icon name={name} />
    </span>
  );
}
