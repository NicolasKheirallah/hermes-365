import { describe, expect, it } from "vitest";
import {
  getUnhandledRejectionCount,
  incrementUnhandledRejections,
} from "../services/integration/src/rejection-counter.js";

describe("unhandled rejection counter", () => {
  it("increments monotonically and reads back", () => {
    const before = getUnhandledRejectionCount();
    expect(incrementUnhandledRejections()).toBe(before + 1);
    expect(incrementUnhandledRejections()).toBe(before + 2);
    expect(getUnhandledRejectionCount()).toBe(before + 2);
  });
});
