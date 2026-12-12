import { describe, expect, it } from "vitest";
import { optionalCardDigits } from "./credit-card";

describe("optional card digits", () => {
  it("allows an empty field and stores no digits", () => {
    expect(optionalCardDigits.parse("")).toBeNull();
  });
  it("preserves four digits including leading zeros", () => {
    expect(optionalCardDigits.parse("0012")).toBe("0012");
  });
  it("rejects incomplete or nonnumeric digits", () => {
    for (const value of ["123", "12345", "abcd"]) {
      expect(optionalCardDigits.safeParse(value).success).toBe(false);
    }
  });
});