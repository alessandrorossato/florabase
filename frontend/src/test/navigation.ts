import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

import { workspaces } from "../shell/navigation";

/**
 * Opens a section the way an operator does in the Workbench shell: use the link
 * in the context panel when the current workspace shows it, otherwise follow the
 * owning workspace's rail link first (which opens that workspace's page, and Today
 * is its own page). Returns the clicked link.
 */
export async function openSection(user: UserEvent, label: string) {
  let primary = await screen.findByRole("navigation", {
    name: "Primary navigation",
  });
  let link = within(primary).queryByRole("link", { name: label });
  if (!link) {
    const owner = workspaces.find((workspace) =>
      workspace.destinations.some(
        (item) =>
          item.label === label ||
          item.children?.some((child) => child.label === label),
      ),
    );
    if (!owner) throw new Error(`No workspace contains "${label}"`);
    const workspaceLink = within(
      screen.getByRole("navigation", { name: "Workspaces" }),
    ).getByRole("link", { name: owner.label });
    await user.click(workspaceLink);
    // The Today rail item is the Today destination itself: no panel link to follow.
    if (owner.id === "today") return workspaceLink;
    primary = screen.getByRole("navigation", { name: "Primary navigation" });
    link = await within(primary).findByRole("link", { name: label });
  }
  await user.click(link);
  return link;
}
