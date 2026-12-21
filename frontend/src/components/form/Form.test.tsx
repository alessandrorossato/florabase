import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../../auth/AuthProvider";
import { Field, FieldGroup } from "./Field";
import { FormLayout, FormSection } from "./FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "./formErrors";
import { expectInvalidField } from "./formTestHelpers";

afterEach(cleanup);

const spec: FormErrorSpec = {
  fallback: "Could not save.",
  aliases: { "material.seed_lot": "", common_names: "names" },
  codes: { location_not_found: "location_id" },
  codeMessages: { location_not_found: "Choose another location." },
};
const failure = (status: number, detail: unknown) =>
  new ApiError(status, null, { detail });

describe("formErrorsFrom", () => {
  test("reads every error of a 422, nested and in lists", () => {
    expect(
      formErrorsFrom(
        failure(422, [
          {
            loc: ["body", "label"],
            type: "string_too_long",
            msg: "x",
            ctx: { max_length: 255 },
          },
          {
            loc: ["body", "quantity", "value"],
            type: "greater_than",
            msg: "x",
            ctx: { gt: 0 },
          },
          {
            loc: ["body", "common_names", 1, "name"],
            type: "value_error",
            msg: "Value error, Value must not be blank",
          },
          {
            loc: ["body"],
            type: "value_error",
            msg: "Value error, Give both.",
          },
        ]),
        spec,
      ),
    ).toEqual([
      { field: "label", message: "Use at most 255 characters." },
      { field: "quantity.value", message: "Enter a value greater than 0." },
      { field: "names.1.name", message: "Value must not be blank" },
      { field: null, message: "Give both." },
    ]);
  });
  test("maps a code by table, never by its sentence", () => {
    expect(
      formErrorsFrom(
        failure(404, {
          code: "location_not_found",
          message: "Location not found",
        }),
        spec,
      ),
    ).toEqual([{ field: "location_id", message: "Choose another location." }]);
    expect(
      formErrorsFrom(
        failure(409, { code: "other", message: "The location changed" }),
        spec,
      ),
    ).toEqual([{ field: null, message: "The location changed" }]);
  });
  test("keeps a plain string and falls back for anything else", () => {
    expect(formErrorsFrom(failure(409, "Revoke a token first."), spec)).toEqual(
      [{ field: null, message: "Revoke a token first." }],
    );
    expect(formErrorsFrom(new Error("network"), spec)).toEqual([
      { field: null, message: "Could not save." },
    ]);
    expect(formErrorsFrom(failure(422, []), spec)).toEqual([
      { field: null, message: "Could not save." },
    ]);
    expect(
      formErrorsFrom(
        failure(503, { code: "taxonomy_unavailable", message: "Try later." }),
        spec,
      ),
    ).toEqual([{ field: null, message: "Try later." }]);
    expect(formErrorsFrom(failure(500, "traceback"), spec)).toEqual([
      { field: null, message: "Could not save." },
    ]);
    expect(
      formErrorsFrom(failure(403, "x"), { ...spec, forbidden: "Not allowed." }),
    ).toEqual([{ field: null, message: "Not allowed." }]);
  });
});

