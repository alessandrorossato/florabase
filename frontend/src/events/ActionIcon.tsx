import { Icon, type IconName } from "../components/Icon";
import "./action-icon.css";

/** The round icon of a Journal or Schedule action. Decorative: the action's name stays beside it. */
export function ActionIcon({
  name,
  planned = false,
}: {
  name: IconName;
  /** Planned work is outlined and dashed: it has not happened yet. */
  planned?: boolean;
}) {
  return (
    <span
      className={`action-icon${planned ? " action-icon--planned" : ""}`}
      aria-hidden="true"
    >
      <Icon name={name} />
    </span>
  );
}
