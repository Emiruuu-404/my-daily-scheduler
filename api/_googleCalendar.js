/**
 * Google Calendar REST API v3 helper (zero external dependencies, uses OAuth2 Refresh Token)
 */
import {
  DEFAULT_FIXED_SCHEDULES,
  PERSONAL_TIMEZONE,
  getMilestoneForDate,
  getPhNowParts,
} from '../src/config/personalSchedule.js';

const DAY_TO_ICAL = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function isGoogleCalendarConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REFRESH_TOKEN
  );
}

export function getCalendarId() {
  return process.env.GOOGLE_CALENDAR_ID || 'primary';
}

export async function getGoogleAccessToken() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Missing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, or GOOGLE_REFRESH_TOKEN.');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth error: ${data.error_description || data.error || res.statusText}`);
  }
  return data.access_token;
}

async function gcalFetch(path, { method = 'GET', body, token } = {}) {
  const accessToken = token || (await getGoogleAccessToken());
  const url = `https://www.googleapis.com/calendar/v3${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Google Calendar API error (${res.status}): ${data?.error?.message || res.statusText}`);
  }
  return data;
}

/**
 * List all events on a given PH date (YYYY-MM-DD).
 */
export async function listEventsForDate(dateStr, token) {
  return listEventsInRange(dateStr, dateStr, token);
}

/**
 * List all events across an inclusive PH date range (YYYY-MM-DD to YYYY-MM-DD).
 */
export async function listEventsInRange(startDateStr, endDateStr, token) {
  const calId = encodeURIComponent(getCalendarId());
  const timeMin = encodeURIComponent(`${startDateStr}T00:00:00+08:00`);
  const timeMax = encodeURIComponent(`${endDateStr}T23:59:59+08:00`);
  const data = await gcalFetch(
    `/calendars/${calId}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${timeMin}&timeMax=${timeMax}`,
    { token }
  );
  return data.items || [];
}

/**
 * Find an existing event by private extendedProperty key/value (prevents duplicates).
 */
export async function findEventByPrivateTag(key, value, token) {
  const calId = encodeURIComponent(getCalendarId());
  const prop = encodeURIComponent(`${key}=${value}`);
  const data = await gcalFetch(
    `/calendars/${calId}/events?privateExtendedProperty=${prop}&maxResults=1`,
    { token }
  );
  return (data.items && data.items[0]) || null;
}

