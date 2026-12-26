import type { MouseEvent } from "react";

import { Icon } from "../components/Icon";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
import { youPage } from "./navigation";
import { useConnectionState, type Connection } from "./useConnectionState";

const t = getT(shellCatalog);

/**
 * SHELL-NAV-001: the phone header's way to "You and this app". Its badge says what the rail's
 * indicator says on wider screens: entries waiting to be sent, or no connection.
 */
export function PersonButton({
  connection,
  current,
  follow,
}: {
  connection: Connection | undefined;
  current: "page" | true | undefined;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const { offline, waiting } = useConnectionState(connection);
  return (
    <a
      href={youPage.href}
      className="wb-icon-button wb-person"
      aria-label={t("personButton.name", {
        offline: offline ? "yes" : "no",
        waiting,
      })}
      aria-current={current}
      onClick={(event) => {
        follow(event, youPage.href);
      }}
    >
      <Icon name={youPage.icon} shell />
      {waiting > 0 ? (
        <span className="wb-person__badge" aria-hidden="true">
          {waiting > 99 ? "99+" : waiting}
        </span>
      ) : (
        offline && (
          <span
            className="wb-person__badge wb-person__badge--offline"
            aria-hidden="true"
          >
            <Icon name="offline" />
          </span>
        )
      )}
    </a>
  );
}
