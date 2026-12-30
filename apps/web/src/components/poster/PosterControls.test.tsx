// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PosterControls, type DetailsState } from "./PosterControls";

const DETAILS: DetailsState = {
  tagline: "",
  startsAt: "",
  venue: "",
  subheading: "",
  marqueeText: "",
  marqueeEnabled: true,
  texture: true,
  showFree: true,
  seatsLabel: "limited",
  fonts: {},
};

function setup(over: Partial<React.ComponentProps<typeof PosterControls>> = {}) {
  const onDetails = vi.fn();
  const utils = render(
    <MemoryRouter>
      <PosterControls
        size="story"
        layout="plum"
        details={DETAILS}
        errors={{}}
        accent={undefined}
        readOnly={false}
        eventName="Farewell 2027 Survey"
        eventSource="form"
        eventDate={null}
        notes={[]}
        feeText="Free"
        capacityEnabled={false}
        seatsText={undefined}
        seatsNote=""
        editorHref="/forms/f1/edit"
        onSize={() => undefined}
        onLayout={() => undefined}
        onDetails={onDetails}
        {...over}
      />
    </MemoryRouter>,
  );
  return { ...utils, onDetails };
}

afterEach(cleanup);

describe("PosterControls", () => {
  it("groups the controls and opens only Content on phones", () => {
    setup();
    for (const name of ["Content", "Style", "Fonts", "Extras"]) expect(screen.getByText(name, { selector: "summary" })).toBeTruthy();
    const open = (name: string) => (screen.getByText(name, { selector: "summary" }).parentElement as HTMLDetailsElement).open;
    expect(open("Content")).toBe(true);
    expect(open("Style")).toBe(false);
    expect(open("Fonts")).toBe(false);
    expect(open("Extras")).toBe(false);
  });

  it("offers numeric seat options only when seat capacity is on", () => {
    const { rerender } = setup();
    expect(screen.queryByRole("radio", { name: "Seats left" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Total seats" })).toBeNull();
    expect(screen.getByText(/not shown \(no seat limit\)/)).toBeTruthy();
    rerender(
      <MemoryRouter>
        <PosterControls
          size="story" layout="plum" details={DETAILS} errors={{}} accent={undefined} readOnly={false} eventName="x"
          eventSource="form" eventDate={null} notes={[]} feeText="Free" capacityEnabled seatsText="Limited seats" seatsNote=""
          editorHref="/" onSize={() => undefined} onLayout={() => undefined} onDetails={() => undefined}
        />
      </MemoryRouter>,
    );
    for (const name of ["Limited seats", "Seats left", "Total seats", "Hide"]) expect(screen.getByRole("radio", { name })).toBeTruthy();
  });

  it("explains the snapshot only for Seats left and shows the live-read note", () => {
    setup({ capacityEnabled: true, details: { ...DETAILS, seatsLabel: "left" }, seatsNote: "Could not read the live count, showing Limited seats." });
    expect(screen.getByText(/snapshot taken when the poster is drawn or downloaded/)).toBeTruthy();
    expect(screen.getByText(/Could not read the live count/)).toBeTruthy();
    cleanup();
    setup({ capacityEnabled: true });
    expect(screen.queryByText(/snapshot/)).toBeNull();
  });

  it("shows the Free switch only when the fee is exactly Free and reports changes", () => {
    const { onDetails } = setup();
    fireEvent.click(screen.getByRole("switch", { name: /Show "Free" label/ }));
    expect(onDetails).toHaveBeenCalledWith({ ...DETAILS, showFree: false });
    cleanup();
    setup({ feeText: "\u20B91,500" });
    expect(screen.queryByRole("switch", { name: /Show "Free" label/ })).toBeNull();
  });

  it("marquee text shows the default as placeholder and is disabled when the marquee is off", () => {
    setup();
    const input = screen.getByLabelText("Marquee text") as HTMLInputElement;
    expect(input.placeholder).toContain("REGISTER NOW");
    expect(input.placeholder).toContain("FAREWELL 2027 SURVEY");
    expect(input.disabled).toBe(false);
    cleanup();
    setup({ details: { ...DETAILS, marqueeEnabled: false } });
    expect((screen.getByLabelText("Marquee text") as HTMLInputElement).disabled).toBe(true);
  });

  it("has the sub-heading field with a counter and the four font pickers", () => {
    const { onDetails } = setup({ details: { ...DETAILS, subheading: "Hello" } });
    expect(screen.getByText("5/100")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Sub-heading"), { target: { value: "Hello there" } });
    expect(onDetails).toHaveBeenCalledWith({ ...DETAILS, subheading: "Hello there" });
    for (const label of ["Tagline font", "Title font", "Sub-heading font", "Details font"]) expect(screen.getByLabelText(label)).toBeTruthy();
  });

  it("shows validation errors for the new fields", () => {
    setup({ errors: { subheading: "Keep the sub-heading to 100 characters.", marqueeText: "Keep the marquee text to 60 characters." } });
    expect(screen.getByText("Keep the sub-heading to 100 characters.")).toBeTruthy();
    expect(screen.getByText("Keep the marquee text to 60 characters.")).toBeTruthy();
  });
});
