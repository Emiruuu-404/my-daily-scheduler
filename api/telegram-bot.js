/**
 * Vercel API Route: /api/telegram-bot
 *
 * Telegram Webhook for interactive two-way scheduling & 1-click "Mark Done" buttons:
 *  - Inline buttons: ✅ Mark Done / ⏭️ Skip Today -> updates Telegram message AND marks ✅ in Google Calendar!
 *  - /today           -> lists today's fixed schedules + Google Calendar events with 1-click Done buttons
 *  - /add 2:30pm Task -> adds a task to Google Calendar for today (PH time)
 *  - /sync            -> syncs fixed schedules & next 12 monthsaries/anniversary to Google Calendar
 *  - /next            -> shows next Monthsary & Anniversary dates
 */
import {
  getPhNowParts,
  getFixedSchedulesForDay,
  getMilestoneForDate,
  formatTime12h,
} from '../src/config/personalSchedule.js';
import {
  sendTelegramMessage,
  answerCallbackQuery,
  editTelegramMessage,
  buildChecklistKeyboard,
  escapeHtml,
} from './_telegram.js';
import {
  isGoogleCalendarConfigured,
  listEventsForDate,
  createCalendarEvent,
  syncFixedSchedulesToCalendar,
  markCalendarEventStatus,
} from './_googleCalendar.js';

function parseAddCommand(text) {
  const raw = text.replace(/^\/add(@\w+)?\s*/i, '').trim();
  if (!raw) return null;

  const match12 = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s+(.+)$/i);
  if (match12) {
    let h = Number(match12[1]);
    const m = Number(match12[2] || 0);
    const meridiem = match12[3].toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    return {
      startTime: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      title: match12[4].trim(),
    };
  }

  const match24 = raw.match(/^(\d{1,2}):(\d{2})\s+(.+)$/);
  if (match24) {
    const h = Number(match24[1]);
    const m = Number(match24[2]);
    return {
      startTime: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      title: match24[3].trim(),
    };
  }

  return { startTime: null, title: raw };
}

function getNextMilestone(phNow) {
  for (let offset = 0; offset <= 13; offset++) {
    const totalMonths = phNow.year * 12 + (phNow.month - 1) + offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    if (offset === 0 && phNow.day > 11) continue;
    const ms = getMilestoneForDate(y, m, 11);
    if (ms && ms.isToday) {
      return { ...ms, dateStr: `${y}-${String(m).padStart(2, '0')}-11` };
    }
  }
  return null;
}

