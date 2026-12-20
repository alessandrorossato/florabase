import { render } from "@testing-library/react";
import { expect, test } from "vitest";

import { ActionButton, ActionLink } from "./Action";
import { BotanicalName } from "./ReferenceUI";

test("BotanicalName renders inline, title, and label variants with shared botanical-name classes", () => {
  const { container: inlineContainer } = render(
    <BotanicalName
      label="Lavandula angustifolia 'Hidcote'"
      scientificName="Lavandula angustifolia"
    />,
  );
  const inlineItalic = inlineContainer.querySelector("i");
  expect(inlineItalic).toHaveClass(
    "botanical-name",
    "botanical-name--inline",
    "scientific-name",
  );
  expect(inlineContainer.textContent).toBe("Lavandula angustifolia 'Hidcote'");

  const { container: titleContainer } = render(
    <BotanicalName
      label="Lavandula angustifolia"
      scientificName="Lavandula angustifolia"
      variant="title"
    />,
  );
  expect(titleContainer.querySelector("i")).toHaveClass(
    "botanical-name",
    "botanical-name--title",
  );

  const { container: labelContainer } = render(
    <BotanicalName
      label="Lavandula angustifolia"
      scientificName="Lavandula angustifolia"
      variant="label"
    />,
  );
  expect(labelContainer.querySelector("i")).toHaveClass(
    "botanical-name",
    "botanical-name--label",
  );
});

test("BotanicalName preserves verbatim label when scientificName is absent or does not prefix label", () => {
  const { container } = render(
    <BotanicalName label="House mix" scientificName="Lavandula" />,
  );
  expect(container.querySelector("i")).toBeNull();
  expect(container.textContent).toBe("House mix");
});

test("ActionButton and ActionLink emit explicit button--primary for primary variant (F-24)", () => {
  const { container } = render(
    <>
      <ActionButton variant="primary">Create</ActionButton>
      <ActionButton variant="secondary">Cancel</ActionButton>
      <ActionLink href="#/seeds" variant="primary">
        Open seeds
      </ActionLink>
    </>,
  );
  const buttons = container.querySelectorAll("button");
  expect(buttons[0]).toHaveClass("control-action", "button--primary");
  expect(buttons[1]).toHaveClass("control-action", "button--secondary");
  expect(buttons[1]).not.toHaveClass("button--primary");
  expect(container.querySelector("a")).toHaveClass(
    "control-action",
    "button-link",
    "button--primary",
  );
});