function Example({ serverErrors }: { serverErrors?: FormError[] }) {
  const [errors, setErrors] = useState<FormError[]>([]);
  const [label, setLabel] = useState("typed");
  return (
    <FormLayout
      errors={errors}
      submit={<button type="submit">Save</button>}
      onSubmit={(event) => {
        event.preventDefault();
        setErrors(serverErrors ?? collectErrors(event.currentTarget));
      }}
    >
      <FormSection id="main" title="Essentials">
        <Field name="name" label="Name" help="As on the packet" required>
          {(control) => <input {...control} />}
        </Field>
        <Field name="label" label="Label">
          {(control) => (
            <input
              {...control}
              value={label}
              onChange={(event) => {
                setLabel(event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <FieldGroup name="quantity" label="Quantity">
          <Field name="quantity.value" label="Amount">
            {(control) => <input {...control} type="number" min="1" />}
          </Field>
        </FieldGroup>
        <details>
          <summary>More</summary>
          <Field name="notes" label="Notes">
            {(control) => <textarea {...control} />}
          </Field>
        </details>
      </FormSection>
    </FormLayout>
  );
}

function FormLayoutWithNative({ children }: { children: ReactNode }) {
  const [errors, setErrors] = useState<FormError[]>([]);
  return (
    <FormLayout
      errors={errors}
      submit={<button type="submit">Save</button>}
      onSubmit={(event) => {
        event.preventDefault();
        setErrors(collectErrors(event.currentTarget));
      }}
    >
      {children}
    </FormLayout>
  );
}

test("an empty required field is marked, described, focused and explained once", async () => {
  render(<Example />);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  const name = screen.getByLabelText("Name");
  await expectInvalidField(name, "Enter a value.");
  expect(name).toHaveAccessibleDescription(
    expect.stringContaining("As on the packet") as string,
  );
  // One error on a field needs no summary.
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("spaces do not satisfy a required field", async () => {
  render(<Example />);
  await userEvent.type(screen.getByLabelText("Name"), "   ");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(screen.getByLabelText("Name"), "Enter a value.");
});

test("a malformed email or address is explained in plain words", async () => {
  render(
    <FormLayoutWithNative>
      <Field name="email" label="Email">
        {(control) => <input {...control} type="email" defaultValue="nope" />}
      </Field>
    </FormLayoutWithNative>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(
    screen.getByLabelText("Email"),
    "Enter a complete email address.",
  );
});

test("several server errors: summary of field names, focus on the first in page order", async () => {
  render(
    <Example
      serverErrors={[
        { field: "quantity.value", message: "Too small." },
        { field: "label", message: "Too long." },
        { field: "gone.field", message: "Not on this form." },
      ]}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(screen.getByLabelText("Label"), "Too long.");
  await expectInvalidField(screen.getByLabelText("Amount"), "Too small.", {
    focused: false,
  });
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Not on this form.");
  expect(alert).toHaveTextContent("2 fields need attention");
  expect(alert).not.toHaveTextContent("Too long.");
  await userEvent.click(screen.getByRole("button", { name: "Amount" }));
  expect(screen.getByLabelText("Amount")).toHaveFocus();
  expect(screen.getByLabelText("Label")).toHaveValue("typed");
});

test("an error on a path inside a group reaches the group and its controls", async () => {
  render(
    <Example
      serverErrors={[
        { field: "quantity.is_approximate", message: "Pick one." },
      ]}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(screen.getByLabelText("Amount"), "Pick one.");
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "3" } });
  expect(screen.queryByText("Pick one.")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Amount")).not.toHaveAttribute("aria-invalid");
});

test("an error without a field is shown at the top and takes focus", async () => {
  render(
    <Example serverErrors={[{ field: null, message: "Refresh first." }]} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Refresh first.");
  expect(screen.getByRole("alert")).toHaveFocus();
});

test("a closed disclosure opens for the field inside it", async () => {
  render(<Example serverErrors={[{ field: "notes", message: "Too long." }]} />);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(screen.getByLabelText("Notes"), "Too long.");
  expect(screen.getByText("More").closest("details")).toHaveAttribute("open");
});

test("the form components never read a message to decide something", () => {
  const folder = join(process.cwd(), "src/components/form");
  for (const file of readdirSync(folder).filter(
    (name) => /\.tsx?$/.test(name) && !/test/i.test(name),
  ))
    expect(readFileSync(join(folder, file), "utf8")).not.toMatch(
      /(msg|message)\)?\s*\.(match|includes|startsWith|toLower)/,
    );
});

test("the action bar stays above a phone's soft keyboard", () => {
  const viewport = Object.assign(new EventTarget(), {
    height: window.innerHeight,
    offsetTop: 0,
  });
  vi.stubGlobal("visualViewport", viewport);
  render(
    <FormLayout onSubmit={vi.fn()} submit={<button type="submit">Save</button>}>
      <p>Fields</p>
    </FormLayout>,
  );
  const bar = screen
    .getByRole("button", { name: "Save" })
    .closest(".form-layout__actions");
  expect(bar).not.toHaveAttribute("style");
  act(() => {
    viewport.height = window.innerHeight - 300;
    viewport.dispatchEvent(new Event("resize"));
  });
  expect(bar).toHaveStyle({ insetBlockEnd: "300px" });
  vi.unstubAllGlobals();
});