async function handleCallbackQuery(callbackQuery, allowedChatId) {
  const chatId = String(callbackQuery.message?.chat?.id || '');
  const messageId = callbackQuery.message?.message_id;
  const data = String(callbackQuery.data || '');

  if (allowedChatId && chatId !== allowedChatId) {
    await answerCallbackQuery(callbackQuery.id, 'Unauthorized chat.');
    return;
  }

  if (data === 'noop') {
    await answerCallbackQuery(callbackQuery.id, 'Already completed!');
    return;
  }

  const [action, dateStr, ...rest] = data.split('|');
  const refKey = rest.join('|');
  const phNow = getPhNowParts();

  // Sync status to Google Calendar (prepends ✅ or ⏭️ [Skipped] to today's event)
  let gcalNote = '';
  try {
    const gcalRes = await markCalendarEventStatus({
      dateStr: dateStr || phNow.dateStr,
      refKey,
      status: action === 'skip' ? 'skip' : 'done',
    });
    if (gcalRes.synced) {
      gcalNote = ' · Synced to Google Calendar';
    }
  } catch (err) {
    console.error('Failed to update Google Calendar on callback:', err.message);
  }

  if (action === 'done' || action === 'skip') {
    const isSkip = action === 'skip';
    const badge = isSkip ? '⏭️ <b>SKIPPED TODAY</b>' : '✅ <b>TASK DONE</b>';
    const originalText = callbackQuery.message?.text || '';
    const updatedText = `${badge} <i>(${formatTime12h(phNow.timeStr)} PH${gcalNote})</i>\n\n<s>${escapeHtml(originalText)}</s>`;
    await editTelegramMessage(chatId, messageId, updatedText, {
      inline_keyboard: [[{ text: isSkip ? '⏭️ Skipped' : '✅ Completed', callback_data: 'noop' }]],
    });
    await answerCallbackQuery(callbackQuery.id, isSkip ? 'Skipped for today!' : 'Marked as Done! ✅');
    return;
  }

  if (action === 'listdone') {
    // Update the specific clicked button inside the /today or Morning Digest inline checklist
    const existingRows = callbackQuery.message?.reply_markup?.inline_keyboard || [];
    const updatedRows = existingRows.map((row) =>
      row.map((btn) => {
        if (btn.callback_data === data) {
          const cleanLabel = btn.text.replace(/^⬜\s*Done:\s*/, '');
          return { text: `✅ ${cleanLabel}`, callback_data: 'noop' };
        }
        return btn;
      })
    );
    const originalHtml = escapeHtml(callbackQuery.message?.text || '');
    await editTelegramMessage(chatId, messageId, originalHtml, {
      inline_keyboard: updatedRows,
    });
    await answerCallbackQuery(callbackQuery.id, `Marked Done! ✅${gcalNote}`);
    return;
  }

  await answerCallbackQuery(callbackQuery.id, 'Updated!');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, info: 'Telegram Bot Webhook active.' });
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const allowedChatId = process.env.TELEGRAM_CHAT_ID ? String(process.env.TELEGRAM_CHAT_ID) : null;

    // 1. Handle 1-click inline button taps (✅ Mark Done / ⏭️ Skip Today)
    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query, allowedChatId);
      return res.status(200).json({ ok: true, handled: 'callback_query' });
    }

    // 2. Handle chat commands
    const message = update.message || update.edited_message;
    if (!message || !message.text) {
      return res.status(200).json({ ok: true });
    }

    const chatId = String(message.chat.id);
    if (allowedChatId && chatId !== allowedChatId) {
      return res.status(200).json({ ok: true, ignored: 'unauthorized_chat' });
    }

    const text = message.text.trim();
    const phNow = getPhNowParts();

    if (/^\/(start|help)/i.test(text)) {
      await sendTelegramMessage(
        [
          '🤖 <b>Personal Daily Scheduler Bot (PH Time)</b>',
          '',
          '<b>Commands:</b>',
          '• <code>/today</code> — Show today’s schedule with 1-click <b>Mark Done</b> buttons',
          '• <code>/add 2:30pm Task name</code> — Add a task to Google Calendar today',
          '• <code>/sync</code> — Sync fixed schedules & upcoming Monthsaries/Anniversary to Google Calendar',
          '• <code>/next</code> — Show next Monthsary / Anniversary date',
        ].join('\n'),
        { chatId }
      );
    } else if (/^\/today/i.test(text)) {
      const fixed = getFixedSchedulesForDay(phNow.dayOfWeek);
      const lines = [`📅 <b>Schedule for ${phNow.dateStr} (PH Time)</b>`, ''];
      lines.push('<b>📌 Fixed Routine:</b>');
      const checklistItems = [];

      let calendarEvents = [];
      if (isGoogleCalendarConfigured()) {
        try {
          calendarEvents = await listEventsForDate(phNow.dateStr);
        } catch (err) {
          console.error('Failed to list GCal events in /today:', err.message);
        }
      }

      for (const f of fixed) {
        const gcalMatch = calendarEvents.find(
          (ev) => ev?.extendedProperties?.private?.personalSchedulerId === f.id
        );
        const isDone = Boolean(gcalMatch && String(gcalMatch.summary || '').startsWith('✅'));
        lines.push(`${isDone ? '✅' : '•'} <b>${formatTime12h(f.startTime)}</b> — ${escapeHtml(f.title)}`);
        checklistItems.push({
          refKey: f.id,
          title: `${formatTime12h(f.startTime)} ${f.title}`,
          done: isDone,
        });
      }

      const fixedIds = new Set(fixed.map((f) => f.id));
      const extra = calendarEvents.filter(
        (ev) => !fixedIds.has(ev?.extendedProperties?.private?.personalSchedulerId)
      );
      if (extra.length > 0) {
        lines.push('', '<b>🗓️ Google Calendar Tasks:</b>');
        for (const ev of extra) {
          const dt = ev.start?.dateTime
            ? formatTime12h(getPhNowParts(new Date(ev.start.dateTime)).timeStr)
            : 'All day';
          const isDone = String(ev.summary || '').startsWith('✅');
          lines.push(`${isDone ? '✅' : '•'} <b>${dt}</b> — ${escapeHtml(ev.summary || '(Untitled)')}`);
          checklistItems.push({
            refKey: `gcal:${String(ev.id).slice(0, 32)}`,
            title: ev.summary || '(Untitled)',
            done: isDone,
          });
        }
      }

      lines.push('', '<i>Tap any button below to mark a task Done (syncs ✅ to Google Calendar):</i>');
      await sendTelegramMessage(lines.join('\n'), {
        chatId,
        replyMarkup: buildChecklistKeyboard(phNow.dateStr, checklistItems),
      });
    } else if (/^\/add/i.test(text)) {
      const parsed = parseAddCommand(text);
      if (!parsed) {
        await sendTelegramMessage('Usage: <code>/add 2:30pm Finish video edit</code> or <code>/add Buy groceries</code>', { chatId });
      } else if (!isGoogleCalendarConfigured()) {
        await sendTelegramMessage('⚠️ Google Calendar is not configured yet in Vercel Environment Variables.', { chatId });
      } else {
        await createCalendarEvent({
          title: parsed.title,
          dateStr: phNow.dateStr,
          startTime: parsed.startTime || '09:00',
          duration: 30,
          isAllDay: !parsed.startTime,
          notes: 'Added via Telegram Bot',
          remindBeforeMinutes: 15,
        });
        const when = parsed.startTime ? `at <b>${formatTime12h(parsed.startTime)}</b>` : '(All day)';
        await sendTelegramMessage(`✅ Added to Google Calendar (${phNow.dateStr} ${when}):\n<b>${escapeHtml(parsed.title)}</b>`, { chatId });
      }
    } else if (/^\/sync/i.test(text)) {
      if (!isGoogleCalendarConfigured()) {
        await sendTelegramMessage('⚠️ Google Calendar is not configured yet in Vercel Environment Variables.', { chatId });
      } else {
        const { created, skipped } = await syncFixedSchedulesToCalendar();
        await sendTelegramMessage(
          `✅ <b>Google Calendar Sync Complete</b>\nCreated: <b>${created.length}</b>\nAlready synced: <b>${skipped.length}</b>`,
          { chatId }
        );
      }
    } else if (/^\/next/i.test(text)) {
      const nextMs = getNextMilestone(phNow);
      if (nextMs) {
        const cadence =
          nextMs.type === 'anniversary'
            ? 'Everyday reminders for the whole week before (Nov 4–10 at 9:00 AM PH Time).'
            : 'Everyday reminders 2 days before (9th & 10th at 9:00 AM PH Time).';
        await sendTelegramMessage(
          `${nextMs.emoji} <b>Next Milestone:</b> ${escapeHtml(nextMs.label)}\n📅 Date: <b>${nextMs.dateStr}</b>\n⏰ ${cadence}`,
          { chatId }
        );
      }
    } else {
      await sendTelegramMessage('Send <code>/help</code> to see available commands.', { chatId });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook error:', err);
    return res.status(200).json({ ok: false, error: err.message });
  }
}
