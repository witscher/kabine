// Local date and time from requests: impossible dates and times are rejected.
import { describe, expect, it } from "vitest";
import { isLocalDateTime } from "../worker/lib/time";

describe("isLocalDateTime", () => {
  it("accepts real dates and times", () => {
    for (const s of ["2026-12-14T18:30", "2028-02-29T00:00", "2026-03-29T02:30", "2026-12-31T23:59"]) expect(isLocalDateTime(s), s).toBe(true);
  });

  it("rejects impossible ones", () => {
    for (const s of ["2026-02-30T10:00", "2027-02-29T10:00", "2026-13-01T10:00", "2026-04-31T10:00", "2026-12-14T24:00", "2026-12-14T25:00", "2026-12-14T10:60", "2026-00-10T10:00", "2026-12-14 10:00", "2026-12-14T1:00"]) {
      expect(isLocalDateTime(s), s).toBe(false);
    }
  });
});
