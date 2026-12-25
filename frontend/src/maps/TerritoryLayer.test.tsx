import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { TerritoryLayer } from "./TerritoryLayer";

afterEach(cleanup);

test("a drag that starts on a territory moves the map without choosing the territory", () => {
  const choose = vi.fn();
  render(
    <TerritoryLayer
      world={36000}
      frames={[[18663, 12650, 19849, 13894]]}
      label="Test map"
      onContextError={vi.fn()}
    >
      {() => (
        <svg viewBox="0 0 36000 36000">
          <path role="button" aria-label="Italy" d="M0,0z" onClick={choose} />
        </svg>
      )}
    </TerritoryLayer>,
  );
  const italy = screen.getByRole("button", { name: "Italy" });
  const region = screen.getByRole("region", { name: "Test map" });
  const drag = (to: number) => {
    fireEvent.pointerDown(italy);
    fireEvent.mouseDown(italy, {
      button: 0,
      which: 1,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.mouseMove(region, { buttons: 1, clientX: to, clientY: 10 });
    fireEvent.mouseUp(region, { clientX: to, clientY: 10 });
    fireEvent.click(italy, { detail: 1 });
  };
  drag(80);
  expect(choose).not.toHaveBeenCalled();
  drag(10);
  expect(choose).toHaveBeenCalledTimes(1);
});