function addMinutesToTimeStr(startTime, durationMins) {
  const [h, m] = startTime.split(':').map(Number);
  const total = h * 60 + m + (durationMins || 30);
  const endH = Math.floor(total / 60) % 24;
  const endM = total % 60;
  return `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
}

function nextDateStr(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Create a single or recurring event in Google Calendar (PH Time).
 */
export async function createCalendarEvent(
  {
    title,
    dateStr,
    startTime = '09:00',
    duration = 30,
    notes = '',
    isAllDay = false,
    recurrenceRules = null,
    remindBeforeMinutes = 15,
    privateTags = {},
  },
  token
) {
  const calId = encodeURIComponent(getCalendarId());
  const eventBody = {
    summary: title,
    description: notes,
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: Math.max(0, Number(remindBeforeMinutes) || 0) },
      ],
    },
    ...(Object.keys(privateTags).length > 0
      ? { extendedProperties: { private: privateTags } }
      : {}),
  };

  if (isAllDay) {
    eventBody.start = { date: dateStr };
    eventBody.end = { date: nextDateStr(dateStr) };
  } else {
    const endTime = addMinutesToTimeStr(startTime, duration);
    eventBody.start = { dateTime: `${dateStr}T${startTime}:00+08:00`, timeZone: PERSONAL_TIMEZONE };
    eventBody.end = { dateTime: `${dateStr}T${endTime}:00+08:00`, timeZone: PERSONAL_TIMEZONE };
  }

  if (recurrenceRules && recurrenceRules.length > 0) {
    eventBody.recurrence = recurrenceRules;
  }

  return gcalFetch(`/calendars/${calId}/events`, {
    method: 'POST',
    body: eventBody,
    token,
  });
}

function firstMatchingDateStr(phNow, daysOfWeek) {
  if (!Array.isArray(daysOfWeek) || daysOfWeek.length === 0) return phNow.dateStr;
  for (let add = 0; add < 7; add++) {
    const dow = (phNow.dayOfWeek + add) % 7;
    if (daysOfWeek.includes(dow)) {
      const dt = new Date(Date.UTC(phNow.year, phNow.month - 1, phNow.day + add));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    }
  }
  return phNow.dateStr;
}

/**
 * Idempotently syncs all default fixed daily/weekly schedules + upcoming 12 Monthsaries/Anniversary
 * (including 2-day Monthsary & whole-week Anniversary advance reminders) into Google Calendar.
 */
export async function syncFixedSchedulesToCalendar() {
  const token = await getGoogleAccessToken();
  const phNow = getPhNowParts();
  const created = [];
  const skipped = [];

  // 1. Fixed daily & weekly recurring blocks
  for (const item of DEFAULT_FIXED_SCHEDULES) {
    const existing = await findEventByPrivateTag('personalSchedulerId', item.id, token);
    if (existing) {
      skipped.push(item.title);
      continue;
    }

    const rrule =
      item.recurrenceType === 'daily'
        ? ['RRULE:FREQ=DAILY']
        : [`RRULE:FREQ=WEEKLY;BYDAY=${item.daysOfWeek.map((d) => DAY_TO_ICAL[d]).join(',')}`];

    const startDateStr =
      item.recurrenceType === 'weekly'
        ? firstMatchingDateStr(phNow, item.daysOfWeek)
        : phNow.dateStr;

    await createCalendarEvent(
      {
        title: item.title,
        dateStr: startDateStr,
        startTime: item.startTime,
        duration: item.duration,
        notes: item.notes,
        isAllDay: item.isAllDay,
        recurrenceRules: rrule,
        remindBeforeMinutes: item.remindBeforeMinutes,
        privateTags: { personalSchedulerId: item.id },
      },
      token
    );
    created.push(item.title);
  }

  // 2. Upcoming 12 Monthsaries / Anniversary (11th of each month) + Day-Before Reminders (10th)
  for (let offset = 0; offset < 12; offset++) {
    const totalMonths = phNow.year * 12 + (phNow.month - 1) + offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    const pad = (v) => String(v).padStart(2, '0');

    const day11 = getMilestoneForDate(y, m, 11);
    if (day11 && day11.isToday) {
      const date11Str = `${y}-${pad(m)}-11`;
      const tag11 = `milestone-${date11Str}`;
      const existing11 = await findEventByPrivateTag('personalSchedulerId', tag11, token);
      if (!existing11) {
        await createCalendarEvent(
          {
            title: `${day11.emoji} ${day11.label}`,
            dateStr: date11Str,
            isAllDay: true,
            notes: `Auto-scheduled by Personal Daily Scheduler (${day11.label}).`,
            remindBeforeMinutes: 24 * 60, // 1 day before popup in Google Calendar too!
            privateTags: { personalSchedulerId: tag11 },
          },
          token
        );
        created.push(`${day11.label} (${date11Str})`);
      } else {
        skipped.push(`${day11.label} (${date11Str})`);
      }

      // Everyday advance reminder events:
      // - Monthsary: 2 days before (9th & 10th)
      // - Anniversary (Nov 11): whole week before (Nov 4 to Nov 10)
      const advanceDays = day11.type === 'anniversary' ? [7, 6, 5, 4, 3, 2, 1] : [2, 1];
      for (const daysBefore of advanceDays) {
        const remDay = 11 - daysBefore;
        const remDateStr = `${y}-${pad(m)}-${pad(remDay)}`;
        const remTag = `milestone-rem-${daysBefore}d-${remDateStr}`;
        const existingRem = await findEventByPrivateTag('personalSchedulerId', remTag, token);
        if (!existingRem) {
          const titlePrefix = daysBefore === 1 ? 'Tomorrow' : `In ${daysBefore} days`;
          await createCalendarEvent(
            {
              title: `⏰ ${titlePrefix}: ${day11.label}`,
              dateStr: remDateStr,
              startTime: '09:00',
              duration: 30,
              isAllDay: false,
              notes: `${daysBefore}-day advance reminder for your ${day11.label} (${date11Str})!`,
              remindBeforeMinutes: 0,
              privateTags: { personalSchedulerId: remTag },
            },
            token
          );
          created.push(`${titlePrefix}: ${day11.label} (${remDateStr})`);
        } else {
          skipped.push(`${daysBefore}d Reminder: ${day11.label} (${remDateStr})`);
        }
      }
    }
  }

  return { created, skipped };
}

/**
 * Mark a specific Google Calendar event (or today's instance of a fixed schedule) as Done
 * by prepending "✅ " (or "⏭️ [Skipped] ") to its title so it shows completed in Google Calendar.
 */
export async function markCalendarEventStatus({ dateStr, refKey, status = 'done' }) {
  if (!isGoogleCalendarConfigured()) {
    return { synced: false, reason: 'not_configured' };
  }

  const token = await getGoogleAccessToken();
  const calId = encodeURIComponent(getCalendarId());
  const events = await listEventsForDate(dateStr, token);

  let target = null;
  if (refKey.startsWith('gcal:')) {
    const evId = refKey.slice(5);
    target = events.find((e) => e.id === evId || e.id.startsWith(evId));
  } else {
    target = events.find(
      (e) => e?.extendedProperties?.private?.personalSchedulerId === refKey
    );
  }

  if (!target) {
    return { synced: false, reason: 'event_not_found' };
  }

  const cleanTitle = (target.summary || '(Untitled)')
    .replace(/^✅\s*/, '')
    .replace(/^⏭️\s*\[Skipped\]\s*/, '');
  const prefix = status === 'skip' ? '⏭️ [Skipped] ' : '✅ ';
  const newSummary = `${prefix}${cleanTitle}`;

  // Stamp exact PH completion timestamp into the event description for permanent audit history
  const phNow = getPhNowParts();
  const h24 = phNow.hour;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const time12 = `${h12}:${String(phNow.minute).padStart(2, '0')} ${suffix}`;
  const logLine =
    status === 'skip'
      ? `⏭️ Skipped: ${phNow.dateStr} ${time12} PH via Telegram`
      : `✅ Completed: ${phNow.dateStr} ${time12} PH via Telegram`;
  const existingDesc = (target.description || '').trim();
  const newDescription = existingDesc ? `${existingDesc}\n\n${logLine}` : logLine;

  await gcalFetch(`/calendars/${calId}/events/${encodeURIComponent(target.id)}`, {
    method: 'PATCH',
    body: { summary: newSummary, description: newDescription },
    token,
  });

  return { synced: true, summary: newSummary, logLine };
}

/**
 * Find an event on dateStr by refKey OR fuzzy title query.
 */
async function findEventOnDate({ dateStr, refKey, query }, token) {
  const events = await listEventsForDate(dateStr, token);
  if (refKey) {
    if (refKey.startsWith('gcal:')) {
      const evId = refKey.slice(5);
      return events.find((e) => e.id === evId || e.id.startsWith(evId)) || null;
    }
    return (
      events.find((e) => e?.extendedProperties?.private?.personalSchedulerId === refKey) || null
    );
  }
  if (query) {
    const q = query.toLowerCase().trim();
    return (
      events.find((e) => (e.summary || '').toLowerCase().includes(q)) || null
    );
  }
  return null;
}

/**
 * Delete a task/event instance on dateStr (for recurring fixed events, only deletes that single day's instance!).
 */
export async function deleteCalendarEvent({ dateStr, refKey, query }) {
  if (!isGoogleCalendarConfigured()) {
    return { deleted: false, reason: 'not_configured' };
  }
  const token = await getGoogleAccessToken();
  const calId = encodeURIComponent(getCalendarId());
  const target = await findEventOnDate({ dateStr, refKey, query }, token);
  if (!target) {
    return { deleted: false, reason: 'not_found' };
  }
  const url = `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(target.id)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 204 && res.status !== 410) {
    throw new Error(`Failed to delete event (${res.status})`);
  }
  return { deleted: true, summary: target.summary || '(Untitled)' };
}

