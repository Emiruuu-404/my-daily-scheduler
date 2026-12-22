/**
 * Personal Fixed Daily Schedule & Special Milestones (PH Time / Asia/Manila)
 *
 * Single source of truth shared between:
 *  - dayGLANCE Web Dashboard (auto-seeds recurring tasks on first load)
 *  - Vercel API routes (/api/telegram-remind, /api/telegram-bot, /api/google-calendar)
 */

export const PERSONAL_TIMEZONE = 'Asia/Manila';
export const UTC_OFFSET_MINUTES = 8 * 60; // UTC+8 (no DST in PH)

// Anchor date: Nov 11, 2026 -> Dec 11, 2026 = 1st Monthsary, Jan 11, 2027 = 2nd Monthsary, Nov 11, 2027 = 1st Anniversary
export const RELATIONSHIP_START_DATE = { year: 2026, month: 11, day: 11 };

// Morning daily digest time (PH time, 24h HH:MM)
export const MORNING_DIGEST_TIME = '07:30';

// Default fixed recurring schedule blocks
// daysOfWeek: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
export const DEFAULT_FIXED_SCHEDULES = [
  {
    id: 'fixed-wakeup-coffee',
    title: 'Wake Up · Black Coffee & Toothbrush',
    startTime: '07:30',
    duration: 30, // 7:30 AM - 8:00 AM
    color: 'bg-amber-600',
    isAllDay: false,
    recurrenceType: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    remindBeforeMinutes: 0, // Exact time (bundled with 7:30 AM Morning Digest)
    notes: 'Morning routine: wake up, drink black coffee, brush teeth.',
    subtasks: [
      { id: 'st-coffee', title: 'Drink black coffee', completed: false },
      { id: 'st-brush', title: 'Toothbrush', completed: false },
    ],
  },
  {
    id: 'fixed-supplements',
    title: 'Creatine + 2 pcs Fish Oil Capsule',
    startTime: '09:00',
    duration: 15, // 9:00 AM - 9:15 AM
    color: 'bg-emerald-600',
    isAllDay: false,
    recurrenceType: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    remindBeforeMinutes: 0, // Exact 9:00 AM ping so you take supplements right away
    notes: 'Daily supplements: 1 scoop creatine + 2 pcs fish oil capsules with water.',
    subtasks: [
      { id: 'st-creatine', title: 'Drink creatine', completed: false },
      { id: 'st-fishoil', title: 'Take 2 pcs fish oil capsule', completed: false },
    ],
  },
  {
    id: 'fixed-gym-mtwfs',
    title: 'Gym Session',
    startTime: '17:00',
    duration: 90, // 5:00 PM - 6:30 PM
    color: 'bg-blue-600',
    isAllDay: false,
    recurrenceType: 'weekly',
    daysOfWeek: [1, 2, 3, 5, 6], // Mon, Tue, Wed, Fri, Sat (MTWFS; Rest: Thu & Sun)
    remindBeforeMinutes: 30, // 4:30 PM heads-up to prep gym bag / pre-workout
    notes: 'Fixed Gym Days: Mon, Tue, Wed, Fri, Sat (Rest: Thu & Sun).',
    subtasks: [],
  },
  {
    id: 'fixed-sunday-mass',
    title: 'Sunday Mass · Church Day',
    startTime: '17:00',
    duration: 60, // 5:00 PM - 6:00 PM
    color: 'bg-purple-600',
    isAllDay: false,
    recurrenceType: 'weekly',
    daysOfWeek: [0], // Sunday only
    remindBeforeMinutes: 60, // 4:00 PM heads-up (1 hr before Mass to get ready & travel)
    notes: 'Sunday Church Day · 5:00 PM Mass (Gym rest day).',
    subtasks: [],
  },
];

/**
 * Format an integer as an English ordinal (1 -> "1st", 2 -> "2nd", 3 -> "3rd", 11 -> "11th", etc.)
 */
export function toOrdinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/**
 * Return current PH date/time parts from any JS Date (UTC-safe on Vercel/GitHub servers).
 */
export function getPhNowParts(date = new Date()) {
  const phMs = date.getTime() + UTC_OFFSET_MINUTES * 60 * 1000;
  const d = new Date(phMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const dayOfWeek = d.getUTCDay(); // 0=Sun..6=Sat
  const pad = (v) => String(v).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek,
    dateStr: `${year}-${pad(month)}-${pad(day)}`,
    timeStr: `${pad(hour)}:${pad(minute)}`,
    minutesSinceMidnight: hour * 60 + minute,
  };
}

/**
 * Compute monthsary / anniversary milestone info for a given PH calendar date.
 * - On the 11th of each month (after 2026-11-11):
 *     - If month === 11 -> "{N}th Anniversary" (daysBefore: 0, isToday: true)
 *     - Else -> "{M}th Monthsary" (e.g., Jan 11, 2027 = 2nd Monthsary)
 * - Anniversary countdown (Nov 4 – Nov 10): everyday reminder for the whole week before (daysBefore: 7..1)
 * - Monthsary countdown (9th & 10th of each non-Nov month): everyday reminder 2 days before (daysBefore: 2..1)
 */
