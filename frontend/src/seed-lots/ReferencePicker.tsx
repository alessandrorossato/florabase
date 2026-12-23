import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { foldSearchText } from "../botanical-identities/names";
import { FieldLabel } from "../components/FieldLabel";
import type { ReferenceChoice } from "../components/referenceChoice";
import { FormResetContext } from "../components/formResetContext";
import { FieldHelp } from "../components/ContextualHelp";
import { FieldError } from "../components/form/Field";
import { useFieldError } from "../components/form/formContext";
import { describedBy } from "../components/aria";
import { BotanicalName } from "../components/ReferenceUI";
import { useDismissable } from "../components/useDismissable";
import { getT } from "../i18n";
import { seedLotsCatalog } from "../i18n/catalogs/seedLots";
const t = getT(seedLotsCatalog);

export type { ReferenceChoice };

export function ReferencePicker({
  label,
  choices,
  value,
  onChange,
  onCreate,
  required = false,
  disabled = false,
  createLabel = t("referencePicker.createNew"),
  help,
  placeholder,
  openOnFocus = false,
  id,
  name,
  fieldName = name,
  describedBy: externalDescription,
  choicesState,
}: {
  label: string;
  choices: ReferenceChoice[];
  value: string;
  onChange: (id: string) => void;
  onCreate?: (query: string) => void;
  required?: boolean;
  disabled?: boolean;
  createLabel?: string;
  help?: ReactNode;
  placeholder?: string;
  /** Keep dialogs and autofocused fields from opening a menu merely on focus. */
  openOnFocus?: boolean;
  /** Stable input id for validation focus and existing labels. */
  id?: string;
  /** Submits the chosen id in uncontrolled forms. */
  name?: string;
  /** Form key for errors in a FormLayout; `name` when omitted. */
  fieldName?: string;
  /** Help rendered outside the picker. */
  describedBy?: string;
  /** Set while the choices are read on demand; the picker waits, or offers a retry. */
  choicesState?: { status: "loading" | "error" | "ready"; retry: () => void };
}) {
  const waiting = choicesState !== undefined && choicesState.status !== "ready";
  const error = useFieldError(fieldName, label);
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = useId();
  const helpId = useId();
  const retiredId = useId();
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const [menuSpace, setMenuSpace] = useState({
    above: false,
    height: 256,
    left: 8,
    top: 8,
    width: 0,
  });
  const selected = choices.find((choice) => choice.id === value);
  const resetKey = useContext(FormResetContext);
  const [seenResetKey, setSeenResetKey] = useState(resetKey);
  const [query, setQuery] = useState(selected?.label ?? "");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  if (seenResetKey !== resetKey) {
    setSeenResetKey(resetKey);
    setQuery(selected?.label ?? "");
    setOpen(false);
    setActiveIndex(0);
  }
  const typing = useRef(false);
  const previousValue = useRef(value);
  const lastEffectResetKey = useRef(resetKey);
  const suppressFocusOpen = useRef(false);
  // Keep the visible query aligned with controlled value changes. Typing emits an
  // empty value first, so only a real external clear should also clear the query;
  // a parent re-render that just rebuilds `choices` must preserve typed text.
  useEffect(() => {
    if (lastEffectResetKey.current !== resetKey) {
      lastEffectResetKey.current = resetKey;
      previousValue.current = value;
      typing.current = false;
    }
    const timeout = window.setTimeout(() => {
      if (value) {
        const label = choices.find((choice) => choice.id === value)?.label;
        if (label !== undefined) setQuery(label);
      } else if (previousValue.current && !typing.current) {
        setQuery("");
      }
      previousValue.current = value;
      typing.current = false;
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [choices, resetKey, value]);
  const matches = useMemo(() => {
    const normalized = foldSearchText(query);
    return choices.filter((choice) => {
      if (choice.retired && choice.id !== value) return false;
      if (!normalized) return true;
      const haystack = foldSearchText(
        [
          choice.label,
          choice.scientificName ?? "",
          choice.description ?? "",
          ...(choice.searchTerms ?? []),
        ].join(" "),
      );
      return haystack.includes(normalized);
    });
  }, [choices, query, value]);

  // Anchor to the control in viewport coordinates so dialogs never clip the listbox.
  // Show the popover once per open; result-count changes only re-place it.
  useLayoutEffect(() => {
    if (!open) return;
    const panel = menu.current;
    if (
      panel &&
      typeof panel.showPopover === "function" &&
      !panel.matches(":popover-open")
    ) {
      panel.showPopover();
    }
    return () => {
      if (
        panel &&
        typeof panel.hidePopover === "function" &&
        panel.matches(":popover-open")
      ) {
        panel.hidePopover();
      }
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = menu.current;
    const place = () => {
      const control = input.current;
      if (!control) return;
      const bounds = control.getBoundingClientRect();
      const margin = 8;
      const gap = 4;
      // Bounds are layout-viewport coordinates; the visible area is the visual
      // viewport, which a pinch-zoom or on-screen keyboard can offset.
      const viewport = window.visualViewport;
      const viewTop = viewport?.offsetTop ?? 0;
      const viewLeft = viewport?.offsetLeft ?? 0;
      const viewBottom = viewTop + (viewport?.height ?? window.innerHeight);
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const below = viewBottom - margin - bounds.bottom - gap;
      const above = bounds.top - viewTop - margin - gap;
      const measuredHeight = menu.current?.scrollHeight ?? 0;
      const desiredHeight = Math.min(
        256,
        (measuredHeight > 0 ? measuredHeight : 254) + 2,
      );
      const useAbove = below < desiredHeight && above > below;
      const height = Math.max(0, Math.min(256, useAbove ? above : below));
      const renderedHeight = Math.min(
        height,
        (measuredHeight > 0 ? measuredHeight : height) + 2,
      );
      const width = Math.min(
        bounds.width,
        Math.max(0, viewportWidth - margin * 2),
      );
      const left = Math.max(
        viewLeft + margin,
        Math.min(bounds.left, viewLeft + viewportWidth - width - margin),
      );
      const top = useAbove
        ? Math.max(viewTop + margin, bounds.top - gap - renderedHeight)
        : bounds.bottom + gap;
      setMenuSpace((current) =>
        current.above === useAbove &&
        current.height === height &&
        current.left === left &&
        current.top === top &&
        current.width === width
          ? current
          : { above: useAbove, height, left, top, width },
      );
    };
    place();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(place);
    if (input.current) observer?.observe(input.current);
    if (panel) observer?.observe(panel);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [open, matches.length]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = menu.current;
    const option = panel?.querySelector<HTMLElement>(
      '[role="option"].is-active',
    );
    if (!panel || !option) return;
    const bounds = option.getBoundingClientRect();
    const viewport = panel.getBoundingClientRect();
    if (bounds.top < viewport.top) panel.scrollTop -= viewport.top - bounds.top;
    else if (bounds.bottom > viewport.bottom)
      panel.scrollTop += bounds.bottom - viewport.bottom;
  }, [open, activeIndex]);

  function openMenu() {
    setPortalHost(input.current?.closest("dialog") ?? document.body);
    setOpen(true);
  }

  function closeMenu(refocus = false) {
    if (refocus && input.current && document.activeElement !== input.current) {
      suppressFocusOpen.current = true;
      input.current.focus();
      suppressFocusOpen.current = false;
    }
    setOpen(false);
  }

  const root = useRef<HTMLDivElement>(null);

  useDismissable({
    open,
    containerRef: menu,
    triggerRef: root,
    onClose: (reason) => {
      closeMenu(reason === "escape");
    },
    priority: 3,
    restoreFocus: false,
  });

  function choose(choice: ReferenceChoice) {
    onChange(choice.id);
    error.clear();
    setQuery(choice.label);
    closeMenu(true);
  }

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
        setActiveIndex(0);
      } else {
        setActiveIndex((index) =>
          Math.min(index + 1, Math.max(matches.length - 1, 0)),
        );
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && open && matches[activeIndex]) {
      event.preventDefault();
      choose(matches[activeIndex]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    }
  }

  const supportsPopover =
    typeof HTMLElement !== "undefined" &&
    typeof HTMLElement.prototype.showPopover === "function";

  return (
    <div
      ref={root}
      className="field reference-picker"
      data-field={fieldName}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (
          next instanceof Node &&
          (event.currentTarget.contains(next) || menu.current?.contains(next))
        ) {
          return;
        }
        closeMenu();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.target === input.current) return;
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }}
    >
      <FieldLabel htmlFor={inputId} required={required}>
        {label}
      </FieldLabel>
      <div className="reference-control">
        {name && <input type="hidden" name={name} value={value} />}
        <input
          id={inputId}
          ref={input}
          role="combobox"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-describedby={describedBy(
            help !== undefined && help !== null && help !== false
              ? helpId
              : undefined,
            selected?.retired && retiredId,
            externalDescription,
            error.describedBy,
          )}
          aria-invalid={error.describedBy !== undefined || undefined}
          aria-expanded={open}
          aria-activedescendant={
            open && matches[activeIndex]
              ? `${listId}-${matches[activeIndex].id}`
              : undefined
          }
          placeholder={
            choicesState?.status === "loading"
              ? t("referencePicker.loadingChoices")
              : placeholder
          }
          autoComplete="off"
          disabled={disabled || waiting}
          required={required && !value}
          aria-required={required || undefined}
          value={value && selected ? selected.label : query}
          onFocus={() => {
            if (suppressFocusOpen.current) {
              suppressFocusOpen.current = false;
              return;
            }
            if (openOnFocus) openMenu();
          }}
          onClick={() => {
            openMenu();
          }}
          onChange={(event) => {
            typing.current = true;
            setQuery(event.currentTarget.value);
            onChange("");
            setActiveIndex(0);
            openMenu();
          }}
          onKeyDown={keyboard}
        />
        {open &&
          portalHost &&
          createPortal(
            <div
              className="reference-menu"
              ref={menu}
              popover={supportsPopover ? "manual" : undefined}
              data-placement={menuSpace.above ? "above" : "below"}
              style={{
                left: `${String(menuSpace.left)}px`,
                top: `${String(menuSpace.top)}px`,
                width: menuSpace.width
                  ? `${String(menuSpace.width)}px`
                  : undefined,
                maxHeight: `min(16rem, ${String(menuSpace.height)}px)`,
              }}
              onBlur={(event) => {
                const next = event.relatedTarget;
                if (
                  next instanceof Node &&
                  (event.currentTarget.contains(next) ||
                    root.current?.contains(next))
                ) {
                  return;
                }
                closeMenu();
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                closeMenu(true);
              }}
            >
              <ul id={listId} role="listbox">
                {matches.map((choice, index) => (
                  <li
                    id={`${listId}-${choice.id}`}
                    role="option"
                    aria-selected={choice.id === value}
                    className={index === activeIndex ? "is-active" : undefined}
                    key={choice.id}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onMouseEnter={() => {
                      setActiveIndex(index);
                    }}
                    onClick={() => {
                      choose(choice);
                    }}
                  >
                    <span className="reference-choice-label">
                      <BotanicalName
                        label={choice.label}
                        scientificName={choice.scientificName}
                      />
                      {choice.retired
                        ? ` (${choice.inactiveLabel ?? t("referencePicker.retired")})`
                        : ""}
                    </span>
                    {choice.description && (
                      <small className="reference-choice-context">
                        {choice.description}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
              {matches.length === 0 && (
                <p>{t("referencePicker.noMatchingReferences")}</p>
              )}
              {onCreate && (
                <button
                  type="button"
                  className="reference-create"
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    setOpen(false);
                    onCreate(query.trim());
                  }}
                >
                  {query.trim()
                    ? `${createLabel} “${query.trim()}”`
                    : createLabel}
                </button>
              )}
            </div>,
            portalHost,
          )}
      </div>
      {help && <FieldHelp id={helpId}>{help}</FieldHelp>}
      {choicesState?.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p>{t("referencePicker.couldNotLoadChoices")}</p>
          <button type="button" onClick={choicesState.retry}>
            {t("referencePicker.retryChoices")}
          </button>
        </div>
      )}
      {selected?.retired && (
        <small id={retiredId}>
          {t("referencePicker.currentSelectionIs", {
            value: selected.inactiveLabel ?? "retired",
          })}
        </small>
      )}
      <FieldError id={error.errorId} messages={error.messages} />
    </div>
  );
}
