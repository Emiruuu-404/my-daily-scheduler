/**
 * Natural Language Parser for PH Personal Daily Scheduler (English + Taglish)
 * Zero external dependencies — handles:
 *  - Relative times: "in 2 hours drink water", "in 30 mins take meds"
 *  - Weekdays (EN & TL): "sa Friday 7pm dinner", "next Monday 10am meeting", "sa linggo 9am"
 *  - Month + Day: "Dec 28 2pm haircut", "Jan 5 9am checkup", "12/28 2pm haircut"
 *  - Recurring rules: "every Friday 8am pay bills", "every 15th pay rent", "every day 7am stretch"
 *  - Today / Tomorrow / Bukas + 12h/24h times
 *  - Intent detection: show_schedule, history, clear, delete_natural, edit_natural, next_milestone, schedule
 */

const WEEKDAY_MAP = {
  sun: 0, sunday: 0, linggo: 0,
  mon: 1, monday: 1, lunes: 1,
  tue: 2, tues: 2, tuesday: 2, martes: 2,
  wed: 3, wednesday: 3, miyerkules: 3, myerkules: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, huwebes: 4, webes: 4,
  fri: 5, friday: 5, biyernes: 5, byernes: 5,
  sat: 6, saturday: 6, sabado: 6,
};

const DAY_TO_ICAL = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// Longest-first patterns so "friday" always matches before "fri", "january" before "jan", etc.
const WEEKDAY_PATTERN = Object.keys(WEEKDAY_MAP)
  .sort((a, b) => b.length - a.length)
  .join('|');