/**
 * Update/reschedule or rename an event on dateStr (preserving duration when moving time).
 */
export async function updateCalendarEvent({ dateStr, query, newStartTime, newDateStr, newTitle }) {
  if (!isGoogleCalendarConfigured()) {
    return { updated: false, reason: 'not_configured' };
  }
  const token = await getGoogleAccessToken();
  const calId = encodeURIComponent(getCalendarId());
  const target = await findEventOnDate({ dateStr, query }, token);
  if (!target) {
    return { updated: false, reason: 'not_found' };
  }

  const patch = {};
  if (newTitle) {
    patch.summary = newTitle;
  }

  if (newStartTime || newDateStr) {
    const targetDate = newDateStr || dateStr;
    // Compute existing duration in minutes (default 30)
    let durationMins = 30;
    if (target.start?.dateTime && target.end?.dateTime) {
      const diff = (new Date(target.end.dateTime) - new Date(target.start.dateTime)) / 60000;
      if (diff > 0 && diff <= 720) durationMins = Math.round(diff);
    }
    const existingTime = target.start?.dateTime
      ? getPhNowParts(new Date(target.start.dateTime)).timeStr
      : '09:00';
    const startTime = newStartTime || existingTime;
    const endTime = addMinutesToTimeStr(startTime, durationMins);
    patch.start = { dateTime: `${targetDate}T${startTime}:00+08:00`, timeZone: PERSONAL_TIMEZONE };
    patch.end = { dateTime: `${targetDate}T${endTime}:00+08:00`, timeZone: PERSONAL_TIMEZONE };
  }

  const updated = await gcalFetch(
    `/calendars/${calId}/events/${encodeURIComponent(target.id)}`,
    { method: 'PATCH', body: patch, token }
  );
  return {
    updated: true,
    summary: updated.summary || target.summary,
    startTime: newStartTime || (updated.start?.dateTime ? getPhNowParts(new Date(updated.start.dateTime)).timeStr : null),
    dateStr: newDateStr || dateStr,
  };
}

/**
 * Create a 30-minute snooze follow-up event in Google Calendar (tagged snoozeReminder=true)
 * so the 15-min cron re-pings at exact startTime without needing an external database.
 */
export async function scheduleSnoozeFollowUp({ title, snoozeMinutes = 30 }) {
  if (!isGoogleCalendarConfigured()) {
    return { scheduled: false, reason: 'not_configured' };
  }
  const futureDate = new Date(Date.now() + snoozeMinutes * 60 * 1000);
  const phFuture = getPhNowParts(futureDate);
  const cleanTitle = String(title || 'Reminder')
    .replace(/^🔔\s*UPCOMING REMINDER[\s\S]*?Task:\s*/i, '')
    .trim();

  await createCalendarEvent({
    title: `⏰ [Snoozed] ${cleanTitle}`,
    dateStr: phFuture.dateStr,
    startTime: phFuture.timeStr,
    duration: 15,
    notes: `Snoozed +${snoozeMinutes}m from Telegram`,
    remindBeforeMinutes: 0,
    privateTags: { snoozeReminder: 'true' },
  });

  return { scheduled: true, dateStr: phFuture.dateStr, startTime: phFuture.timeStr };
}
