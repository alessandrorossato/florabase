import { wfoUnavailable } from "../taxonomy/wfoAvailability";
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import type { ProtectedRequestCapability } from "../auth/api";
import { WfoSearchNotice } from "../taxonomy/WfoSearchNotice";
import { searchNames } from "../taxonomy/api";

/** Scientific-name input suggesting names from the local WFO index; free text stays valid. */
export function WfoNameInput({
  capability,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  capability: ProtectedRequestCapability;
}) {
  const field = useRef<HTMLInputElement>(null);
  const initial = input.value ?? input.defaultValue;
  const [query, setQuery] = useState(
    typeof initial === "string" ? initial : "",
  );
  // A form reset changes the value without an input event; follow it.
  useEffect(() => {
    const form = field.current?.form;
    if (!form) return;
    const follow = () => {
      window.setTimeout(() => {
        setQuery(field.current?.value ?? "");
      });
    };
    form.addEventListener("reset", follow);
    return () => {
      form.removeEventListener("reset", follow);
    };
  }, []);
  const [found, setFound] = useState({
    prefix: "",
    names: [] as string[],
    failure: null as ReturnType<typeof wfoUnavailable>,
  });
  const prefix = query.trim();
  useEffect(() => {
    if (prefix.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchNames(prefix, capability, controller.signal)
        .then((candidates) => {
          setFound({
            prefix,
            failure: null,
            names: [
              ...new Set(candidates.map(({ taxon }) => taxon.scientific_name)),
            ],
          });
        })
        .catch((error: unknown) => {
          // An unavailable index only removes suggestions; typing is unaffected.
          if (!controller.signal.aborted)
            setFound({ prefix, names: [], failure: wfoUnavailable(error) });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [prefix, capability]);
  // Suggestions from an older prefix are never shown for the current text.
  const names = found.prefix === prefix ? found.names : [];
  const listId = `${input.id}-wfo-suggestions`;
  return (
    <>
      <input
        {...input}
        ref={field}
        list={listId}
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          input.onChange?.(event);
        }}
      />
      <datalist id={listId}>
        {names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {found.prefix === prefix && found.failure && (
        <WfoSearchNotice failure={found.failure} />
      )}
    </>
  );
}
