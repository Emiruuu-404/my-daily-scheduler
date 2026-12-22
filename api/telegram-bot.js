/**
 * Vercel API Route: /api/telegram-bot
 *
 * Full Telegram-First Personal Scheduler (PH Time · UTC+8):
 *  - Natural Taglish/English Create: "2pm today clean motor", "sa Friday 7pm dinner", "Dec 28 2pm haircut", "in 2 hours drink water"
 *  - Recurring Create: "every Friday 8am pay bills", "every 15th pay rent", "every day 7am stretch"
 *  - Voice Notes: Gemini 2.5 Flash multimodal audio parser (requires free GEMINI_API_KEY)
 *  - 1-Tap Undo on newly scheduled tasks + 1-Tap Done & Snooze 30m on reminders
 *  - Full CRUD: /today, /edit (move/resched/rename), /delete (1-click 🗑️), /history (with Gym/Supplements streaks), /clear, /next, /sync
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
  deleteTelegramMessage,
  buildChecklistKeyboard,
  buildDeleteKeyboard,
  buildUndoKeyboard,
  buildProgressBar,
  escapeHtml,
} from './_telegram.js';
import {
  isGoogleCalendarConfigured,
  listEventsForDate,
  listEventsInRange,
  createCalendarEvent,
  syncFixedSchedulesToCalendar,
  markCalendarEventStatus,
  deleteCalendarEvent,
  updateCalendarEvent,
  scheduleSnoozeFollowUp,
} from './_googleCalendar.js';
import {
  shiftPhDate,
  extractTimeFromStr,
  detectNaturalIntent,
  parseNaturalSchedule,
} from './_nlp.js';

async function parseWithGemini({ text, audioBase64, mimeType, phNow }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const prompt = [
    `Current Philippine Time (Asia/Manila, UTC+8): ${phNow.dateStr} ${phNow.timeStr}.`,
    'Extract the scheduled task from the user message or voice note (English or Tagalog/Taglish).',
    'Return ONLY valid JSON with no markdown fences:',
    '{"title":"Short clean task title","dateStr":"YYYY-MM-DD","startTime":"HH:MM or null","duration":30,"recurrenceRule":"RRULE:... or null"}',
  ].join('\n');

  const parts = [{ text: prompt }];
  if (text) parts.push({ text: `User text: ${text}` });
  if (audioBase64) {
    parts.push({
      inline_data: {
        mime_type: mimeType || 'audio/ogg',
        data: audioBase64,
      },
    });
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    }
  );

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.title) return null;
    const rule =
      typeof parsed.recurrenceRule === 'string' && parsed.recurrenceRule.startsWith('RRULE:')
        ? [parsed.recurrenceRule]
        : null;
    return {
      title: String(parsed.title).trim(),
      dateStr: /^\d{4}-\d{2}-\d{2}$/.test(parsed.dateStr || '') ? parsed.dateStr : phNow.dateStr,
      startTime: /^\d{2}:\d{2}$/.test(parsed.startTime || '') ? parsed.startTime : null,
      duration: Number(parsed.duration) || 30,
      recurrenceRules: rule,
      recurrenceLabel: rule ? 'Recurring' : null,
    };
  } catch (_) {
    return null;
  }
}

async function downloadTelegramFileBase64(fileId) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const info = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
  ).then((r) => r.json());
  if (!info.ok || !info.result?.file_path) {
    throw new Error('Could not retrieve Telegram voice file.');
  }
  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${token}/${info.result.file_path}`
  );
  const buf = Buffer.from(await fileRes.arrayBuffer());
  return buf.toString('base64');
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

  // 1-tap Undo on newly created task confirmation
  if (action === 'undo') {
    try {
      await deleteCalendarEvent({ dateStr: dateStr || phNow.dateStr, refKey });
    } catch (err) {
      console.error('Undo delete failed:', err.message);
    }
    await answerCallbackQuery(callbackQuery.id, 'Undone & removed from Calendar! 🗑️');
    try {
      await deleteTelegramMessage(chatId, messageId);
    } catch (_) {
      await editTelegramMessage(chatId, messageId, '🗑️ Undone.');
    }
    return;
  }

  // 1-tap Snooze 30m on reminder cards
  if (action === 'snooze') {
    const rawMsgText = callbackQuery.message?.text || 'Reminder';
    try {
      const snoozed = await scheduleSnoozeFollowUp({ title: rawMsgText, snoozeMinutes: 30 });
      const when = snoozed.scheduled ? ` (${formatTime12h(snoozed.startTime)})` : '';
      await answerCallbackQuery(callbackQuery.id, `Snoozed +30m${when} ⏰`);
    } catch (err) {
      console.error('Snooze failed:', err.message);
      await answerCallbackQuery(callbackQuery.id, 'Snooze failed.');
    }
    try {
      await deleteTelegramMessage(chatId, messageId);
    } catch (_) {
      await editTelegramMessage(chatId, messageId, '⏰ Snoozed +30m');
    }
    return;
  }

  // 1-tap Delete from /delete menu
  if (action === 'del') {
    let delNote = 'Deleted! 🗑️';
    try {
      const delRes = await deleteCalendarEvent({ dateStr: dateStr || phNow.dateStr, refKey });
      if (!delRes.deleted) delNote = 'Already removed';
    } catch (err) {
      delNote = `Error: ${err.message}`;
    }
    const existingRows = callbackQuery.message?.reply_markup?.inline_keyboard || [];
    const remainingRows = existingRows.filter(
      (row) => !row.some((btn) => btn.callback_data === data)
    );
    await answerCallbackQuery(callbackQuery.id, delNote);

    if (remainingRows.length === 0) {
      try {
        await deleteTelegramMessage(chatId, messageId);
      } catch (_) {
        await editTelegramMessage(chatId, messageId, '🗑️ All selected tasks deleted.');
      }
    } else {
      const originalHtml = escapeHtml(callbackQuery.message?.text || '');
      await editTelegramMessage(chatId, messageId, originalHtml, {
        inline_keyboard: remainingRows,
      });
    }
    return;
  }

  // Done / Skip -> syncs ✅ + exact PH timestamp to Google Calendar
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
    await answerCallbackQuery(callbackQuery.id, 'Done! ✅' + gcalNote);
    try {
      await deleteTelegramMessage(chatId, messageId);
    } catch (_) {
      await editTelegramMessage(chatId, messageId, `✅ Done (${formatTime12h(phNow.timeStr)} PH)`);
    }
    return;
  }

  if (action === 'listdone') {
    const existingRows = callbackQuery.message?.reply_markup?.inline_keyboard || [];
    const remainingRows = existingRows.filter(
      (row) => !row.some((btn) => btn.callback_data === data)
    );
    await answerCallbackQuery(callbackQuery.id, 'Done! ✅' + gcalNote);

    if (remainingRows.length === 0) {
      try {
        await deleteTelegramMessage(chatId, messageId);
      } catch (_) {
        await editTelegramMessage(chatId, messageId, '✨ All done for today!');
      }
    } else {
      const originalHtml = escapeHtml(callbackQuery.message?.text || '');
      await editTelegramMessage(chatId, messageId, originalHtml, {
        inline_keyboard: remainingRows,
      });
    }
    return;
  }

  await answerCallbackQuery(callbackQuery.id, 'Updated!');
}

async function scheduleParsedTask(parsed, chatId, sourceLabel = 'Telegram') {
  if (!isGoogleCalendarConfigured()) {
    await sendTelegramMessage('⚠️ Google Calendar is not configured yet.', { chatId });
    return;
  }
  const created = await createCalendarEvent({
    title: parsed.title,
    dateStr: parsed.dateStr,
    startTime: parsed.startTime || '09:00',
    duration: parsed.duration || 30,
    isAllDay: !parsed.startTime,
    recurrenceRules: parsed.recurrenceRules || null,
    notes: `Added via ${sourceLabel}`,
    remindBeforeMinutes: 60,
  });

  const timeDisplay = parsed.startTime ? formatTime12h(parsed.startTime) : 'All day';
  const lines = [
    '✅ <b>TASK SCHEDULED</b>',
    '━━━━━━━━━━━━━━━━━━',
    `📅 <b>Date:</b> ${parsed.dateStr}`,
    `⏰ <b>Time:</b> ${timeDisplay}`,
    `📌 <b>Task:</b> ${escapeHtml(parsed.title)}`,
  ];
  if (parsed.recurrenceLabel) {
    lines.push(`🔁 <b>Repeat:</b> ${escapeHtml(parsed.recurrenceLabel)}`);
  }
  if (parsed.startTime) {
    lines.push('🔔 <b>Reminder:</b> 1 hr before');
  }

  await sendTelegramMessage(lines.join('\n'), {
    chatId,
    replyMarkup: created?.id ? buildUndoKeyboard(parsed.dateStr, created.id) : undefined,
  });
}

async function sendScheduleForDate(dateStr, dayOfWeek, chatId) {
  const fixed = getFixedSchedulesForDay(dayOfWeek);
  const checklistItems = [];

  let calendarEvents = [];
  if (isGoogleCalendarConfigured()) {
    try {
      calendarEvents = await listEventsForDate(dateStr);
    } catch (err) {
      console.error('Failed to list GCal events:', err.message);
    }
  }

  for (const f of fixed) {
    const gcalMatch = calendarEvents.find(
      (ev) => ev?.extendedProperties?.private?.personalSchedulerId === f.id
    );
    const isDone = Boolean(gcalMatch && String(gcalMatch.summary || '').startsWith('✅'));
    if (!isDone) {
      const [h, m] = f.startTime.split(':').map(Number);
      checklistItems.push({
        refKey: f.id,
        timeLabel: formatTime12h(f.startTime),
        name: f.title,
        title: `${formatTime12h(f.startTime)} — ${f.title}`,
        sortMin: h * 60 + m,
        done: false,
      });
    }
  }

  const fixedIds = new Set(fixed.map((f) => f.id));
  const extra = calendarEvents.filter((ev) => {
    const priv = ev?.extendedProperties?.private || {};
    if (fixedIds.has(priv.personalSchedulerId)) return false;
    if (priv.snoozeReminder === 'true') return false;
    return true;
  });

  for (const ev of extra) {
    if (String(ev.summary || '').startsWith('✅')) continue;
    const phStart = ev.start?.dateTime ? getPhNowParts(new Date(ev.start.dateTime)) : null;
    const dt = phStart ? formatTime12h(phStart.timeStr) : 'All day';
    const name = ev.summary || '(Untitled)';
    checklistItems.push({
      refKey: `gcal:${String(ev.id).slice(0, 32)}`,
      timeLabel: dt,
      name,
      title: `${dt} — ${name}`,
      sortMin: phStart ? phStart.minutesSinceMidnight : -1,
      done: false,
    });
  }

  checklistItems.sort((a, b) => (a.sortMin ?? 9999) - (b.sortMin ?? 9999));

  if (checklistItems.length === 0) {
    await sendTelegramMessage(`✨ <b>All tasks completed for ${dateStr}!</b>`, { chatId });
  } else {
    const sections = [
      `📅 <b>SCHEDULE (${dateStr} · PH Time)</b>`,
      '━━━━━━━━━━━━━━━━━━',
      '',
    ];
    for (const item of checklistItems) {
      sections.push(`• <b>${item.timeLabel}</b> — ${escapeHtml(item.name)}`);
    }
    sections.push('', '👇 <i>Tap a button below to mark Done:</i>');

    await sendTelegramMessage(sections.join('\n'), {
      chatId,
      replyMarkup: buildChecklistKeyboard(dateStr, checklistItems),
    });
  }
}

async function sendHistoryLog(phNow, chatId, days = 7) {
  if (!isGoogleCalendarConfigured()) {
    await sendTelegramMessage('⚠️ Google Calendar is not configured yet.', { chatId });
    return;
  }

  const startDate = shiftPhDate(phNow, -(days - 1));
  const endDate = phNow.dateStr;
  const events = await listEventsInRange(startDate, endDate);

  // Exclude milestone banners and temporary snooze pings
  const taskEvents = events.filter((ev) => {
    const priv = ev?.extendedProperties?.private || {};
    if ((priv.personalSchedulerId || '').startsWith('milestone-')) return false;
    if (priv.snoozeReminder === 'true') return false;
    return true;
  });

  if (taskEvents.length === 0) {
    await sendTelegramMessage(
      `📊 <b>7-DAY TASK HISTORY</b>\n━━━━━━━━━━━━━━━━━━\n<i>No logged tasks from ${startDate} to ${endDate}.</i>`,
      { chatId }
    );
    return;
  }

  let doneCount = 0;
  let missedCount = 0;
  let gymDone = 0;
  let gymTotal = 0;
  let suppDone = 0;
  let suppTotal = 0;
  const nowMs = Date.now();
  const byDate = new Map();

  for (const ev of taskEvents) {
    const summary = ev.summary || '(Untitled)';
    const isDone = summary.startsWith('✅');
    const isSkipped = summary.startsWith('⏭️');

    const rawStart = ev.start?.dateTime || ev.start?.date || endDate;
    const rawEnd = ev.end?.dateTime || ev.end?.date || rawStart;
    const phStart = ev.start?.dateTime ? getPhNowParts(new Date(rawStart)) : null;
    const dayKey = phStart ? phStart.dateStr : rawStart.slice(0, 10);
    const timeLabel = phStart ? formatTime12h(phStart.timeStr) : 'All day';

    const endMs = ev.end?.dateTime
      ? new Date(rawEnd).getTime()
      : new Date(`${dayKey}T23:59:59+08:00`).getTime();
    const isPast = endMs < nowMs;

    let state = 'upcoming';
    if (isDone) {
      state = 'done';
      doneCount++;
    } else if (isSkipped) {
      state = 'skipped';
    } else if (isPast) {
      state = 'missed';
      missedCount++;
    }

    const psId = ev?.extendedProperties?.private?.personalSchedulerId || '';
    if (psId === 'fixed-gym-mtwfs' || /\bgym\b/i.test(summary)) {
      gymTotal++;
      if (isDone) gymDone++;
    }
    if (psId === 'fixed-supplements' || /\b(creatine|fish oil)\b/i.test(summary)) {
      suppTotal++;
      if (isDone) suppDone++;
    }

    if (!byDate.has(dayKey)) byDate.set(dayKey, []);
    byDate.get(dayKey).push({ summary, state, timeLabel });
  }

  const pct = Math.round((doneCount / taskEvents.length) * 100);
  const bar = buildProgressBar(doneCount, taskEvents.length, 10);
  const lines = [
    '📊 <b>7-DAY TASK HISTORY</b>',
    '━━━━━━━━━━━━━━━━━━',
    `🗓️ <b>Range:</b> ${startDate} → ${endDate}`,
    `📈 <b>Progress:</b> <code>${bar}</code> <b>${pct}%</b> (${doneCount}/${taskEvents.length} Done${missedCount > 0 ? ` · ${missedCount} Missed` : ''})`,
  ];

  const streakParts = [];
  if (gymTotal > 0) streakParts.push(`🏋️ Gym: <b>${gymDone}/${gymTotal}</b>`);
  if (suppTotal > 0) streakParts.push(`💊 Supplements: <b>${suppDone}/${suppTotal}</b>`);
  if (streakParts.length > 0) {
    lines.push(`🔥 <b>Streaks:</b> ${streakParts.join('  ·  ')}`);
  }

  const sortedDates = [...byDate.keys()].sort((a, b) => (a < b ? 1 : -1));
  for (const d of sortedDates) {
    const dayItems = byDate.get(d);
    const dayDone = dayItems.filter((i) => i.state === 'done').length;
    lines.push('', `📆 <b>${d}</b> — <i>${dayDone}/${dayItems.length} Done</i>`);
    for (const item of dayItems) {
      const icon =
        item.state === 'done'
          ? '✅'
          : item.state === 'missed'
            ? '❌'
            : item.state === 'skipped'
              ? '⏭️'
              : '⏳';
      const clean = item.summary.replace(/^✅\s*/, '').replace(/^⏭️\s*\[Skipped\]\s*/, '');
      const suffix = item.state === 'missed' ? ' <i>(Missed)</i>' : '';
      lines.push(`  ${icon} <b>${item.timeLabel}</b> — ${escapeHtml(clean)}${suffix}`);
    }
  }

  await sendTelegramMessage(lines.join('\n'), { chatId });
}

