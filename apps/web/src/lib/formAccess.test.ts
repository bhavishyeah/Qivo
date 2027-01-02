import { describe, expect, it } from "vitest";
import {
  attendanceCsv,
  csvCell,
  generateAccessCode,
  isIdentityMode,
  normalizeDomainInput,
  parseEntriesCsv,
  parseEntriesText,
  STRENGTH_LINES,
} from "./formAccess";

describe("parseEntriesText", () => {
  it("splits on lines, commas, semicolons and tabs and drops blanks", () => {
    expect(parseEntriesText("a@x.com, b@x.com;c@x.com\r\n\r\n d@x.com\te@x.com ")).toEqual([
      "a@x.com",
      "b@x.com",
      "c@x.com",
      "d@x.com",
      "e@x.com",
    ]);
  });
});

describe("parseEntriesCsv", () => {
  it("uses the first column when there is no known header", () => {
    expect(parseEntriesCsv("2021-CS-014,Asha\n2021-CS-015,Ravi\n")).toEqual(["2021-CS-014", "2021-CS-015"]);
  });

  it("uses the column headed email and skips the header row", () => {
    expect(parseEntriesCsv("Name,Email\nAsha,asha@x.com\nRavi,ravi@x.com")).toEqual(["asha@x.com", "ravi@x.com"]);
  });

  it("recognises roll and registration headers, quotes and a BOM", () => {
    expect(parseEntriesCsv('\uFEFFname,"Roll No"\n"Rao, Asha","21 CS 1"\n')).toEqual(["21 CS 1"]);
    expect(parseEntriesCsv("Registration Number\nR1\nR2")).toEqual(["R1", "R2"]);
  });

  it("handles CRLF and empty input", () => {
    expect(parseEntriesCsv("email\r\na@x.com\r\n\r\nb@x.com\r\n")).toEqual(["a@x.com", "b@x.com"]);
    expect(parseEntriesCsv("")).toEqual([]);
  });
});

describe("normalizeDomainInput", () => {
  it("accepts domains with or without @ and rejects junk", () => {
    expect(normalizeDomainInput(" @College.EDU.in ")).toBe("college.edu.in");
    expect(normalizeDomainInput("college.edu")).toBe("college.edu");
    expect(normalizeDomainInput("localhost")).toBeNull();
    expect(normalizeDomainInput("a b.com")).toBeNull();
    expect(normalizeDomainInput("x@y.com")).toBeNull();
  });
});

describe("csv output", () => {
  it("guards formulas and quotes cells", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(attendanceCsv([{ label: "R1" }, { label: "R,2" }])).toBe('roll number\r\nR1\r\n"R,2"\r\n');
  });
});

describe("misc", () => {
  it("generates an 8 character code from the safe alphabet", () => {
    expect(generateAccessCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });

  it("flags identity modes and has one strength line per mode", () => {
    expect(isIdentityMode("domain")).toBe(true);
    expect(isIdentityMode("email_list")).toBe(true);
    expect(isIdentityMode("roll_list")).toBe(false);
    expect(Object.keys(STRENGTH_LINES).sort()).toEqual(["anyone", "code", "domain", "email_list", "roll_list"]);
  });
});
