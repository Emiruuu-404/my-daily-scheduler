/**
 * Vercel API Route: /api/google-calendar
 *
 * Unified live backend for the Web Dashboard & Telegram Mini App:
 *  - GET  ?date=YYYY-MM-DD             -> live tasks for date + milestone + PH time
 *  - GET  ?view=history&days=7         -> 7-day history, progress %, Gym & Supplements streaks
 *  - POST { action: 'add_natural', text } -> parses natural Taglish/English & creates event
 *  - POST { action: 'add_task', ... }  -> creates structured event
 *  - POST { action: 'mark_done', dateStr, refKey, status } -> marks ✅ Done / Skip in Google Calendar
 *  - POST { action: 'update_task', dateStr, query, newStartTime, newTitle, newDateStr }
 *  - POST { action: 'delete_task', dateStr, refKey }
 *  - POST { action: 'sync_fixed' }     -> idempotently syncs fixed schedules + 12 monthsaries
 */
import {
  isGoogleCalendarConfigured,
  listEventsForDate,
  listEventsInRange,
  createCalendarEvent,
  syncFixedSchedulesToCalendar,
  markCalendarEventStatus,
  deleteCalendarEvent,
  updateCalendarEvent,
} from './_googleCalendar.js';
import {
  getPhNowParts,
  getFixedSchedulesForDay,
  getMilestoneForDate,
  formatTime12h,
} from '../src/config/personalSchedule.js';
import { parseNaturalSchedule, shiftPhDate } from './_nlp.js';

function getNextMilestone(phNow) {
  for (let offset = 0; offset <= 13; offset++) {
    const totalMonths = phNow.year * 12 + (phNow.month - 1) + offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    if (offset === 0 && phNow.day > 11) continue;
    const ms = getMilestoneForDate(y, m, 11);
    if (ms && ms.isToday) {
      const targetMs = Date.UTC(y, m - 1, 11);
      const todayMs = Date.UTC(phNow.year, phNow.month - 1, phNow.day);
      const daysUntil = Math.max(0, Math.round((targetMs - todayMs) / 86400000));
      return {
        ...ms,
        dateStr: `${y}-${String(m).padStart(2, '0')}-11`,
        daysUntil,
      };
    }
  }
  return null;
}

