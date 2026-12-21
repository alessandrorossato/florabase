import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./form.css";

const t = getT(componentsCatalog);

/** Where the user is in a flow whose steps really follow each other. */
export function FormSteps({
  steps,
  current,
  label = t("form.steps"),
}: {
  steps: string[];
  /** Zero-based index of the open step. */
  current: number;
  /** Names the list where a page has more than one. */
  label?: string;
}) {
  return (
    <div className="form-steps">
      <p className="eyebrow">
        {t("form.stepOf", {
          current: String(current + 1),
          total: String(steps.length),
        })}
      </p>
      <ol aria-label={label}>
        {steps.map((step, index) => (
          <li key={step} aria-current={index === current ? "step" : undefined}>
            {step}
          </li>
        ))}
      </ol>
    </div>
  );
}
