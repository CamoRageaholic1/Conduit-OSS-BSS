import { describe, expect, it } from "vitest";
import {
  checkTechnicianAvailability,
  type WeeklyPatternRow,
  type ExceptionRow,
  type AssignmentRow,
} from "./technician-availability.js";

const MON_8AM = new Date("2030-06-03T08:00:00Z"); // Monday
const MON_9AM = new Date("2030-06-03T09:00:00Z");
const MON_5PM = new Date("2030-06-03T17:00:00Z");
const MON_6PM = new Date("2030-06-03T18:00:00Z");
const SAT_10AM = new Date("2030-06-08T10:00:00Z");
const SAT_11AM = new Date("2030-06-08T11:00:00Z");

function monFriPattern(): WeeklyPatternRow[] {
  return [1, 2, 3, 4, 5].map((weekday) => ({
    weekday,
    startTime: "08:00",
    endTime: "17:00",
    effectiveFrom: new Date("2020-01-01"),
    effectiveUntil: null,
  }));
}

function noAssignments(): AssignmentRow[] {
  return [];
}

function noExceptions(): ExceptionRow[] {
  return [];
}

describe("checkTechnicianAvailability", () => {
  it("returns available for a window inside Mon-Fri 8-5", () => {
    const result = checkTechnicianAvailability({
      windowStart: MON_9AM,
      windowEnd: MON_5PM,
      weeklyPattern: monFriPattern(),
      exceptions: noExceptions(),
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(true);
  });

  it("returns invalid window when start === end", () => {
    const result = checkTechnicianAvailability({
      windowStart: MON_8AM,
      windowEnd: MON_8AM,
      weeklyPattern: monFriPattern(),
      exceptions: noExceptions(),
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("invalid window");
  });

  it("returns not scheduled for Saturday with Mon-Fri pattern", () => {
    const result = checkTechnicianAvailability({
      windowStart: SAT_10AM,
      windowEnd: SAT_11AM,
      weeklyPattern: monFriPattern(),
      exceptions: noExceptions(),
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("not scheduled");
  });

  it("returns on PTO when a PTO exception covers the window", () => {
    const exceptions: ExceptionRow[] = [{
      kind: "pto",
      startsAt: new Date("2030-06-03T00:00:00Z"),
      endsAt: new Date("2030-06-03T23:59:00Z"),
    }];
    const result = checkTechnicianAvailability({
      windowStart: MON_9AM,
      windowEnd: MON_5PM,
      weeklyPattern: monFriPattern(),
      exceptions,
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("on PTO");
  });

  it("on_call exception fully containing window overrides no-Saturday-pattern", () => {
    const exceptions: ExceptionRow[] = [{
      kind: "on_call",
      startsAt: new Date("2030-06-08T09:00:00Z"),
      endsAt: new Date("2030-06-08T12:00:00Z"),
    }];
    const result = checkTechnicianAvailability({
      windowStart: SAT_10AM,
      windowEnd: SAT_11AM,
      weeklyPattern: monFriPattern(),
      exceptions,
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(true);
  });

  it("returns already booked when a non-terminal assignment overlaps", () => {
    const assignments: AssignmentRow[] = [{
      scheduledStart: MON_9AM,
      scheduledEnd: MON_5PM,
      status: "scheduled",
    }];
    const result = checkTechnicianAvailability({
      windowStart: new Date("2030-06-03T10:00:00Z"),
      windowEnd: new Date("2030-06-03T12:00:00Z"),
      weeklyPattern: monFriPattern(),
      exceptions: noExceptions(),
      existingAssignments: assignments,
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("already booked");
  });

  it("returns no schedule defined when weeklyPattern is empty", () => {
    const result = checkTechnicianAvailability({
      windowStart: MON_9AM,
      windowEnd: MON_5PM,
      weeklyPattern: [],
      exceptions: noExceptions(),
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("no schedule defined");
  });

  it("ignores pattern rows whose effectiveFrom is in the future", () => {
    const futurePattern: WeeklyPatternRow[] = [{
      weekday: 1,
      startTime: "08:00",
      endTime: "17:00",
      effectiveFrom: new Date("2099-01-01"),
      effectiveUntil: null,
    }];
    const result = checkTechnicianAvailability({
      windowStart: MON_9AM,
      windowEnd: MON_5PM,
      weeklyPattern: futurePattern,
      exceptions: noExceptions(),
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("not scheduled");
  });

  it("completed/cancelled assignments do not block the window", () => {
    const assignments: AssignmentRow[] = [
      { scheduledStart: MON_9AM, scheduledEnd: MON_5PM, status: "completed" },
      { scheduledStart: MON_9AM, scheduledEnd: MON_5PM, status: "cancelled" },
    ];
    const result = checkTechnicianAvailability({
      windowStart: new Date("2030-06-03T10:00:00Z"),
      windowEnd: new Date("2030-06-03T11:00:00Z"),
      weeklyPattern: monFriPattern(),
      exceptions: noExceptions(),
      existingAssignments: assignments,
    });
    expect(result.available).toBe(true);
  });

  it("window outside scheduled hours returns not scheduled", () => {
    const result = checkTechnicianAvailability({
      windowStart: MON_5PM,
      windowEnd: MON_6PM,
      weeklyPattern: monFriPattern(),
      exceptions: noExceptions(),
      existingAssignments: noAssignments(),
    });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toBe("not scheduled");
  });
});
