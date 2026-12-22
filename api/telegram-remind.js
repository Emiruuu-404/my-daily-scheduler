/**
 * Vercel API Route: /api/telegram-remind
 *
 * Triggered every 15 minutes by GitHub Actions cron (or manually via Dashboard).
 * Uses PH Time (Asia/Manila, UTC+8) to send:
 *  - 07:30 AM: Morning Daily Digest + Wake Up / Black Coffee reminder + Milestone banner
 *  - 09:00 AM: Creatine + 2 pcs Fish Oil ping + Day-before Monthsary/Anniversary reminder (every 10th) + 7-day Anniversary heads-up (Nov 4)
 *  - 04:30 PM (MTWFS): Gym Session in 30 mins (5:00 PM) prep alert
 *  - Any extra Google Calendar event starting in 15..29 mins: 15-min advance Telegram reminder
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
  buildChecklistKeyboard,
} from './_telegram.js';
import { isGoogleCalendarConfigured, listEventsForDate } from './_googleCalendar.js';

function isAuthorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // No secret set -> allow (dev/personal mode)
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

function buildMorningDigestText(phNow, fixedItems, calendarEvents, milestone) {
  const lines = [];
  lines.push(`☀️ <b>Good Morning! Daily Schedule (${phNow.dateStr} · PH Time)</b>`);

  if (milestone?.isToday) {
    lines.push('');
    lines.push(`${milestone.emoji} <b>HAPPY ${escapeHtml(milestone.label.toUpperCase())}!</b> ${milestone.emoji}`);
  } else if (milestone?.daysBefore === 1) {
    lines.push('');
    lines.push(`⏰ <b>HEADS UP:</b> Bukas na ang <b>${escapeHtml(milestone.label)}</b> niyo!`);
  } else if (milestone?.daysBefore >= 2) {
    lines.push('');
    lines.push(`${milestone.emoji} <b>COUNTDOWN:</b> ${milestone.daysBefore} days left bago ang <b>${escapeHtml(milestone.label)}</b> niyo!`);
  }

  lines.push('');
  lines.push('<b>📌 Fixed Routine Today:</b>');
  for (const item of fixedItems) {
    lines.push(`• <b>${formatTime12h(item.startTime)}</b> — ${escapeHtml(item.title)}`);
  }

  const fixedIds = new Set(fixedItems.map((f) => f.id));
  const extraEvents = (calendarEvents || []).filter(
    (ev) => !fixedIds.has(ev?.extendedProperties?.private?.personalSchedulerId)
  );

  if (extraEvents.length > 0) {
    lines.push('');
    lines.push('<b>🗓️ Google Calendar Tasks Today:</b>');
    for (const ev of extraEvents) {
      const startInfo = extractEventStartMinutesPh(ev);
      const timeLabel = startInfo ? formatTime12h(startInfo.timeStr) : 'All day';
      lines.push(`• <b>${timeLabel}</b> — ${escapeHtml(ev.summary || '(Untitled)')}`);
    }
  }

  lines.push('');
  lines.push('<i>Tip: Reply /add 14:00 Task name to add a task straight to Google Calendar.</i>');
  return lines.join('\n');
}

function buildDigestChecklistItems(fixedItems, calendarEvents) {
  const fixedIds = new Set(fixedItems.map((f) => f.id));
  const items = fixedItems.map((f) => ({
    refKey: f.id,
    title: `${formatTime12h(f.startTime)} ${f.title}`,
    done: false,
  }));
  for (const ev of calendarEvents || []) {
    if (fixedIds.has(ev?.extendedProperties?.private?.personalSchedulerId)) continue;
    const isDone = String(ev.summary || '').startsWith('✅');
    items.push({
      refKey: `gcal:${String(ev.id).slice(0, 32)}`,
      title: ev.summary || '(Untitled)',
      done: isDone,
    });
  }
  return items;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!isAuthorized(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!isTelegramConfigured()) {
    return res.status(400).json({
      error: 'Telegram is not configured. Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Vercel Environment Variables.',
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
    // Manual test ping from dashboard
    if (mode === 'test') {
      const msg = `✅ <b>Personal Scheduler Connected!</b>\nPH Time now: <code>${phNow.dateStr} ${formatTime12h(phNow.timeStr)}</code>\nFixed blocks today: ${fixedToday.length}`;
      await sendTelegramMessage(msg);
      return res.status(200).json({ ok: true, mode, phNow, sent: ['test'] });
    }

    // Manual digest trigger from dashboard
    if (mode === 'digest') {
      const msg = buildMorningDigestText(phNow, fixedToday, calendarEvents, milestone);
      const replyMarkup = buildChecklistKeyboard(phNow.dateStr, buildDigestChecklistItems(fixedToday, calendarEvents));
      await sendTelegramMessage(msg, { replyMarkup });
      return res.status(200).json({ ok: true, mode, phNow, sent: ['morning_digest'] });
    }

    // Automatic 15-minute cron window checks
    const nowMin = phNow.minutesSinceMidnight;
    const inWindow = (targetMin, windowMins = 15) => nowMin >= targetMin && nowMin < targetMin + windowMins;

    // 1. Morning Digest at 07:30 PH (bundled with Wake Up / Black Coffee + 1-click Done buttons)
    if (inWindow(parseTimeToMinutes('07:30'))) {
      const msg = buildMorningDigestText(phNow, fixedToday, calendarEvents, milestone);
      const replyMarkup = buildChecklistKeyboard(phNow.dateStr, buildDigestChecklistItems(fixedToday, calendarEvents));
      await sendTelegramMessage(msg, { replyMarkup });
      sent.push('morning_digest_0730');
    }

    // 2. Fixed schedule pings (excluding 07:30 which is already bundled in morning digest)
    for (const item of fixedToday) {
      if (item.id === 'fixed-wakeup-coffee') continue;
      const startMin = parseTimeToMinutes(item.startTime);
      if (startMin === null) continue;
      const triggerMin = startMin - (item.remindBeforeMinutes || 0);
      if (inWindow(triggerMin)) {
        const leadText =
          item.remindBeforeMinutes > 0
            ? `in ${item.remindBeforeMinutes} mins (${formatTime12h(item.startTime)})`
            : `now (${formatTime12h(item.startTime)})`;
        const msg = `🔔 <b>Reminder (${leadText}):</b>\n<b>${escapeHtml(item.title)}</b>\n${escapeHtml(item.notes || '')}`;
        await sendTelegramMessage(msg, {
          replyMarkup: buildSingleTaskKeyboard(phNow.dateStr, item.id),
        });
        sent.push(item.id);
      }
    }

    // 3. Advance everyday reminders at 09:00 AM PH:
    //    - Monthsary: 2 days before (9th & 10th)
    //    - Anniversary: whole week before (Nov 4 to Nov 10)
    if (milestone && milestone.daysBefore >= 1 && inWindow(parseTimeToMinutes('09:00'))) {
      const countdownText =
        milestone.daysBefore === 1
          ? `Bukas na ang <b>${escapeHtml(milestone.label)}</b> niyo (11th)!`
          : `<b>${milestone.daysBefore} days left</b> bago ang <b>${escapeHtml(milestone.label)}</b> niyo (11th)!`;
      const header =
        milestone.type === 'anniversary'
          ? `💍 <b>Anniversary Week Countdown (${milestone.daysBefore}d left)</b>`
          : `❤️ <b>Monthsary Reminder (${milestone.daysBefore}d left)</b>`;
      const msg = `${header}\n${countdownText}\nMay plano, reservation, o gift ka na ba?`;
      await sendTelegramMessage(msg);
      sent.push(`milestone_countdown_${milestone.daysBefore}d_${milestone.label}`);
    }

    // 5. Extra Google Calendar events: remind 15 mins before start (with 1-click Done button)
    const fixedIds = new Set(fixedToday.map((f) => f.id));
    for (const ev of calendarEvents) {
      const psId = ev?.extendedProperties?.private?.personalSchedulerId;
      if (psId && (fixedIds.has(psId) || psId.startsWith('milestone-'))) continue;
      if (String(ev.summary || '').startsWith('✅')) continue; // Already marked done!
      const startInfo = extractEventStartMinutesPh(ev);
      if (!startInfo) continue;
      const triggerMin = startInfo.minutes - 15;
      if (inWindow(triggerMin)) {
        const msg = `🗓️ <b>Upcoming in 15 mins (${formatTime12h(startInfo.timeStr)}):</b>\n<b>${escapeHtml(ev.summary || '(Untitled)')}</b>`;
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