async function clearRecentChat(chatId, latestMessageId, maxBack = 60) {
  const startId = Math.max(1, latestMessageId - maxBack + 1);
  const ids = [];
  for (let id = latestMessageId; id >= startId; id--) {
    ids.push(id);
  }
  const batchSize = 15;
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    await Promise.allSettled(chunk.map((id) => deleteTelegramMessage(chatId, id)));
  }
  await sendTelegramMessage('🧹 <b>Chat cleared</b> · /today · /history', { chatId });
}

async function sendDeleteMenu(dateStr, chatId) {
  if (!isGoogleCalendarConfigured()) {
    await sendTelegramMessage('⚠️ Google Calendar is not configured yet.', { chatId });
    return;
  }
  const events = await listEventsForDate(dateStr);
  const items = events
    .filter((ev) => {
      const priv = ev?.extendedProperties?.private || {};
      if ((priv.personalSchedulerId || '').startsWith('milestone-')) return false;
      if (priv.snoozeReminder === 'true') return false;
      return true;
    })
    .map((ev) => {
      const phStart = ev.start?.dateTime ? getPhNowParts(new Date(ev.start.dateTime)) : null;
      const dt = phStart ? formatTime12h(phStart.timeStr) : 'All day';
      return {
        refKey: `gcal:${String(ev.id).slice(0, 32)}`,
        title: `${dt} — ${(ev.summary || '(Untitled)').replace(/^✅\s*/, '')}`,
      };
    });

  if (items.length === 0) {
    await sendTelegramMessage(`🗑️ No tasks found for ${dateStr} to delete.`, { chatId });
    return;
  }

  await sendTelegramMessage(
    `🗑️ <b>DELETE TASK (${dateStr})</b>\n━━━━━━━━━━━━━━━━━━\n<i>Tap any task below to delete it from Google Calendar:</i>`,
    { chatId, replyMarkup: buildDeleteKeyboard(dateStr, items) }
  );
}

