/**
 * Vercel API Route: /api/google-calendar
 *  - GET  ?date=YYYY-MM-DD  -> returns Google Calendar events + fixed schedule + milestone status
 *  - POST { action: 'sync_fixed' } -> syncs fixed schedules + next 12 monthsaries/anniversary to Google Calendar
 *  - POST { action: 'add_task', title, dateStr, startTime, duration, notes } -> adds a task to Google Calendar
 *  - POST { action: 'sync_day_tasks', dateStr, tasks } -> pushes today's dayGLANCE tasks to Google Calendar
 */
import {
  isGoogleCalendarConfigured,
  listEventsForDate,
  createCalendarEvent,
  findEventByPrivateTag,
  getGoogleAccessToken,
  syncFixedSchedulesToCalendar,
} from './_googleCalendar.js';
import {
  getPhNowParts,
  getFixedSchedulesForDay,
  getMilestoneForDate,
} from '../src/config/personalSchedule.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const phNow = getPhNowParts();
    const dateStr = req.query?.date || phNow.dateStr;
    const [y, m, d] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const fixedSchedules = getFixedSchedulesForDay(dow);
    const milestone = getMilestoneForDate(y, m, d);

    if (!isGoogleCalendarConfigured()) {
      return res.status(200).json({
        configured: false,
        dateStr,
        fixedSchedules,
        milestone,
        calendarEvents: [],
      });
    }

    try {
      const calendarEvents = await listEventsForDate(dateStr);
      return res.status(200).json({
        configured: true,
        dateStr,
        fixedSchedules,
        milestone,
        calendarEvents,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    if (!isGoogleCalendarConfigured()) {
      return res.status(400).json({
        error: 'Google Calendar is not configured yet. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN in Vercel Environment Variables.',
      });
    }

    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const { action } = body;

      if (action === 'sync_fixed') {
        const result = await syncFixedSchedulesToCalendar();
        return res.status(200).json({ ok: true, ...result });
      }

      if (action === 'add_task') {
        const phNow = getPhNowParts();
        const event = await createCalendarEvent({
          title: body.title,
          dateStr: body.dateStr || phNow.dateStr,
          startTime: body.startTime || '09:00',
          duration: Number(body.duration) || 30,
          notes: body.notes || 'Added from Personal Daily Scheduler',
          isAllDay: Boolean(body.isAllDay),
          remindBeforeMinutes: body.remindBeforeMinutes ?? 15,
          privateTags: body.dayGlanceId ? { dayGlanceId: String(body.dayGlanceId) } : {},
        });
        return res.status(200).json({ ok: true, event });
      }

      if (action === 'sync_day_tasks') {
        const token = await getGoogleAccessToken();
        const tasks = Array.isArray(body.tasks) ? body.tasks : [];
        const phNow = getPhNowParts();
        const dateStr = body.dateStr || phNow.dateStr;
        const created = [];
        const skipped = [];

        for (const t of tasks) {
          if (!t?.title || String(t.id || '').startsWith('recurring-fixed-')) continue;
          const tag = `${dateStr}:${t.id}`;
          const existing = await findEventByPrivateTag('dayGlanceId', tag, token);
          if (existing) {
            skipped.push(t.title);
            continue;
          }
          await createCalendarEvent(
            {
              title: t.title,
              dateStr: t.date || dateStr,
              startTime: t.startTime || '09:00',
              duration: Number(t.duration) || 30,
              notes: t.notes || 'Synced from dayGLANCE Personal Scheduler',
              isAllDay: Boolean(t.isAllDay),
              remindBeforeMinutes: 15,
              privateTags: { dayGlanceId: tag },
            },
            token
          );
          created.push(t.title);
        }

        return res.status(200).json({ ok: true, created, skipped });
      }

      return res.status(400).json({ error: `Unknown action: ${action}` });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
