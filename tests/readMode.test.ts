import { describe, expect, it } from "vitest";
import { READ_FILTER, READ_MODES, parseReadMode } from "../src/core/readMode";

describe("readMode", () => {
  it("parses stored values, defaulting to normal", () => {
    expect(parseReadMode("night")).toBe("night");
    expect(parseReadMode("sepia")).toBe("sepia");
    expect(parseReadMode(null)).toBe("normal");
    expect(parseReadMode("x")).toBe("normal");
  });
  it("has a filter for every mode and none for normal", () => {
    expect(READ_MODES.map((m) => m.key).every((k) => k in READ_FILTER)).toBe(true);
    expect(READ_FILTER.normal).toBe("none");
    expect(READ_FILTER.night).toContain("invert(1)");
  });
});