async function handleEditCommand(rawText, phNow, chatId) {
  const cleaned = rawText.replace(/^\/edit(@\w+)?\s*/i, '').trim();
  const match = cleaned.match(/^(?:(?:move|resched|reschedule|edit|change|rename)\s+)?(.+?)\s+(?:to|sa)\s+(.+)$/i);
  if (!match) {
    await sendTelegramMessage(
      [
        '✏️ <b>HOW TO EDIT / RESCHEDULE</b>',
        '━━━━━━━━━━━━━━━━━━',
        '• <code>move gym to 6pm</code>',
        '• <code>resched clean motor to 4:30pm</code>',
        '• <code>rename clean motor to wash bike</code>',
        '• <code>/edit gym to 6pm</code>',
      ].join('\n'),
      { chatId }
    );
    return;
  }

  let query = match[1].trim();
  let targetVal = match[2].trim();
  const isTomorrowQuery = /\b(tomorrow|bukas|tmrw|tom)\b/i.test(query);
  const dateStr = shiftPhDate(phNow, isTomorrowQuery ? 1 : 0);
  query = query.replace(/\b(today|ngayon|tomorrow|bukas|tmrw|tom)\b/gi, '').trim();

  const isRename = /^rename\b/i.test(cleaned);
  const newStartTime = isRename ? null : extractTimeFromStr(targetVal);
  const isTargetTomorrow = /\b(tomorrow|bukas|tmrw|tom)\b/i.test(targetVal);
  const newDateStr = isTargetTomorrow ? shiftPhDate(phNow, 1) : null;
  const newTitle =
    !newStartTime && !newDateStr ? targetVal.charAt(0).toUpperCase() + targetVal.slice(1) : null;

  const res = await updateCalendarEvent({ dateStr, query, newStartTime, newDateStr, newTitle });
  if (!res.updated) {
    await sendTelegramMessage(
      `❌ Could not find task matching "<b>${escapeHtml(query)}</b>" on ${dateStr}.`,
      { chatId }
    );
    return;
  }

  await sendTelegramMessage(
    [
      '✏️ <b>TASK UPDATED</b>',
      '━━━━━━━━━━━━━━━━━━',
      `📅 <b>Date:</b> ${res.dateStr}`,
      `⏰ <b>Time:</b> ${res.startTime ? formatTime12h(res.startTime) : 'All day'}`,
      `📌 <b>Task:</b> ${escapeHtml(res.summary)}`,
    ].join('\n'),
    { chatId }
  );
}

