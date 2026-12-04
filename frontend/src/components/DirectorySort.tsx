import { useId } from "react";
import type { DirectoryNameSort, DirectorySort } from "./directorySort";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

type DirectorySortSelectProps =
  | {
      value: DirectorySort;
      onChange: (value: DirectorySort) => void;
      /** Which date "newest/oldest" uses, e.g. "sowing date". Omit for name-only directories. */
      dateLabel: string;
    }
  | {
      value: DirectoryNameSort;
      onChange: (value: DirectoryNameSort) => void;
      dateLabel?: undefined;
    };

export function DirectorySortSelect({
  value,
  onChange,
  dateLabel,
}: DirectorySortSelectProps) {
  const id = useId();
  const options = dateLabel
    ? [
        { value: "", label: t("directorySort.defaultOrder") },
        { value: "name", label: t("directorySort.nameAZ") },
        { value: "name_desc", label: t("directorySort.nameZA") },
        {
          value: "newest",
          label: t("directorySort.newestFirst", { dateLabel }),
        },
        {
          value: "oldest",
          label: t("directorySort.oldestFirst", { dateLabel }),
        },
      ]
    : [
        { value: "", label: t("directorySort.defaultOrder") },
        { value: "name", label: t("directorySort.nameAZ") },
        { value: "name_desc", label: t("directorySort.nameZA") },
      ];
  return (
    <div className="field directory-sort">
      <label className="sr-only" htmlFor={id}>
        {t("directorySort.sortBy")}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          (onChange as (value: DirectorySort) => void)(
            event.currentTarget.value as DirectorySort,
          );
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
