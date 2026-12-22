/**
 * Vercel API Route: /api/telegram-remind
 *
 * Organized, zero-clutter Telegram reminders (PH Time · UTC+8):
 *  - Only fires when a task reaches its reminder window (1 hr before; 7:30 AM exact for Wake Up; exact time for Snoozed pings)
 *  - Each reminder has [ ✅ Mark Done ] and [ ⏰ Snooze 30m ] buttons (auto-deletes on tap!)
 *  - Monthsary: everyday 9:00 AM reminder 2 days before (9th & 10th) + 11th celebration
 *  - Anniversary (Nov 11): everyday 9:00 AM reminder whole week before (Nov 4–10) + Nov 11 celebration
 *  - Sunday 8:00 PM PH: Weekly Recap with progress bar + Gym & Supplements consistency!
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
  buildProgressBar,
} from './_telegram.js';
import {
  isGoogleCalendarConfigured,
  listEventsForDate,
  listEventsInRange,
} from './_googleCalendar.js';
import { shiftPhDate } from './_nlp.js';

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

function formatReminderCard(timeStr, title, leadMins, isSnoozed = false) {
  const cleanTitle = String(title || '(Untitled)').replace(/^⏰\s*\[Snoozed\]\s*/i, '');
  const lead = isSnoozed ? 'snoozed reminder' : leadMins >= 60 ? 'in 1 hr' : leadMins > 0 ? `in ${leadMins}m` : 'now';
  return [
    isSnoozed ? '⏰ <b>SNOOZED REMINDER</b>' : '🔔 <b>UPCOMING REMINDER</b>',
    '━━━━━━━━━━━━━━━━━━',
    `⏰ <b>Time:</b> ${formatTime12h(timeStr)} <i>(${lead})</i>`,
    `📌 <b>Task:</b> ${escapeHtml(cleanTitle)}`,
  ].join('\n');
}

async function buildWeeklyRecapText(phNow) {
  const startDate = shiftPhDate(phNow, -6);
  const endDate = phNow.dateStr;
  const events = await listEventsInRange(startDate, endDate);

  const taskEvents = events.filter((ev) => {
    const priv = ev?.extendedProperties?.private || {};
    if ((priv.personalSchedulerId || '').startsWith('milestone-')) return false;
    if (priv.snoozeReminder === 'true') return false;
    return true;
  });

  if (taskEvents.length === 0) return null;

  let done = 0;
  let gymDone = 0;
  let gymTotal = 0;
  let suppDone = 0;
  let suppTotal = 0;

  for (const ev of taskEvents) {
    const summary = ev.summary || '';
    const isDone = summary.startsWith('✅');
    if (isDone) done++;

    const psId = ev?.extendedProperties?.private?.personalSchedulerId || '';
    if (psId === 'fixed-gym-mtwfs' || /\bgym\b/i.test(summary)) {
      gymTotal++;
      if (isDone) gymDone++;
    }
    if (psId === 'fixed-supplements' || /\b(creatine|fish oil)\b/i.test(summary)) {
      suppTotal++;
      if (isDone) suppDone++;
    }
  }

  const pct = Math.round((done / taskEvents.length) * 100);
  const bar = buildProgressBar(done, taskEvents.length, 10);

  return [
    '🏆 <b>WEEKLY RECAP (Last 7 Days)</b>',
    '━━━━━━━━━━━━━━━━━━',
    `🗓️ <b>Week:</b> ${startDate} → ${endDate}`,
    `📈 <b>Overall:</b> <code>${bar}</code> <b>${pct}%</b> (${done}/${taskEvents.length} Done)`,
    ...(gymTotal > 0 ? [`🏋️ <b>Gym:</b> ${gymDone}/${gymTotal} sessions`] : []),
    ...(suppTotal > 0 ? [`💊 <b>Supplements:</b> ${suppDone}/${suppTotal} days`] : []),
    '',
    '<i>Keep pushing next week! Tap /history for details.</i>',
  ].join('\n');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!isAuthorized(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!isTelegramConfigured()) {
    return res.status(400).json({ error: 'Telegram is not configured.' });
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
    if (mode === 'test' || mode === 'digest') {
      const nextUpcoming =
        fixedToday.find((f) => parseTimeToMinutes(f.startTime) >= phNow.minutesSinceMidnight) ||
        fixedToday[0];
      const msg = formatReminderCard(
        nextUpcoming.startTime,
        nextUpcoming.title,
        nextUpcoming.remindBeforeMinutes
      );
      await sendTelegramMessage(msg, {
        replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, nextUpcoming.id),
      });
      return res.status(200).json({ ok: true, mode, phNow, sent: [nextUpcoming.id] });
    }

    const nowMin = phNow.minutesSinceMidnight;
    const inWindow = (targetMin, windowMins = 15) => nowMin >= targetMin && nowMin < targetMin + windowMins;

    // 1. Fixed schedule reminders — ONLY fire at reminder window (1 hr before; 7:30 AM exact for wake-up)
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
        const msg = formatReminderCard(item.startTime, item.title, lead);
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

    // 4. Extra Google Calendar events (1 hr before) + Snoozed reminders (exact startTime)
    const fixedIds = new Set(fixedToday.map((f) => f.id));
    for (const ev of calendarEvents) {
      const priv = ev?.extendedProperties?.private || {};
      const psId = priv.personalSchedulerId;
      if (psId && (fixedIds.has(psId) || psId.startsWith('milestone-'))) continue;
      if (String(ev.summary || '').startsWith('✅')) continue;

      const startInfo = extractEventStartMinutesPh(ev);
      if (!startInfo) continue;

      const isSnoozed = priv.snoozeReminder === 'true';
      const lead = isSnoozed ? 0 : 60;
      const triggerMin = startInfo.minutes - lead;

      if (inWindow(triggerMin)) {
        const msg = formatReminderCard(startInfo.timeStr, ev.summary || '(Untitled)', lead, isSnoozed);
        await sendTelegramMessage(msg, {
          replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, `gcal:${String(ev.id).slice(0, 32)}`),
        });
        sent.push(`gcal:${ev.id}`);
      }
    }

    // 5. Sunday 8:00 PM PH Weekly Recap
    if (phNow.dayOfWeek === 0 && inWindow(parseTimeToMinutes('20:00')) && isGoogleCalendarConfigured()) {
      const recap = await buildWeeklyRecapText(phNow);
      if (recap) {
        await sendTelegramMessage(recap);
        sent.push('weekly_recap');
      }
    }

    return res.status(200).json({ ok: true, mode, phNow, sent });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