async function handleDeleteNatural(rawText, phNow, chatId) {
  let query = rawText
    .replace(/^\/delete(@\w+)?\s*/i, '')
    .replace(/^(delete|remove|cancel|del)\s+/i, '')
    .trim();
  if (!query) {
    await sendDeleteMenu(phNow.dateStr, chatId);
    return;
  }
  const isTomorrow = /\b(tomorrow|bukas|tmrw|tom)\b/i.test(query);
  const dateStr = shiftPhDate(phNow, isTomorrow ? 1 : 0);
  query = query.replace(/\b(today|ngayon|tomorrow|bukas|tmrw|tom)\b/gi, '').trim();

  const res = await deleteCalendarEvent({ dateStr, query });
  if (!res.deleted) {
    await sendTelegramMessage(
      `❌ Could not find task matching "<b>${escapeHtml(query)}</b>" on ${dateStr}.`,
      { chatId }
    );
    return;
  }
  await sendTelegramMessage(`🗑️ <b>Deleted:</b> ${escapeHtml(res.summary)} (${dateStr})`, { chatId });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, info: 'Telegram Bot Webhook active.' });
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const allowedChatId = process.env.TELEGRAM_CHAT_ID ? String(process.env.TELEGRAM_CHAT_ID) : null;

    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query, allowedChatId);
      return res.status(200).json({ ok: true, handled: 'callback_query' });
    }

    const message = update.message || update.edited_message;
    if (!message) {
      return res.status(200).json({ ok: true });
    }

    const chatId = String(message.chat.id);
    if (allowedChatId && chatId !== allowedChatId) {
      return res.status(200).json({ ok: true, ignored: 'unauthorized_chat' });
    }

    const phNow = getPhNowParts();

    // Voice Notes
    if (message.voice) {
      if (!process.env.GEMINI_API_KEY) {
        await sendTelegramMessage(
          '🎤 Voice commands need a free <code>GEMINI_API_KEY</code> in Vercel env vars. Meanwhile, type naturally like: <code>sa Friday 7pm dinner</code>',
          { chatId }
        );
        return res.status(200).json({ ok: true, missing: 'GEMINI_API_KEY' });
      }
      const audioBase64 = await downloadTelegramFileBase64(message.voice.file_id);
      const parsed = await parseWithGemini({
        audioBase64,
        mimeType: message.voice.mime_type || 'audio/ogg',
        phNow,
      });
      if (!parsed) {
        await sendTelegramMessage('🎤 Sorry, hindi ko naintindihan yung voice note. Try again?', { chatId });
      } else {
        await scheduleParsedTask(parsed, chatId, 'Telegram Voice');
      }
      return res.status(200).json({ ok: true, handled: 'voice' });
    }

    if (!message.text) {
      return res.status(200).json({ ok: true });
    }

    const text = message.text.trim();

    if (/^\/(start|help)/i.test(text)) {
      await sendTelegramMessage(
        [
          '🤖 <b>MY DAILY SCHEDULER (PH Time)</b>',
          '━━━━━━━━━━━━━━━━━━',
          '<b>Type naturally or send a voice note:</b>',
          '• <code>2pm today clean motor</code>',
          '• <code>sa Friday 7pm dinner</code>',
          '• <code>Dec 28 2pm haircut</code>',
          '• <code>in 2 hours drink water</code>',
          '• <code>every Friday 8am pay bills</code>',
          '• <code>move gym to 6pm</code>',
          '',
          '<b>Commands:</b>',
          '• <code>/today</code> — Remaining tasks today',
          '• <code>/edit</code> — Reschedule or rename a task',
          '• <code>/delete</code> — 1-click delete tasks',
          '• <code>/history</code> — 7-day log, progress & streaks',
          '• <code>/clear</code> — Clear chat (history stays safe)',
          '• <code>/next</code> — Next Monthsary / Anniversary',
          '• <code>/sync</code> — Sync fixed routine to Google Calendar',
        ].join('\n'),
        { chatId }
      );
    } else if (/^\/today/i.test(text)) {
      await sendScheduleForDate(phNow.dateStr, phNow.dayOfWeek, chatId);
    } else if (/^\/(history|stats)/i.test(text)) {
      await sendHistoryLog(phNow, chatId, 7);
    } else if (/^\/clear/i.test(text)) {
      await clearRecentChat(chatId, message.message_id);
    } else if (/^\/delete/i.test(text)) {
      await handleDeleteNatural(text, phNow, chatId);
    } else if (/^\/edit/i.test(text)) {
      await handleEditCommand(text, phNow, chatId);
    } else if (/^\/sync/i.test(text)) {
      if (!isGoogleCalendarConfigured()) {
        await sendTelegramMessage('⚠️ Google Calendar is not configured yet.', { chatId });
      } else {
        const { created, skipped } = await syncFixedSchedulesToCalendar();
        await sendTelegramMessage(
          `✅ <b>Synced</b> · Created: ${created.length} · Already synced: ${skipped.length}`,
          { chatId }
        );
      }
    } else if (/^\/next/i.test(text)) {
      const nextMs = getNextMilestone(phNow);
      if (nextMs) {
        const cadence =
          nextMs.type === 'anniversary'
            ? 'Everyday reminders whole week before (Nov 4–10 · 9:00 AM PH).'
            : 'Everyday reminders 2 days before (9th & 10th · 9:00 AM PH).';
        await sendTelegramMessage(
          `${nextMs.emoji} <b>${escapeHtml(nextMs.label)}</b> · ${nextMs.dateStr}\n<i>${cadence}</i>`,
          { chatId }
        );
      }
    } else if (text.startsWith('/') && !/^\/add\b/i.test(text)) {
      await sendTelegramMessage('Unknown command. Tap /help to see available commands.', { chatId });
    } else {
      const intent = detectNaturalIntent(text);
      if (intent.type === 'show_schedule') {
        const targetDate = shiftPhDate(phNow, intent.dayOffset);
        const targetDow = (phNow.dayOfWeek + intent.dayOffset) % 7;
        await sendScheduleForDate(targetDate, targetDow, chatId);
      } else if (intent.type === 'history') {
        await sendHistoryLog(phNow, chatId, 7);
      } else if (intent.type === 'clear') {
        await clearRecentChat(chatId, message.message_id);
      } else if (intent.type === 'delete_natural') {
        await handleDeleteNatural(text, phNow, chatId);
      } else if (intent.type === 'edit_natural') {
        await handleEditCommand(text, phNow, chatId);
      } else if (intent.type === 'next_milestone') {
        const nextMs = getNextMilestone(phNow);
        if (nextMs) {
          const cadence =
            nextMs.type === 'anniversary'
              ? 'Everyday reminders whole week before (Nov 4–10 · 9:00 AM PH).'
              : 'Everyday reminders 2 days before (9th & 10th · 9:00 AM PH).';
          await sendTelegramMessage(
            `${nextMs.emoji} <b>${escapeHtml(nextMs.label)}</b> · ${nextMs.dateStr}\n<i>${cadence}</i>`,
            { chatId }
          );
        }
      } else if (intent.type === 'help') {
        await sendTelegramMessage(
          'Try:\n• <code>what\'s my schedule today?</code>\n• <code>sa Friday 7pm dinner</code>\n• <code>in 2 hours drink water</code>\n• <code>every Friday 8am pay bills</code>',
          { chatId }
        );
      } else {
        let parsed = parseNaturalSchedule(text, phNow);
        if ((!parsed || !parsed.startTime) && process.env.GEMINI_API_KEY) {
          const aiParsed = await parseWithGemini({ text, phNow });
          if (aiParsed) parsed = aiParsed;
        }
        if (!parsed) {
          await sendTelegramMessage(
            'Example: <code>2pm today clean motor</code> or <code>sa Friday 7pm dinner</code>',
            { chatId }
          );
        } else {
          await scheduleParsedTask(parsed, chatId, 'Telegram');
        }
      }
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook error:', err);
    return res.status(200).json({ ok: false, error: err.message });
  }
}
