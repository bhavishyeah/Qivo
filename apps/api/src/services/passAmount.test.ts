import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PASS_AMOUNT_PAISE, getPassAmountPaise } from "./razorpay.js";

describe("getPassAmountPaise", () => {
  const saved = process.env.RAZORPAY_PASS_AMOUNT;
  afterEach(() => {
    if (saved === undefined) delete process.env.RAZORPAY_PASS_AMOUNT;
    else process.env.RAZORPAY_PASS_AMOUNT = saved;
  });

  it("defaults to 9900 paise (Rs 99) when unset or blank", () => {
    delete process.env.RAZORPAY_PASS_AMOUNT;
    expect(getPassAmountPaise()).toBe(9900);
    expect(DEFAULT_PASS_AMOUNT_PAISE).toBe(9900);
    process.env.RAZORPAY_PASS_AMOUNT = "  ";
    expect(getPassAmountPaise()).toBe(9900);
  });

  it("uses a valid integer >= 100", () => {
    process.env.RAZORPAY_PASS_AMOUNT = "14900";
    expect(getPassAmountPaise()).toBe(14900);
  });

  it("rejects non-integers and amounts under 100 paise", () => {
    for (const bad of ["99", "99.5", "abc", "-500", "1e4"]) {
      process.env.RAZORPAY_PASS_AMOUNT = bad;
      expect(() => getPassAmountPaise()).toThrow(/at least 100/);
    }
  });
});
