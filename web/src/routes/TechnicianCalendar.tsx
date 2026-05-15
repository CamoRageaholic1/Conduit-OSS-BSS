import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { useTechnician, useTechnicianSchedule, useTechnicianAssignments } from "../api/hooks";
import type { DispatchDetail, ScheduleException, WeeklySlot } from "../api/types";

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const EXCEPTION_LABELS: Record<string, string> = {
  pto: "PTO",
  sick: "Sick",
  training: "Training",
  on_call: "On call",
  extra_shift: "Extra shift",
  unavailable: "Unavailable",
};

export function TechnicianCalendar() {
  const { id } = useParams<{ id: string }>();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());

  const { data: techData, isLoading: techLoading } = useTechnician(id);
  const { data: scheduleData } = useTechnicianSchedule(id);

  const monthStart = new Date(Date.UTC(year, month, 1));
  const monthEnd = new Date(Date.UTC(year, month + 1, 1));

  const { data: assignmentsData } = useTechnicianAssignments(id, {
    from: monthStart.toISOString(),
    to: monthEnd.toISOString(),
  });

  if (techLoading) return <div>Loading...</div>;
  if (!techData) return <div>Not found</div>;
  const tech = techData.data;

  const prevMonth = () => {
    if (month === 0) { setYear(y => y - 1); setMonth(11); }
    else setMonth(m => m - 1);
  };
  const nextMonth = () => {
    if (month === 11) { setYear(y => y + 1); setMonth(0); }
    else setMonth(m => m + 1);
  };
  const toToday = () => { setYear(now.getFullYear()); setMonth(now.getMonth()); };

  const pattern: WeeklySlot[] = scheduleData?.data?.weekly_pattern ?? [];
  const exceptions: ScheduleException[] = scheduleData?.data?.exceptions ?? [];
  const assignments: DispatchDetail[] = (assignmentsData?.data ?? []) as DispatchDetail[];

  const days = buildCalendarDays(year, month);

  return (
    <div>
      <div className="page-header">
        <h1>
          {tech.first_name} {tech.last_name} — Calendar
        </h1>
        <Link to={`/technicians/${id}`} className="muted">← back to technician</Link>
      </div>

      <div className="calendar-nav">
        <button type="button" className="secondary" onClick={prevMonth}>Prev</button>
        <button type="button" className="secondary" onClick={toToday}>Today</button>
        <button type="button" className="secondary" onClick={nextMonth}>Next</button>
        <span style={{ marginLeft: "0.5rem", fontWeight: 600 }}>
          {MONTH_NAMES[month]} {year}
        </span>
      </div>

      <div className="calendar-month">
        {WEEKDAY_NAMES.map((d) => (
          <div key={d} className="calendar-weekday-header">{d}</div>
        ))}
        {days.map((day) => {
          if (!day) return <div key={Math.random()} className="calendar-day calendar-day-empty" />;

          const dateStr = toDateStr(year, month, day);
          const utcDay = new Date(Date.UTC(year, month, day));
          const weekday = utcDay.getUTCDay();
          const isToday = dateStr === toDateStr(now.getFullYear(), now.getMonth(), now.getDate());

          const patternRow = pattern.find((r) => {
            if (r.weekday !== weekday) return false;
            const from = new Date(r.effective_from).getTime();
            const until = r.effective_until ? new Date(r.effective_until).getTime() : Infinity;
            return utcDay.getTime() >= from && utcDay.getTime() <= until;
          });

          const dayExceptions = exceptions.filter((ex) => {
            const s = new Date(ex.starts_at);
            const e = new Date(ex.ends_at);
            return s < new Date(Date.UTC(year, month, day + 1)) && e > utcDay;
          });

          const dayAssignments = assignments.filter((a) => {
            const s = new Date(a.scheduled_start);
            return s >= utcDay && s < new Date(Date.UTC(year, month, day + 1));
          });

          const isOff = !patternRow && dayExceptions.every((e) => !["on_call", "extra_shift"].includes(e.kind));

          return (
            <div key={day} className={`calendar-day${isOff ? " calendar-day-off" : ""}${isToday ? " calendar-day-today" : ""}`}>
              <div className="calendar-day-number">{day}</div>
              {patternRow && (
                <div className="calendar-band" title={`${patternRow.start_time}–${patternRow.end_time}`}>
                  {patternRow.start_time.slice(0, 5)}–{patternRow.end_time.slice(0, 5)}
                </div>
              )}
              {dayExceptions.map((ex) => (
                <div
                  key={ex.id}
                  className={`calendar-exception calendar-exception-${ex.kind}`}
                  title={ex.notes ?? ex.kind}
                >
                  {EXCEPTION_LABELS[ex.kind] ?? ex.kind}
                </div>
              ))}
              {dayAssignments.map((a) => (
                <Link
                  key={a.id}
                  to={`/dispatch/${a.id}`}
                  className={`calendar-assignment dispatch-status-${a.status}`}
                  title={a.ticket_subject}
                >
                  {new Date(a.scheduled_start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  {" "}{a.ticket_subject?.slice(0, 16)}
                </Link>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function buildCalendarDays(year: number, month: number): (number | null)[] {
  const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (number | null)[] = Array(firstDay).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function toDateStr(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