const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MONTH_PATTERN = Object.keys(MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .join('|');

export function shiftPhDate(phNow, daysDelta) {
  const dt = new Date(Date.UTC(phNow.year, phNow.month - 1, phNow.day + daysDelta));
  const pad = (v) => String(v).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function extractTimeFromStr(str) {
  const m12 = str.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (m12) {
    let h = Number(m12[1]);
    const m = Number(m12[2] || 0);
    const mer = m12[3].toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  const m24 = str.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m24) {
    return `${String(Number(m24[1])).padStart(2, '0')}:${m24[2]}`;
  }
  return null;
}

export function detectNaturalIntent(text) {
  const lower = text.toLowerCase().trim();

  // Natural delete / cancel intent
  if (/^(delete|remove|cancel|del)\s+.+/i.test(lower)) {
    return { type: 'delete_natural' };
  }

  // Natural edit / reschedule / rename intent
  if (/^(move|resched|reschedule|edit|change|rename)\s+.+\s+(to|sa)\s+.+/i.test(lower)) {
    return { type: 'edit_natural' };
  }

  // Clear Telegram chat messages (never touches Google Calendar history!)
  if (/^(clear|clean)\s*(all|chat|chats|messages|screen)?$/i.test(lower)) {
    return { type: 'clear' };
  }

  // Asking about history / logs / weekly stats / streaks
  if (/\b(history|logs?|stats?|streaks?|report|completed|natapos)\b/.test(lower)) {
    return { type: 'history' };
  }

  // Asking about today's or tomorrow's schedule (English & Taglish)
  if (
    /\b(schedule|sched|tasks?|agenda|gagawin|ganap|list)\b/.test(lower) &&
    (/\b(what|whats|what's|show|list|check|view|get|my|ano|anong|meron|today|ngayon|tomorrow|bukas)\b/.test(lower) ||
      lower.endsWith('?'))
  ) {
    const isTomorrow = /\b(tomorrow|bukas|tmrw|tom)\b/.test(lower);
    return { type: 'show_schedule', dayOffset: isTomorrow ? 1 : 0 };
  }

  // Asking about monthsary / anniversary
  if (
    /\b(monthsary|montsary|anniversary|anniv)\b/.test(lower) &&
    (/\b(next|when|kailan|kelan|what|check|show)\b/.test(lower) || lower.endsWith('?'))
  ) {
    return { type: 'next_milestone' };
  }

  // Any other question without a time or relative offset -> never schedule as a task
  const hasTime =
    /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b([01]?\d|2[0-3]):[0-5]\d\b|\b(in|after)\s+\d+/i.test(lower);
  if (
    !hasTime &&
    (lower.endsWith('?') ||
      /^(what|what's|whats|when|where|how|who|why|ano|anong|kailan|kelan|paano|show|list)\b/i.test(lower))
  ) {
    return { type: 'help' };
  }

  return { type: 'schedule' };
}

/**
 * Parse natural English/Taglish scheduling text into structured event data.
 * Returns { title, dateStr, startTime, duration, recurrenceRules, recurrenceLabel } or null.
 */
export function parseNaturalSchedule(rawInput, phNow) {
  let text = rawInput.replace(/^\/add(@\w+)?\s*/i, '').trim();
  if (!text) return null;

  let dateStr = phNow.dateStr;
  let startTime = null;
  let recurrenceRules = null;
  let recurrenceLabel = null;

  // 1. Check relative time: "in 2 hours drink water", "in 30 mins take meds", "after 1 hr stretch"
  const relMatch = text.match(
    /\b(?:in|after)\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i
  );
  if (relMatch) {
    const amount = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    const addMins = unit.startsWith('h') ? Math.round(amount * 60) : Math.round(amount);
    const totalMins = phNow.minutesSinceMidnight + addMins;
    const dayOverflow = Math.floor(totalMins / (24 * 60));
    const remMins = totalMins % (24 * 60);
    const h = Math.floor(remMins / 60);
    const m = remMins % 60;
    dateStr = shiftPhDate(phNow, dayOverflow);
    startTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    text = text.replace(relMatch[0], ' ');
  }

  // 2. Check recurring patterns:
  //    - "every day ..." / "daily ..."
  //    - "every 15th ..." / "every 1st ..."
  //    - "every Friday ..." / "every Mon Wed Fri ..."
  const everyDayMatch = text.match(/\b(every\s*day|araw[\s-]*araw|daily)\b/i);
  if (everyDayMatch) {
    recurrenceRules = ['RRULE:FREQ=DAILY'];
    recurrenceLabel = 'Daily';
    text = text.replace(everyDayMatch[0], ' ');
  } else {
    const everyMonthDayMatch = text.match(/\bevery\s+(\d{1,2})(?:st|nd|rd|th)\b/i);
    if (everyMonthDayMatch) {
      const md = Math.min(31, Math.max(1, Number(everyMonthDayMatch[1])));
      recurrenceRules = [`RRULE:FREQ=MONTHLY;BYMONTHDAY=${md}`];
      recurrenceLabel = `Monthly (every ${md})`;
      // Set start date to this month's md (or next month if already past)
      const pad = (v) => String(v).padStart(2, '0');
      if (phNow.day <= md) {
        dateStr = `${phNow.year}-${pad(phNow.month)}-${pad(md)}`;
      } else {
        const nextM = phNow.month === 12 ? 1 : phNow.month + 1;
        const nextY = phNow.month === 12 ? phNow.year + 1 : phNow.year;
        dateStr = `${nextY}-${pad(nextM)}-${pad(md)}`;
      }
      text = text.replace(everyMonthDayMatch[0], ' ');
    } else {
      const everyWeekMatch = text.match(
        new RegExp(`\\bevery\\s+((?:\\b(?:${WEEKDAY_PATTERN})\\b(?:\\s*(?:,|and|&|\\s)\\s*)?)+)`, 'i')
      );
      if (everyWeekMatch) {
        const matchedWords = everyWeekMatch[1]
          .toLowerCase()
          .match(new RegExp(`\\b(?:${WEEKDAY_PATTERN})\\b`, 'gi'));
        if (matchedWords && matchedWords.length > 0) {
          const dows = [...new Set(matchedWords.map((w) => WEEKDAY_MAP[w.toLowerCase()]))].sort(
            (a, b) => a - b
          );
          recurrenceRules = [`RRULE:FREQ=WEEKLY;BYDAY=${dows.map((d) => DAY_TO_ICAL[d]).join(',')}`];
          recurrenceLabel = `Weekly (${dows.map((d) => DAY_TO_ICAL[d]).join(', ')})`;
          // Start on next matching day of week so Google Calendar doesn't create a stray first event
          for (let add = 0; add < 7; add++) {
            if (dows.includes((phNow.dayOfWeek + add) % 7)) {
              dateStr = shiftPhDate(phNow, add);
              break;
            }
          }
          text = text.replace(everyWeekMatch[0], ' ');
        }
      }
    }
  }

  // 3. Explicit dates (only if not already a recurring date)
  if (!recurrenceRules) {
    // ISO YYYY-MM-DD
    const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (isoMatch) {
      dateStr = isoMatch[1];
      text = text.replace(isoMatch[0], ' ');
    } else {
      // Month name + Day: "Dec 28", "January 5", "sa Jan 12"
      const mdMatch = text.match(
        new RegExp(`(?:\\b(?:on|sa)\\s+)?\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'i')
      );
      if (mdMatch) {
        const m = MONTH_MAP[mdMatch[1].toLowerCase()];
        const d = Number(mdMatch[2]);
        let y = mdMatch[3] ? Number(mdMatch[3]) : phNow.year;
        // If month/day already passed this year and no explicit year given, roll to next year
        if (!mdMatch[3] && (m < phNow.month || (m === phNow.month && d < phNow.day))) {
          y += 1;
        }
        const pad = (v) => String(v).padStart(2, '0');
        dateStr = `${y}-${pad(m)}-${pad(d)}`;
        text = text.replace(mdMatch[0], ' ');
      } else {
        // MM/DD format: "12/28"
        const slashMatch = text.match(/(?:\b(?:on|sa)\s+)?\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
        if (slashMatch) {
          const m = Number(slashMatch[1]);
          const d = Number(slashMatch[2]);
          if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            let y = slashMatch[3]
              ? slashMatch[3].length === 2
                ? 2000 + Number(slashMatch[3])
                : Number(slashMatch[3])
              : phNow.year;
            if (!slashMatch[3] && (m < phNow.month || (m === phNow.month && d < phNow.day))) {
              y += 1;
            }
            const pad = (v) => String(v).padStart(2, '0');
            dateStr = `${y}-${pad(m)}-${pad(d)}`;
            text = text.replace(slashMatch[0], ' ');
          }
        } else if (/\b(tomorrow|bukas|tmrw|tom)\b/i.test(text)) {
          dateStr = shiftPhDate(phNow, 1);
          text = text.replace(/\b(tomorrow|bukas|tmrw|tom)\b/gi, ' ');
        } else if (/\b(today|ngayon|mamaya)\b/i.test(text)) {
          dateStr = phNow.dateStr;
          text = text.replace(/\b(today|ngayon|mamaya)\b/gi, ' ');
        } else {
          // Weekday: "sa Friday", "next Monday", "on Saturday"
          const wdMatch = text.match(
            new RegExp(`(?:\\b(next|this|on|sa)\\s+)?\\b(${WEEKDAY_PATTERN})\\b`, 'i')
          );
          if (wdMatch) {
            const modifier = (wdMatch[1] || '').toLowerCase();
            const targetDow = WEEKDAY_MAP[wdMatch[2].toLowerCase()];
            let delta = (targetDow - phNow.dayOfWeek + 7) % 7;
            if (modifier === 'next') {
              delta = delta === 0 ? 7 : delta + 7;
            } else if (delta === 0) {
              delta = 7; // Default to upcoming occurrence if saying "sa Tuesday" on Tuesday
            }
            dateStr = shiftPhDate(phNow, delta);
            text = text.replace(wdMatch[0], ' ');
          }
        }
      }
    }
  }

  // 4. Extract clock time if not already set by relative time
  if (!startTime) {
    const m12 = text.match(/(?:\b(?:at|sa|ng)\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (m12) {
      let h = Number(m12[1]);
      const m = Number(m12[2] || 0);
      const mer = m12[3].toLowerCase();
      if (mer === 'pm' && h < 12) h += 12;
      if (mer === 'am' && h === 12) h = 0;
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        startTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        text = text.replace(m12[0], ' ');
      }
    } else {
      const m24 = text.match(/(?:\b(?:at|sa|ng)\s+)?\b([01]?\d|2[0-3]):([0-5]\d)\b/);
      if (m24) {
        startTime = `${String(Number(m24[1])).padStart(2, '0')}:${m24[2]}`;
        text = text.replace(m24[0], ' ');
      }
    }
  }

  // Clean up leading filler words like "remind me to", "pa-remind"
  text = text
    .replace(/^(?:remind\s+me\s+(?:to\s+)?|pa[\s-]*remind\s+(?:ng\s+)?)/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[-,:.\s]+|[-,:.\s]+$/g, '')
    .trim();

  if (!text) return null;
  const cleanTitle = text.charAt(0).toUpperCase() + text.slice(1);

  return {
    title: cleanTitle,
    dateStr,
    startTime,
    duration: 30,
    recurrenceRules,
    recurrenceLabel,
  };
}
