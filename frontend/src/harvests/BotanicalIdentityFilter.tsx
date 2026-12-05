import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import {
  ReferencePicker,
  type ReferenceChoice,
} from "../seed-lots/ReferencePicker";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);

export function BotanicalIdentityFilter({
  choices,
  value,
  onChange,
}: {
  choices: ReferenceChoice[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [reset, setReset] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reset) container.current?.querySelector("input")?.focus();
  }, [reset]);
  return (
    <div className="botanical-identity-filter" ref={container}>
      <ReferencePicker
        key={reset}
        label={t("botanicalIdentityFilter.botanicalIdentity")}
        placeholder={t("botanicalIdentityFilter.allBotanicalIdentities")}
        choices={
          value && !choices.some((choice) => choice.id === value)
            ? [
                ...choices,
                {
                  id: value,
                  label: t(
                    "botanicalIdentityFilter.unavailableBotanicalIdentity",
                    { value },
                  ),
                },
              ]
            : choices
        }
        value={value}
        onChange={onChange}
      />
      {value && (
        <button
          type="button"
          className="botanical-identity-filter-clear button--quiet"
          aria-label={t("botanicalIdentityFilter.clearBotanicalIdentityFilter")}
          onClick={() => {
            onChange("");
            setReset((count) => count + 1);
          }}
        >
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}
