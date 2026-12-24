import { useRef, useState, type SyntheticEvent } from "react";

import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { WriteOnly } from "../components/WriteOnly";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import type { IdentityAbout, SpeciesArticle } from "./aboutApi";
import { languageName } from "./aboutLanguage";
import { useArticleChoice } from "./useArticleChoice";

const t = getT(identityAboutCatalog);

type Chosen = (about: IdentityAbout, language: string | null) => void;

function ChoiceDialog({
  identityId,
  csrfToken,
  languages,
  language: first,
  onChosen,
  onClose,
}: {
  identityId: string;
  csrfToken: string;
  languages: string[];
  language: string;
  onChosen: Chosen;
  onClose: () => void;
}) {
  // The page behind can switch language while the dialog is open.
  const [opened] = useState(first);
  const [language, setLanguage] = useState(first);
  const [article, setArticle] = useState("");
  const {
    choose,
    pending: fetching,
    error,
    setError,
  } = useArticleChoice(identityId, csrfToken, onChosen);
  const pending = fetching !== null;
  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    isDirty: () => article.trim() !== "" || language !== opened,
    onClose,
  });

  async function save(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!article.trim()) setError(t("choice.empty"));
    else if (await choose(language, article)) onClose();
  }

  return (
    <>
      {discardDialog}
      <TaskDialog
        className="context-dialog"
        title={t("choice.heading")}
        dismissOnBackdrop
        onClose={dismiss}
      >
        <FormLayout
          errors={error ? [{ field: "article", message: error }] : []}
          pending={pending}
          onSubmit={(event) => void save(event)}
          header={<h2>{t("choice.heading")}</h2>}
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={dismiss}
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
              {pending ? t("choice.saving") : t("choice.save")}
            </button>
          }
        >
          <Field
            name="article"
            label={t("choice.field")}
            help={t("choice.help")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                autoComplete="off"
                maxLength={2048}
                value={article}
                disabled={pending}
                onChange={(event) => {
                  setArticle(event.target.value);
                }}
              />
            )}
          </Field>
          {languages.length > 1 && (
            <Field name="language" label={t("choice.language")}>
              {(control) => (
                <select
                  {...control}
                  value={language}
                  disabled={pending}
                  onChange={(event) => {
                    setLanguage(event.target.value);
                  }}
                >
                  {languages.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </FormLayout>
      </TaskDialog>
    </>
  );
}

/** Lets the owner read another Wikipedia article than the one Wikidata names, and go back. */
export function IdentityArticleChoice({
  identityId,
  csrfToken,
  article,
  languages,
  onChosen,
}: {
  identityId: string;
  csrfToken: string;
  article: SpeciesArticle | null;
  languages: string[];
  onChosen: Chosen;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const back = useArticleChoice(identityId, csrfToken, onChosen);
  const language = article?.language ?? languages.at(0);
  if (language === undefined) return null;
  const choices = languages.includes(language)
    ? languages
    : [language, ...languages];
  return (
    <WriteOnly>
      <div className="identity-about__check">
        {article?.chosen && (
          <>
            <p>{t("choice.chosen")}</p>
            <button
              type="button"
              className="button--secondary"
              disabled={back.pending !== null}
              onClick={() =>
                void back.choose(language, null).then((saved) => {
                  // The button goes away with the choice.
                  if (saved) trigger.current?.focus();
                })
              }
            >
              {back.pending !== null ? t("choice.saving") : t("choice.back")}
            </button>
            <p role="status" className="identity-about__meta">
              {back.error}
            </p>
          </>
        )}
        <button
          ref={trigger}
          type="button"
          className="button--secondary"
          onClick={() => {
            setOpen(true);
          }}
        >
          {t("choice.open")}
        </button>
      </div>
      {open && (
        <ChoiceDialog
          identityId={identityId}
          csrfToken={csrfToken}
          languages={choices}
          language={language}
          onChosen={onChosen}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </WriteOnly>
  );
}
