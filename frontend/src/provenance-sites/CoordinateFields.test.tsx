import { expectInvalidField } from "../components/form/formTestHelpers";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { FormLayout } from "../components/form/FormLayout";
import { collectErrors, type FormError } from "../components/form/formErrors";
import { CoordinateFields } from "./CoordinateFields";
afterEach(cleanup);
function Harness({ save }: { save: (lat: string, lon: string) => void }) {
  const [errors, setErrors] = useState<FormError[]>([]);
  const [values, setValues] = useState({
    lat: "38.166666666667",
    lon: "13.350123456789",
  });
  return (
    <FormLayout
      errors={errors}
      onSubmit={(event) => {
        event.preventDefault();
        const found = collectErrors(event.currentTarget);
        setErrors(found);
        if (!found.length) save(values.lat, values.lon);
      }}
      submit={<button type="submit">Save</button>}
    >
      <CoordinateFields
        latitude={values.lat}
        longitude={values.lon}
        disabled={false}
        onChange={(lat, lon) => {
          setValues({ lat, lon });
        }}
      />
    </FormLayout>
  );
}
test("toggling coordinate modes alone preserves original decimal precision", async () => {
  const user = userEvent.setup(),
    save = vi.fn();
  render(<Harness save={save} />);
  await user.click(screen.getByLabelText("Degrees / minutes / seconds"));
  expect(
    screen.getByLabelText("Degrees", { selector: "#site-latitude-degrees" }),
  ).toHaveValue(38);
  await user.click(screen.getByLabelText("Decimal degrees"));
  expect(screen.getByLabelText("Latitude (WGS84 decimal)")).toHaveValue(
    38.166666666667,
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledWith("38.166666666667", "13.350123456789");
});
test("DMS submits signed decimals and marks invalid boundary combinations", async () => {
  const user = userEvent.setup(),
    save = vi.fn();
  render(<Harness save={save} />);
  await user.click(screen.getByLabelText("Degrees / minutes / seconds"));
  await user.selectOptions(
    screen.getByLabelText("Hemisphere", {
      selector: "#site-latitude-direction",
    }),
    "S",
  );
  await user.selectOptions(
    screen.getByLabelText("Hemisphere", {
      selector: "#site-longitude-direction",
    }),
    "W",
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledOnce();
  expect(Number(save.mock.calls[0][0])).toBe(-38.166667);
  const degrees = screen.getByLabelText("Degrees", {
    selector: "#site-latitude-degrees",
  });
  await user.clear(degrees);
  await user.type(degrees, "90");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(degrees, /zero minutes/i);
  expect(save).toHaveBeenCalledOnce();
});
