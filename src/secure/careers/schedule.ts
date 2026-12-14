/**
 * Job application-window scheduling (mirrors the hero-banner scheduling idea).
 *
 * Boundary values come in two flavours:
 *  - Legacy date-only saves — exact UTC midnights from YYYY-MM-DD inputs. These
 *    are treated as whole IST calendar days: the job is visible from 00:00 IST on
 *    the open date through 23:59:59 IST on the closing date.
 *  - New datetime saves (admin datetime-local picker) — real instants stored with
 *    an explicit +05:30 offset, compared against the clock directly so the
 *    selected time is honoured worldwide.
 *
 * Jobs with no dates have no window — they stay visible while status is OPEN.
 */

export type JobSchedulePhase = "upcoming" | "live" | "expired";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const istDayIndex = (time: number): number => Math.floor((time + IST_OFFSET_MS) / DAY_MS);

const parseBoundary = (value?: Date | string | null): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
};

const isDateOnlyInstant = (date: Date): boolean => date.getTime() % DAY_MS === 0;

export const getJobSchedulePhase = (
  job: { applicationOpenDate?: Date | string | null; applicationClosingDate?: Date | string | null },
  now: number = Date.now()
): JobSchedulePhase => {
  const open = parseBoundary(job.applicationOpenDate);
  const close = parseBoundary(job.applicationClosingDate);
  const today = istDayIndex(now);

  if (open) {
    if (isDateOnlyInstant(open)) {
      if (today < istDayIndex(open.getTime())) return "upcoming";
    } else if (now < open.getTime()) {
      return "upcoming";
    }
  }

  if (close) {
    if (isDateOnlyInstant(close)) {
      if (today > istDayIndex(close.getTime())) return "expired";
    } else if (now > close.getTime()) {
      return "expired";
    }
  }

  return "live";
};

export const isJobWithinSchedule = (
  job: { applicationOpenDate?: Date | string | null; applicationClosingDate?: Date | string | null },
  now: number = Date.now()
): boolean => getJobSchedulePhase(job, now) === "live";