function normalizeEventForUI(ev, dateStr) {
  const priv = ev?.extendedProperties?.private || {};
  const rawSummary = ev.summary || '(Untitled)';
  const isDone = rawSummary.startsWith('✅');
  const isSkipped = rawSummary.startsWith('⏭️');
  const title = rawSummary.replace(/^✅\s*/, '').replace(/^⏭️\s*\[Skipped\]\s*/, '');
  const phStart = ev.start?.dateTime ? getPhNowParts(new Date(ev.start.dateTime)) : null;
  const phEnd = ev.end?.dateTime ? getPhNowParts(new Date(ev.end.dateTime)) : null;

  return {
    id: ev.id,
    refKey: priv.personalSchedulerId || `gcal:${ev.id}`,
    personalSchedulerId: priv.personalSchedulerId || null,
    isFixed: Boolean(priv.personalSchedulerId && priv.personalSchedulerId.startsWith('fixed-')),
    title,
    dateStr: phStart ? phStart.dateStr : (ev.start?.date || dateStr),
    startTime: phStart ? phStart.timeStr : null,
    endTime: phEnd ? phEnd.timeStr : null,
    timeLabel: phStart ? formatTime12h(phStart.timeStr) : 'All day',
    sortMin: phStart ? phStart.minutesSinceMidnight : -1,
    isAllDay: !phStart,
    isDone,
    isSkipped,
    notes: ev.description || '',
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const phNow = getPhNowParts();

  if (req.method === 'GET') {
    const view = req.query?.view || 'day';

    // 7-day history + streaks view
    if (view === 'history') {
      const days = Math.min(30, Math.max(1, Number(req.query?.days) || 7));
      const startDate = shiftPhDate(phNow, -(days - 1));
      const endDate = phNow.dateStr;

      if (!isGoogleCalendarConfigured()) {
        return res.status(200).json({ configured: false, startDate, endDate, days: [], summary: null });
      }

      try {
        const events = await listEventsInRange(startDate, endDate);
        const nowMs = Date.now();
        const taskEvents = events.filter((ev) => {
          const priv = ev?.extendedProperties?.private || {};
          if ((priv.personalSchedulerId || '').startsWith('milestone-')) return false;
          if (priv.snoozeReminder === 'true') return false;
          return true;
        });

        let doneCount = 0;
        let missedCount = 0;
        let gymDone = 0;
        let gymTotal = 0;
        let suppDone = 0;
        let suppTotal = 0;
        const byDate = new Map();

        for (const ev of taskEvents) {
          const item = normalizeEventForUI(ev, endDate);
          const rawEnd = ev.end?.dateTime || ev.end?.date || item.dateStr;
          const endMs = ev.end?.dateTime
            ? new Date(rawEnd).getTime()
            : new Date(`${item.dateStr}T23:59:59+08:00`).getTime();
          const isPast = endMs < nowMs;

          let state = 'upcoming';
          if (item.isDone) {
            state = 'done';
            doneCount++;
          } else if (item.isSkipped) {
            state = 'skipped';
          } else if (isPast) {
            state = 'missed';
            missedCount++;
          }

          const psId = item.personalSchedulerId || '';
          if (psId === 'fixed-gym-mtwfs' || /\bgym\b/i.test(item.title)) {
            gymTotal++;
            if (item.isDone) gymDone++;
          }
          if (psId === 'fixed-supplements' || /\b(creatine|fish oil)\b/i.test(item.title)) {
            suppTotal++;
            if (item.isDone) suppDone++;
          }

          if (!byDate.has(item.dateStr)) byDate.set(item.dateStr, []);
          byDate.get(item.dateStr).push({ ...item, state });
        }

        const groupedDays = [...byDate.keys()]
          .sort((a, b) => (a < b ? 1 : -1))
          .map((d) => {
            const items = byDate.get(d).sort((a, b) => a.sortMin - b.sortMin);
            return {
              dateStr: d,
              done: items.filter((i) => i.state === 'done').length,
              total: items.length,
              items,
            };
          });

        return res.status(200).json({
          configured: true,
          startDate,
          endDate,
          summary: {
            done: doneCount,
            missed: missedCount,
            total: taskEvents.length,
            pct: taskEvents.length ? Math.round((doneCount / taskEvents.length) * 100) : 0,
            gymDone,
            gymTotal,
            suppDone,
            suppTotal,
          },
          days: groupedDays,
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    // Single day view (default)
    const dateStr = req.query?.date || phNow.dateStr;
    const [y, m, d] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const fixedSchedules = getFixedSchedulesForDay(dow);
    const milestone = getMilestoneForDate(y, m, d);
    const nextMilestone = getNextMilestone(phNow);

    if (!isGoogleCalendarConfigured()) {
      const fallbackItems = fixedSchedules.map((f) => ({
        id: f.id,
        refKey: f.id,
        personalSchedulerId: f.id,
        isFixed: true,
        title: f.title,
        dateStr,
        startTime: f.startTime,
        timeLabel: formatTime12h(f.startTime),
        sortMin: Number(f.startTime.split(':')[0]) * 60 + Number(f.startTime.split(':')[1]),
        isAllDay: false,
        isDone: false,
        isSkipped: false,
        notes: f.notes,
      }));
      return res.status(200).json({
        configured: false,
        phNow,
        dateStr,
        milestone,
        nextMilestone,
        tasks: fallbackItems,
      });
    }

    try {
      const rawEvents = await listEventsForDate(dateStr);
      const tasks = rawEvents
        .filter((ev) => {
          const priv = ev?.extendedProperties?.private || {};
          if ((priv.personalSchedulerId || '').startsWith('milestone-')) return false;
          if (priv.snoozeReminder === 'true') return false;
          return true;
        })
        .map((ev) => normalizeEventForUI(ev, dateStr))
        .sort((a, b) => a.sortMin - b.sortMin);

      return res.status(200).json({
        configured: true,
        phNow,
        dateStr,
        milestone,
        nextMilestone,
        tasks,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    if (!isGoogleCalendarConfigured()) {
      return res.status(400).json({ error: 'Google Calendar is not configured yet.' });
    }

    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const { action } = body;

      if (action === 'sync_fixed') {
        const result = await syncFixedSchedulesToCalendar();
        return res.status(200).json({ ok: true, ...result });
      }

      if (action === 'add_natural') {
        const parsed = parseNaturalSchedule(String(body.text || ''), phNow);
        if (!parsed) {
          return res.status(400).json({ error: 'Could not parse task. Try "2pm clean motor" or "sa Friday 7pm dinner".' });
        }
        const event = await createCalendarEvent({
          title: parsed.title,
          dateStr: body.defaultDate && !/\b(today|tomorrow|bukas|next|every|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|in\s+\d+)\b/i.test(body.text || '')
            ? body.defaultDate
            : parsed.dateStr,
          startTime: parsed.startTime || '09:00',
          duration: parsed.duration || 30,
          isAllDay: !parsed.startTime,
          recurrenceRules: parsed.recurrenceRules || null,
          notes: 'Added from Web Dashboard',
          remindBeforeMinutes: 60,
        });
        return res.status(200).json({ ok: true, parsed, event });
      }

      if (action === 'add_task') {
        const event = await createCalendarEvent({
          title: body.title,
          dateStr: body.dateStr || phNow.dateStr,
          startTime: body.startTime || '09:00',
          duration: Number(body.duration) || 30,
          notes: body.notes || 'Added from Web Dashboard',
          isAllDay: Boolean(body.isAllDay),
          remindBeforeMinutes: body.remindBeforeMinutes ?? 60,
        });
        return res.status(200).json({ ok: true, event });
      }

      if (action === 'mark_done') {
        const result = await markCalendarEventStatus({
          dateStr: body.dateStr || phNow.dateStr,
          refKey: body.refKey,
          status: body.status || 'done',
        });
        return res.status(200).json({ ok: true, ...result });
      }

      if (action === 'update_task') {
        const result = await updateCalendarEvent({
          dateStr: body.dateStr || phNow.dateStr,
          query: body.query,
          newStartTime: body.newStartTime || null,
          newDateStr: body.newDateStr || null,
          newTitle: body.newTitle || null,
        });
        return res.status(200).json({ ok: true, ...result });
      }

      if (action === 'delete_task') {
        const result = await deleteCalendarEvent({
          dateStr: body.dateStr || phNow.dateStr,
          refKey: body.refKey,
          query: body.query,
        });
        return res.status(200).json({ ok: true, ...result });
      }

      return res.status(400).json({ error: `Unknown action: ${action}` });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
