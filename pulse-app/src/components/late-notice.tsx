import type { AttToday } from "@/lib/use-attendance";
import { clockTime, clockTimeShort } from "@/lib/time-format";
import "./late-notice.css";

// Home's late notice (the user's ask, 3 Dec 2026): after a late start today (past the grace
// minutes, not covered by a permission or a lead's excuse), a line moves across the top of Home
// all day. It greets you by name ("Hello Ashwin, good morning!"), says when you came in and how
// many minutes late, then this week's late starts and minutes, and this month's (4 Dec 2026).
// Only you see yours; a day started on time shows nothing (server/src/routes/attendance.js lateWeek).
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const andList = (w: string[]) => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`);
// 42 → "42 min", 82 → "1 hr 22 min", 120 → "2 hr"
const minsText = (m: number) => {
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} hr${r ? ` ${r} min` : ""}` : `${r} min`;
};
const starts = (n: number) => `${n} late start${n === 1 ? "" : "s"}`;

// hello: Home's greeting for the hour ("Good morning"; "Good night" after midnight, left out)
export function lateWords(att: AttToday | null, name = "", hello = ""): string | null {
  const lw = att?.lateWeek;
  if (!att || !lw?.today) return null;
  const hi = `Hello${name ? ` ${name}` : ""}${hello && hello !== "Good night" ? `, ${hello.toLowerCase()}` : ""}!`;
  const at = lw.checkInAt ? clockTime(lw.checkInAt) : null;
  // in only after the office closed: say so; the whole office day counts as late
  const closed = att.me?.afterHours ? clockTimeShort(`${att.date}T${att.me.afterHours}:00+05:30`) : null;
  const mins = lw.lateMinutes > 0 ? minsText(lw.lateMinutes) : null;
  const today = closed
    ? `You came in${at ? ` at ${at}` : ""} today, after the office closed at ${closed}${mins ? `, so it counts as ${mins} late` : ""}.`
    : `You were ${mins ? `${mins} ` : ""}late today${at ? ` (in at ${at})` : ""}.`;
  const n = lw.days.length;
  const days = lw.days.map((d) => (d === att.date ? "today" : DAY[new Date(`${d}T12:00:00Z`).getUTCDay()]));
  const weekMins = lw.weekMinutes ?? lw.lateMinutes;
  const week = n <= 1
    ? `This week: just today, ${minsText(weekMins)}.`
    : `This week: ${starts(n)} (${andList(days)}), ${minsText(weekMins)} in all.`;
  const k = lw.monthDays ?? 0;
  const month = k > 0 ? ` This month: ${starts(k)}, ${minsText(lw.monthMinutes ?? 0)}${k > 1 ? " in all" : ""}.` : "";
  return `${hi} ${today} ${week}${month} Let's be on time next time, and this note goes away. You've got this!`;
}

export function LateNotice({ att, name, hello }: { att: AttToday | null; name?: string; hello?: string }) {
  const text = lateWords(att, name, hello);
  if (!text) return null;
  // the same pace whatever the length: about a fifth of a second a letter
  const pace = { animationDuration: `${Math.max(24, Math.round(text.length * 0.21))}s` };
  return (
    <div className="ln-bar" role="status">
      <span className="ln-tag">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" />
        </svg>
        Late start
      </span>
      {/* the words twice, one after the other, so the line runs on without a gap; read once */}
      <div className="ln-track">
        <div className="ln-run" style={pace}>
          <span>{text}</span>
          <span aria-hidden="true">{text}</span>
        </div>
      </div>
    </div>
  );
}
