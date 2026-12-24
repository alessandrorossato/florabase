import { useId, useRef, useState, type SyntheticEvent } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { useAnnounce } from "../components/announcer/context";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import { formErrorsFrom, type FormError } from "../components/form/formErrors";
import { TaskDialog } from "../components/TaskDialog";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { WriteOnly } from "../components/WriteOnly";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import {
  getIdentityAbout,
  putIdentityNotes,
  type IdentityAbout,
} from "./aboutApi";

const t = getT(identityAboutCatalog);

type Notes = IdentityAbout["notes"];

export const MAX_NOTES_LENGTH = 20_000;

function NotesDialog({
  identityId,
  notes,
  csrfToken,
  onAbout,
  onClose,
}: {
  identityId: string;
  notes: Notes;
  csrfToken: string;
  onAbout: (about: IdentityAbout) => void;
  onClose: () => void;
}) {
  const { capability, sessionExpired } = useAuth();
  const announce = useAnnounce();
  // What the owner started from: the page behind can change while the dialog is open.
  const [start] = useState(notes);
  const [text, setText] = useState(notes?.text ?? "");
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const guard = useUnsavedChangesGuard({ title: t("notes.discardTitle") });

  const close = () => {
    if (!pending) guard.confirm(text !== (start?.text ?? ""), onClose);
  };

  async function save(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setErrors([]);
    try {
      const about = await putIdentityNotes(
        identityId,
        text,
        start?.updated_at ?? null,
        csrfToken,
        capability,
      );
      onAbout(about);
      announce(t("notes.saved"));
      onClose();
    } catch (error: unknown) {
      setPending(false);
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else if (error instanceof ApiError && error.status === 409) {
        setErrors([{ field: null, message: t("notes.changedElsewhere") }]);
        // Show the other version behind the dialog; the text typed here stays.
        getIdentityAbout(identityId, capability).then(onAbout, () => undefined);
      } else
        setErrors(formErrorsFrom(error, { fallback: t("notes.saveFailed") }));
    }
  }

  return (
    <>
      {guard.dialog}
      <TaskDialog
        className="context-dialog"
        title={t("notes.heading")}
        onClose={close}
      >
        <FormLayout
          errors={errors}
          pending={pending}
          onSubmit={(event) => void save(event)}
          header={<h2>{t("notes.heading")}</h2>}
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={close}
            >
              {t("notes.cancel")}
            </button>
          }
          submit={
            <button
              type="submit"
              className="button--primary"
              disabled={pending}
            >
              {pending ? t("notes.saving") : t("notes.save")}
            </button>
          }
        >
          <Field name="text" label={t("notes.field")} help={t("notes.help")}>
            {(control) => (
              <textarea
                {...control}
                rows={12}
                maxLength={MAX_NOTES_LENGTH}
                value={text}
                disabled={pending}
                onChange={(event) => {
                  setText(event.target.value);
                }}
              />
            )}
          </Field>
        </FormLayout>
      </TaskDialog>
    </>
  );
}

/** The owner's own text about the species. Plain text, apart from everything a source writes. */
export function IdentityNotes({
  identityId,
  notes,
  csrfToken,
  editable,
  onAbout,
}: {
  identityId: string;
  notes: Notes;
  csrfToken: string;
  editable: boolean;
  onAbout: (about: IdentityAbout) => void;
}) {
  const headingId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  return (
    <section
      className="identity-about__box identity-about__box--notes"
      aria-labelledby={headingId}
    >
      <h2 id={headingId}>{t("notes.heading")}</h2>
      <p className="identity-about__meta">{t("notes.hint")}</p>
      {notes ? (
        <p className="identity-about__notes">{notes.text}</p>
      ) : (
        <p>{t("notes.empty")}</p>
      )}
      {editable && (
        <WriteOnly>
          <button
            ref={trigger}
            type="button"
            className="button--secondary"
            onClick={() => {
              setEditing(true);
            }}
          >
            {notes ? t("notes.edit") : t("notes.add")}
          </button>
        </WriteOnly>
      )}
      {editing && (
        <NotesDialog
          identityId={identityId}
          notes={notes}
          csrfToken={csrfToken}
          onAbout={onAbout}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </section>
  );
}
