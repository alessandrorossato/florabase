import { screen, within } from "@testing-library/react";
import type { BoundFunctions, queries } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

export async function selectDirectoryFilter(
  user: UserEvent,
  label: string,
  value: string,
) {
  if (
    !screen.queryByRole("button", {
      name: /^(?:Filters|Filter & sort)(?: \(\d+\))?$/,
    })
  ) {
    const breadcrumb = screen.queryByRole("navigation", {
      name: "Breadcrumb",
    });
    const crumb = breadcrumb
      ? within(breadcrumb).queryByRole("link", {
          name: /^(Seeds|Sowings|Plants)$/,
        })
      : null;
    if (crumb) await user.click(crumb);
  }
  await user.click(
    await screen.findByRole("button", {
      name: /^(?:Filters|Filter & sort)(?: \(\d+\))?$/,
    }),
  );
  // Desktop: the "<name> filters" drawer; phone (MOBILE-UX-001): the Filter & sort sheet.
  const drawer = screen.getByRole("dialog", {
    name: /(?: filters|^Filter & sort)$/,
  });
  await user.selectOptions(
    within(drawer).getByRole("combobox", { name: label }),
    value,
  );
  await user.click(within(drawer).getByRole("button", { name: "Done" }));
}

type DirectoryScope = BoundFunctions<typeof queries>;

/**
 * MOBILE-UX-001: on a phone, view, sort and saved views live in the Filter & sort sheet. Runs
 * `inScope` where those controls are (opening the sheet first and closing it after on a phone).
 */
export async function withDirectoryControls(
  user: UserEvent,
  inScope: (scope: DirectoryScope) => Promise<void> | void,
) {
  const phone = screen.queryByRole("button", {
    name: /^Filter & sort(?: \(\d+\))?$/,
  });
  if (!phone) {
    await inScope(within(document.body));
    return;
  }
  await user.click(phone);
  const sheet = within(screen.getByRole("dialog", { name: "Filter & sort" }));
  await inScope(sheet);
  if (screen.queryByRole("dialog", { name: "Filter & sort" }))
    await user.click(sheet.getByRole("button", { name: "Done" }));
}

/** Like `withDirectoryControls`, but leaves the phone sheet open (controls stay usable). */
export async function directoryControls(
  user: UserEvent,
): Promise<DirectoryScope> {
  const phone = screen.queryByRole("button", {
    name: /^Filter & sort(?: \(\d+\))?$/,
  });
  if (!phone) return within(document.body);
  await user.click(phone);
  return within(screen.getByRole("dialog", { name: "Filter & sort" }));
}
