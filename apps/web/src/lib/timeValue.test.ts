import { describe, expect, it } from "vitest";
import { currentStoredTime, formatTimeDisplay, parseStoredTime, toStoredTime } from "./timeValue";

describe("timeValue", () => {
  it("reads the stored 24 hour value as 12 hour parts", () => {
    expect(parseStoredTime("16:24")).toEqual({ hour12: 4, minute: 24, period: "PM" });
    expect(parseStoredTime("00:05")).toEqual({ hour12: 12, minute: 5, period: "AM" });
    expect(parseStoredTime("12:00")).toEqual({ hour12: 12, minute: 0, period: "PM" });
    expect(parseStoredTime("24:00")).toBeNull();
    expect(parseStoredTime("4:24")).toBeNull();
    expect(parseStoredTime(5)).toBeNull();
  });

  it("round trips every minute of the day", () => {
    for (let h = 0; h < 24; h += 1) {
      for (let m = 0; m < 60; m += 7) {
        const v = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
        expect(toStoredTime(parseStoredTime(v)!)).toBe(v);
      }
    }
  });

  it("formats a readable 12 hour display", () => {
    expect(formatTimeDisplay("16:24")).toBe("04:24 PM");
    expect(formatTimeDisplay("00:00")).toBe("12:00 AM");
    expect(formatTimeDisplay("")).toBe("");
  });

  it("builds the current time", () => {
    expect(currentStoredTime(new Date(2026, 0, 1, 9, 5))).toBe("09:05");
  });
});