export function getMilestoneForDate(year, month, day) {
  const startMonths = RELATIONSHIP_START_DATE.year * 12 + (RELATIONSHIP_START_DATE.month - 1);
  const targetMonths = year * 12 + (month - 1);
  const diffMonths = targetMonths - startMonths;

  if (diffMonths < 1) return null;

  const isAnniversaryMonth = month === RELATIONSHIP_START_DATE.month && diffMonths % 12 === 0;
  const daysBefore = RELATIONSHIP_START_DATE.day - day;

  // On the 11th (exact milestone day)
  if (daysBefore === 0) {
    if (isAnniversaryMonth) {
      const years = diffMonths / 12;
      return {
        type: 'anniversary',
        isToday: true,
        isEve: false,
        daysBefore: 0,
        label: `${toOrdinal(years)} Anniversary`,
        emoji: '💍',
        count: years,
      };
    }
    return {
      type: 'monthsary',
      isToday: true,
      isEve: false,
      daysBefore: 0,
      label: `${toOrdinal(diffMonths)} Monthsary`,
      emoji: '❤️',
      count: diffMonths,
    };
  }

  // Whole-week everyday reminders before Anniversary (Nov 4..Nov 10 -> daysBefore 7..1)
  if (isAnniversaryMonth && daysBefore >= 1 && daysBefore <= 7) {
    const years = diffMonths / 12;
    return {
      type: 'anniversary',
      isToday: false,
      isEve: daysBefore === 1,
      daysBefore,
      label: `${toOrdinal(years)} Anniversary`,
      emoji: '💍',
      count: years,
    };
  }

  // 2-day everyday reminders before Monthsary (9th & 10th -> daysBefore 2..1)
  if (!isAnniversaryMonth && daysBefore >= 1 && daysBefore <= 2) {
    return {
      type: 'monthsary',
      isToday: false,
      isEve: daysBefore === 1,
      daysBefore,
      label: `${toOrdinal(diffMonths)} Monthsary`,
      emoji: '❤️',
      count: diffMonths,
    };
  }

  return null;
}

/**
 * Return the fixed schedules that apply to a specific dayOfWeek (0=Sun..6=Sat).
 */
export function getFixedSchedulesForDay(dayOfWeek) {
  return DEFAULT_FIXED_SCHEDULES.filter((item) => item.daysOfWeek.includes(dayOfWeek));
}

/**
 * Build dayGLANCE-compatible recurring task templates for auto-seeding into localStorage.
 */
export function buildDayGlanceSeedTemplates(startDateStr = '2026-12-01') {
  const fixedTemplates = DEFAULT_FIXED_SCHEDULES.map((item) => ({
    id: item.id,
    title: item.title,
    startTime: item.startTime,
    duration: item.duration,
    color: item.color,
    isAllDay: item.isAllDay,
    notes: item.notes,
    subtasks: item.subtasks || [],
    completedDates: [],
    exceptions: {},
    recurrence:
      item.recurrenceType === 'daily'
        ? { type: 'daily', startDate: startDateStr }
        : { type: 'weekly', startDate: startDateStr, daysOfWeek: item.daysOfWeek },
  }));

  // Monthly reminder on the 9th (2 days before Monthsary/Anniversary)
  fixedTemplates.push({
    id: 'fixed-monthsary-2days',
    title: 'Reminder: 2 Days Before Monthsary / Anniversary!',
    startTime: '09:00',
    duration: 30,
    color: 'bg-rose-400',
    isAllDay: false,
    notes: '2-day advance reminder para makapag-plano o bumili ng gift bago mag-11th.',
    subtasks: [],
    completedDates: [],
    exceptions: {},
    recurrence: { type: 'monthly', startDate: '2026-12-09', monthDay: 9 },
  });

  // Monthly reminder on the 10th (1 day before Monthsary/Anniversary)
  fixedTemplates.push({
    id: 'fixed-monthsary-eve',
    title: 'Reminder: Monthsary / Anniversary Tomorrow!',
    startTime: '09:00',
    duration: 30,
    color: 'bg-rose-500',
    isAllDay: false,
    notes: '1-day advance reminder para makapag-finalize ng plano bago mag-11th.',
    subtasks: [],
    completedDates: [],
    exceptions: {},
    recurrence: { type: 'monthly', startDate: '2026-12-10', monthDay: 10 },
  });

  // Monthly milestone on the 11th
  fixedTemplates.push({
    id: 'fixed-monthsary-day',
    title: '❤️ Monthsary (Every 11th · Nov 11 Anniversary)',
    startTime: '08:00',
    duration: 60,
    color: 'bg-rose-600',
    isAllDay: true,
    notes: 'Starts Nov 11, 2026 (Jan 11, 2027 = 2nd Monthsary, Nov 11, 2027 = 1st Anniversary).',
    subtasks: [],
    completedDates: [],
    exceptions: {},
    recurrence: { type: 'monthly', startDate: '2026-12-11', monthDay: 11 },
  });

  return fixedTemplates;
}

/**
 * Parse "HH:MM" into minutes since midnight.
 */
export function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const [h, m] = timeStr.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

/**
 * Format "HH:MM" (24h) into "7:30 AM" / "5:00 PM".
 */
export function formatTime12h(timeStr) {
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return timeStr || '';
  const h24 = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}
