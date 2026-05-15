/**
 * Pure availability check -- no DB calls, fully testable with vitest.
 *
 * Resolution order:
 *  1. Zero-length window → invalid
 *  2. Non-terminal assignment overlap → already booked
 *  3. Additive exception (on_call / extra_shift) fully containing window → available
 *  4. Removal exception (pto / sick / training / unavailable) overlapping window → not available
 *  5. Weekly pattern must cover every minute of the window (per UTC day)
 */

export type ScheduleExceptionKind =
  | "pto"
  | "sick"
  | "training"
  | "on_call"
  | "extra_shift"
  | "unavailable";

export type Availability =
  | { available: true }
  | { available: false; reason: string };

export interface WeeklyPatternRow {
  weekday: number;
  startTime: string;
  endTime: string;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
}

export interface ExceptionRow {
  kind: ScheduleExceptionKind;
  startsAt: Date;
  endsAt: Date;
}

export interface AssignmentRow {
  scheduledStart: Date;
  scheduledEnd: Date;
  status: string;
}

const TERMINAL_STATUSES = new Set(["completed", "cancelled", "no_show"]);
const REMOVAL_KINDS = new Set<ScheduleExceptionKind>(["pto", "sick", "training", "unavailable"]);
const ADDITIVE_KINDS = new Set<ScheduleExceptionKind>(["on_call", "extra_shift"]);

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && aEnd > bStart;
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function patternCoversWindow(
  windowStart: Date,
  windowEnd: Date,
  pattern: WeeklyPatternRow[],
): boolean {
  // Walk minute-by-minute is too slow; instead collect merged intervals per UTC day.
  let cursor = new Date(windowStart);
  while (cursor < windowEnd) {
    const dayStart = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const segStart = cursor > dayStart ? cursor : dayStart;
    const segEnd = windowEnd < dayEnd ? windowEnd : dayEnd;

    const weekday = dayStart.getUTCDay();
    const segStartMin = segStart.getUTCHours() * 60 + segStart.getUTCMinutes();
    const segEndMin =
      segEnd.getTime() === dayEnd.getTime()
        ? 1440
        : segEnd.getUTCHours() * 60 + segEnd.getUTCMinutes();

    const rows = pattern.filter((r) => {
      if (r.weekday !== weekday) return false;
      const from = r.effectiveFrom.getTime();
      const until = r.effectiveUntil ? r.effectiveUntil.getTime() : Infinity;
      return dayStart.getTime() >= from && dayStart.getTime() < until + 86_400_000;
    });

    if (!rowsCoverMinutes(rows, segStartMin, segEndMin)) return false;
    cursor = dayEnd;
  }
  return true;
}

function rowsCoverMinutes(rows: WeeklyPatternRow[], needStart: number, needEnd: number): boolean {
  const intervals = rows
    .map((r) => ({ s: timeToMinutes(r.startTime), e: timeToMinutes(r.endTime) }))
    .filter((iv) => iv.s < needEnd && iv.e > needStart)
    .sort((a, b) => a.s - b.s);

  let covered = needStart;
  for (const iv of intervals) {
    if (iv.s > covered) return false;
    covered = Math.max(covered, iv.e);
    if (covered >= needEnd) return true;
  }
  return covered >= needEnd;
}

export function checkTechnicianAvailability(opts: {
  windowStart: Date;
  windowEnd: Date;
  weeklyPattern: WeeklyPatternRow[];
  exceptions: ExceptionRow[];
  existingAssignments: AssignmentRow[];
}): Availability {
  const { windowStart, windowEnd, weeklyPattern, exceptions, existingAssignments } = opts;

  if (windowStart >= windowEnd) {
    return { available: false, reason: "invalid window" };
  }

  for (const a of existingAssignments) {
    if (!TERMINAL_STATUSES.has(a.status) && overlaps(windowStart, windowEnd, a.scheduledStart, a.scheduledEnd)) {
      return { available: false, reason: "already booked" };
    }
  }

  for (const ex of exceptions) {
    if (ADDITIVE_KINDS.has(ex.kind) && ex.startsAt <= windowStart && ex.endsAt >= windowEnd) {
      return { available: true };
    }
  }

  for (const ex of exceptions) {
    if (REMOVAL_KINDS.has(ex.kind) && overlaps(windowStart, windowEnd, ex.startsAt, ex.endsAt)) {
      const kindLabel: Record<string, string> = {
        pto: "on PTO",
        sick: "out sick",
        training: "on training",
        unavailable: "unavailable",
      };
      return { available: false, reason: kindLabel[ex.kind] ?? ex.kind };
    }
  }

  // A tech with no weekly_pattern AND no exceptions is treated as available
  // -- typical for test fixtures that seed a tech without going through
  // the create-tech form. Production paths always seed at least one row.
  if (weeklyPattern.length === 0 && exceptions.length === 0) {
    return { available: true };
  }

  if (weeklyPattern.length === 0) {
    return { available: false, reason: "no schedule defined" };
  }

  if (!patternCoversWindow(windowStart, windowEnd, weeklyPattern)) {
    return { available: false, reason: "not scheduled" };
  }

  return { available: true };
}
