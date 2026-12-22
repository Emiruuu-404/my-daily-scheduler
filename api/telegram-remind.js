/**
 * Vercel API Route: /api/telegram-remind
 *
 * Minimal, zero-clutter Telegram reminders (PH Time · UTC+8):
 *  - Only fires when a task reaches its reminder time (1 hour before; 7:30 AM exact for Wake Up)
 *  - Each reminder is a compact card with a single [ ✅ Done ] button
 *  - Tapping [ ✅ Done ] marks ✅ in Google Calendar and deletes the Telegram message!
 *  - Monthsary: everyday 9:00 AM reminder 2 days before (9th & 10th) + 11th celebration
 *  - Anniversary (Nov 11): everyday 9:00 AM reminder whole week before (Nov 4–10) + Nov 11 celebration
 */
import {
  getPhNowParts,
  getFixedSchedulesForDay,
  getMilestoneForDate,
  parseTimeToMinutes,
  formatTime12h,
} from '../src/config/personalSchedule.js';
import {
  sendTelegramMessage,
  isTelegramConfigured,
  escapeHtml,
  buildSingleTaskKeyboard,
} from './_telegram.js';
import { isGoogleCalendarConfigured, listEventsForDate } from './_googleCalendar.js';

function isAuthorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const authHeader = req.headers['authorization'] || '';
  const querySecret = req.query?.secret || '';
  return authHeader === `Bearer ${secret}` || querySecret === secret;
}

function extractEventStartMinutesPh(event) {
  const dt = event?.start?.dateTime;
  if (!dt) return null;
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return null;
  const ph = getPhNowParts(d);
  return { minutes: ph.minutesSinceMidnight, timeStr: ph.timeStr };
}

function formatMinimalReminder(timeStr, title, leadMins) {
  const lead = leadMins >= 60 ? 'in 1 hr' : leadMins > 0 ? `in ${leadMins}m` : 'now';
  return [
    '🔔 <b>UPCOMING REMINDER</b>',
    '━━━━━━━━━━━━━━━━━━',
    `⏰ <b>Time:</b> ${formatTime12h(timeStr)} <i>(${lead})</i>`,
    `📌 <b>Task:</b> ${escapeHtml(title)}`,
  ].join('\n');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!isAuthorized(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!isTelegramConfigured()) {
    return res.status(400).json({
      error: 'Telegram is not configured.',
    });
  }

  const mode = req.query?.mode || (req.body && req.body.mode) || 'cron';
  const phNow = getPhNowParts();
  const fixedToday = getFixedSchedulesForDay(phNow.dayOfWeek);
  const milestone = getMilestoneForDate(phNow.year, phNow.month, phNow.day);

  let calendarEvents = [];
  if (isGoogleCalendarConfigured()) {
    try {
      calendarEvents = await listEventsForDate(phNow.dateStr);
    } catch (err) {
      console.error('Google Calendar fetch failed during reminder run:', err.message);
    }
  }

  const sent = [];

  try {
    // Manual test ping from dashboard: sends a clean minimal sample reminder card
    if (mode === 'test' || mode === 'digest') {
      const nextUpcoming =
        fixedToday.find((f) => parseTimeToMinutes(f.startTime) >= phNow.minutesSinceMidnight) ||
        fixedToday[0];
      const msg = formatMinimalReminder(
        nextUpcoming.startTime,
        nextUpcoming.title,
        nextUpcoming.remindBeforeMinutes
      );
      await sendTelegramMessage(msg, {
        replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, nextUpcoming.id),
      });
      return res.status(200).json({ ok: true, mode, phNow, sent: [nextUpcoming.id] });
    }

    // Automatic 15-minute cron window checks
    const nowMin = phNow.minutesSinceMidnight;
    const inWindow = (targetMin, windowMins = 15) => nowMin >= targetMin && nowMin < targetMin + windowMins;

    // 1. Fixed schedule reminders — ONLY fire at reminder time (1 hr before; 7:30 AM exact for wake-up)
    for (const item of fixedToday) {
      const gcalMatch = calendarEvents.find(
        (ev) => ev?.extendedProperties?.private?.personalSchedulerId === item.id
      );
      if (gcalMatch && String(gcalMatch.summary || '').startsWith('✅')) continue;

      const startMin = parseTimeToMinutes(item.startTime);
      if (startMin === null) continue;
      const lead = item.remindBeforeMinutes || 0;
      const triggerMin = startMin - lead;

      if (inWindow(triggerMin)) {
        const msg = formatMinimalReminder(item.startTime, item.title, lead);
        await sendTelegramMessage(msg, {
          replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, item.id),
        });
        sent.push(item.id);
      }
    }

    // 2. Milestone celebration on the 11th at 7:30 AM PH
    if (milestone?.isToday && inWindow(parseTimeToMinutes('07:30'))) {
      const msg = `${milestone.emoji} <b>Happy ${escapeHtml(milestone.label)}!</b>`;
      await sendTelegramMessage(msg, {
        replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, `milestone-${phNow.dateStr}`),
      });
      sent.push(`milestone_today_${milestone.label}`);
    }

    // 3. Advance everyday reminders at 9:00 AM PH:
    //    - Monthsary: 2 days before (9th & 10th)
    //    - Anniversary: whole week before (Nov 4 to Nov 10)
    if (milestone && milestone.daysBefore >= 1 && inWindow(parseTimeToMinutes('09:00'))) {
      const when = milestone.daysBefore === 1 ? 'Tomorrow' : `In ${milestone.daysBefore} days`;
      const msg = `${milestone.emoji} <b>${when}: ${escapeHtml(milestone.label)}</b>`;
      await sendTelegramMessage(msg, {
        replyMarkup: buildSingleTaskKeyboard(
          phNow.dateStr,
          `milestone-rem-${milestone.daysBefore}d-${phNow.dateStr}`
        ),
      });
      sent.push(`milestone_countdown_${milestone.daysBefore}d_${milestone.label}`);
    }

    // 4. Extra Google Calendar events: ONLY fire 1 hour before start
    const fixedIds = new Set(fixedToday.map((f) => f.id));
    for (const ev of calendarEvents) {
      const psId = ev?.extendedProperties?.private?.personalSchedulerId;
      if (psId && (fixedIds.has(psId) || psId.startsWith('milestone-'))) continue;
      if (String(ev.summary || '').startsWith('✅')) continue;

      const startInfo = extractEventStartMinutesPh(ev);
      if (!startInfo) continue;
      const triggerMin = startInfo.minutes - 60; // 1 hour before
      if (inWindow(triggerMin)) {
        const msg = formatMinimalReminder(startInfo.timeStr, ev.summary || '(Untitled)', 60);
        await sendTelegramMessage(msg, {
          replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, `gcal:${String(ev.id).slice(0, 32)}`),
        });
        sent.push(`gcal:${ev.id}`);
      }
    }

    return res.status(200).json({ ok: true, mode, phNow, sent });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
