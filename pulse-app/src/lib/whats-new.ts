// Settings › About Echo: what's new, release by release, newest first. Add a
// release here whenever the version in server/package.json (and
// pulse-app/package.json) goes up — a few plain lines, the way the team would say it.
export type Release = { version: string; date: string; notes: string[] };

export const RELEASES: Release[] = [
  {
    version: "1.1",
    date: "2026-12-03",
    notes: [
      "Pods: each month's pods with their own chat, which anyone in the pod can create",
      "Pod goals: set by the Team Leads and Managers, who also type in the review numbers; the pod sees them on its Pods page",
      "Ad Tracker and Strategy pages, and the pod review chain (Pod lead, then Team Lead, then Manager)",
      "Goals: team goal credit, carried work, and time that fills missed goals; Set goals names each brand and marks the person's pod mates",
      "Attendance: break times, late-start points, and permission times for late starts and early ends",
      "Team Chat: voice messages, a sound for new messages, and desktop pop-ups",
      "Scheduling: Today's desk, brand short names and filters, and Home's Need to schedule box",
      "Widgets: Pomodoro and Focus Mode",
    ],
  },
  {
    version: "1.0",
    date: "2026-10-26",
    notes: [
      "Knowledge Hub: SOPs, brand guidelines and training in one place",
      "Page access: what each position can see and change, page by page",
      "Social and Ads in the sidebar, each with its pages as tabs",
      "Ads performance: every ad's results, by editor and by team",
      "Scheduling: post dates, links due in two days, and credit for scheduling",
      "Analytics keeps a post's numbers when Instagram or Facebook doesn't answer, and now saves them day by day",
    ],
  },
];
