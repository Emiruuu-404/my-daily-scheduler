/**
 * Vercel API Route: /api/telegram-bot
 *
 * Supports:
 *  - 1-click inline [ ✅ Done ] -> marks ✅ in Google Calendar & deletes the Telegram reminder
 *  - Natural text without /add (e.g., "2pm today clean motor", "bukas 9am dentist", "clean motor 2:30pm")
 *  - Telegram Voice Notes (requires free GEMINI_API_KEY in Vercel env vars)
 *  - Slash commands: /today, /add, /sync, /next, /help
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
} from './_googleCalendar.js';

function shiftPhDate(phNow, daysDelta) {
  const dt = new Date(Date.UTC(phNow.year, phNow.month - 1, phNow.day + daysDelta));
  const pad = (v) => String(v).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Fast local natural-language parser (works with ZERO API keys).
 * Handles:
 *  - "2pm today clean motor"
 *  - "today 2:30pm clean motor"
 *  - "bukas 9am dentist" / "tomorrow 9am dentist"
 *  - "clean motor at 2pm" / "14:00 clean motor"
 */
function parseNaturalTextLocal(rawInput, phNow) {
  let text = rawInput.replace(/^\/add(@\w+)?\s*/i, '').trim();
  if (!text) return null;

  let dateStr = phNow.dateStr;

  // Detect relative day keywords (English & Tagalog)
  if (/\b(tomorrow|bukas|tmrw|tom)\b/i.test(text)) {
    dateStr = shiftPhDate(phNow, 1);
    text = text.replace(/\b(tomorrow|bukas|tmrw|tom)\b/gi, ' ');
  } else if (/\b(today|ngayon|mamaya)\b/i.test(text)) {
    dateStr = phNow.dateStr;
    text = text.replace(/\b(today|ngayon|mamaya)\b/gi, ' ');
  }

  // Detect explicit YYYY-MM-DD
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    dateStr = isoMatch[1];
    text = text.replace(isoMatch[0], ' ');
  }

  // Detect 12h time (e.g., "2pm", "2:30 pm", "at 9am", "ng 5pm")
  let startTime = null;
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
    // Detect 24h time (e.g., "14:30")
    const m24 = text.match(/(?:\b(?:at|sa|ng)\s+)?\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (m24) {
      startTime = `${String(Number(m24[1])).padStart(2, '0')}:${m24[2]}`;
      text = text.replace(m24[0], ' ');
    }
  }

  const title = text.replace(/\s+/g, ' ').replace(/^[-,:.\s]+|[-,:.\s]+$/g, '').trim();
  if (!title) return null;

  // Capitalize first letter nicely
  const cleanTitle = title.charAt(0).toUpperCase() + title.slice(1);
  return { title: cleanTitle, dateStr, startTime, duration: 30 };
}

/**
 * Gemini 2.5 Flash multimodal parser for Telegram Voice Notes (and complex Taglish text).
 */
async function parseWithGemini({ text, audioBase64, mimeType, phNow }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const prompt = [
    `Current Philippine Time (Asia/Manila, UTC+8): ${phNow.dateStr} ${phNow.timeStr}.`,
    'Extract the scheduled task from the user message or voice note (English or Tagalog/Taglish).',
    'Return ONLY valid JSON with no markdown fences:',
    '{"title":"Short clean task title","dateStr":"YYYY-MM-DD","startTime":"HH:MM or null","duration":30}',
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
    return {
      title: String(parsed.title).trim(),
      dateStr: /^\d{4}-\d{2}-\d{2}$/.test(parsed.dateStr || '') ? parsed.dateStr : phNow.dateStr,
      startTime: /^\d{2}:\d{2}$/.test(parsed.startTime || '') ? parsed.startTime : null,
      duration: Number(parsed.duration) || 30,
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
  await createCalendarEvent({
    title: parsed.title,
    dateStr: parsed.dateStr,
    startTime: parsed.startTime || '09:00',
    duration: parsed.duration || 30,
    isAllDay: !parsed.startTime,
    notes: `Added via ${sourceLabel}`,
    remindBeforeMinutes: 60,
  });
  const timeDisplay = parsed.startTime ? formatTime12h(parsed.startTime) : 'All day';
  await sendTelegramMessage(
    [
      '✅ <b>TASK SCHEDULED</b>',
      '━━━━━━━━━━━━━━━━━━',
      `📅 <b>Date:</b> ${parsed.dateStr}`,
      `⏰ <b>Time:</b> ${timeDisplay}`,
      `📌 <b>Task:</b> ${escapeHtml(parsed.title)}`,
      ...(parsed.startTime ? ['🔔 <b>Reminder:</b> 1 hr before'] : []),
    ].join('\n'),
    { chatId }
  );
}

function detectNaturalIntent(text) {
  const lower = text.toLowerCase().trim();

  // Asking about today's or tomorrow's schedule (English & Taglish)
  if (
    /\b(schedule|sched|tasks?|agenda|gagawin|ganap|list)\b/.test(lower) &&
    (/\b(what|whats|what's|show|list|check|view|get|my|ano|anong|meron|today|ngayon|tomorrow|bukas)\b/.test(lower) ||
      lower.endsWith('?'))
  ) {
    const isTomorrow = /\b(tomorrow|bukas|tmrw|tom)\b/.test(lower);
    return { type: 'show_schedule', dayOffset: isTomorrow ? 1 : 0 };
  }

  // Natural delete / cancel intent: "delete clean motor", "cancel gym today"
  if (/^(delete|remove|cancel|del)\s+.+/i.test(lower)) {
    return { type: 'delete_natural' };
  }

  // Natural edit / reschedule / rename intent: "move gym to 6pm", "resched clean motor to 4pm", "rename clean motor to wash bike"
  if (/^(move|resched|reschedule|edit|change|rename)\s+.+\s+(to|sa)\s+.+/i.test(lower)) {
    return { type: 'edit_natural' };
  }

  // Clear Telegram chat messages (never touches Google Calendar history!)
  if (/^(clear|clean)\s*(all|chat|chats|messages|screen)?$/i.test(lower)) {
    return { type: 'clear' };
  }

  // Asking about history / logs / weekly stats
  if (/\b(history|logs?|stats?|report|completed|natapos)\b/.test(lower)) {
    return { type: 'history' };
  }

  // Asking about monthsary / anniversary
  if (/\b(monthsary|montsary|anniversary|anniv)\b/.test(lower) && (/\b(next|when|kailan|kelan|what|check|show)\b/.test(lower) || lower.endsWith('?'))) {
    return { type: 'next_milestone' };
  }

  // Any other question (ends with ? or starts with question words) without an explicit time -> never schedule as a task
  const hasTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b([01]?\d|2[0-3]):[0-5]\d\b/i.test(lower);
  if (!hasTime && (lower.endsWith('?') || /^(what|what's|whats|when|where|how|who|why|ano|anong|kailan|kelan|paano|show|list)\b/i.test(lower))) {
    return { type: 'help' };
  }

  return { type: 'schedule' };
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
      const item = {
        refKey: f.id,
        timeLabel: formatTime12h(f.startTime),
        name: f.title,
        title: `${formatTime12h(f.startTime)} — ${f.title}`,
        sortMin: h * 60 + m,
        done: false,
      };
      checklistItems.push(item);
    }
  }

  const fixedIds = new Set(fixed.map((f) => f.id));
  const extra = calendarEvents.filter(
    (ev) => !fixedIds.has(ev?.extendedProperties?.private?.personalSchedulerId)
  );
  for (const ev of extra) {
    if (String(ev.summary || '').startsWith('✅')) continue;
    const phStart = ev.start?.dateTime ? getPhNowParts(new Date(ev.start.dateTime)) : null;
    const dt = phStart ? formatTime12h(phStart.timeStr) : 'All day';
    const name = ev.summary || '(Untitled)';
    const item = {
      refKey: `gcal:${String(ev.id).slice(0, 32)}`,
      timeLabel: dt,
      name,
      title: `${dt} — ${name}`,
      sortMin: phStart ? phStart.minutesSinceMidnight : -1,
      done: false,
    };
    checklistItems.push(item);
  }

  // Sort all remaining items chronologically by time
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

  // Exclude milestone banners from task completion stats
  const taskEvents = events.filter((ev) => {
    const psId = ev?.extendedProperties?.private?.personalSchedulerId || '';
    return !psId.startsWith('milestone-');
  });

  if (taskEvents.length === 0) {
    await sendTelegramMessage(`📊 <b>7-DAY TASK HISTORY</b>\n━━━━━━━━━━━━━━━━━━\n<i>No logged tasks from ${startDate} to ${endDate}.</i>`, { chatId });
    return;
  }

  let doneCount = 0;
  let missedCount = 0;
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

    // Determine if past end time (Missed) vs still ahead (Upcoming)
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

  // Show newest days first (up to 7 days)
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
  // Delete in parallel batches of 15 for speed (Telegram only deletes messages < 48h old)
  const batchSize = 15;
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    await Promise.allSettled(chunk.map((id) => deleteTelegramMessage(chatId, id)));
  }
  // Leave 1 clean anchor message so the chat stays visible at the top of Telegram's chat list
  await sendTelegramMessage('🧹 <b>Chat cleared</b> · /today · /history', { chatId });
}

function extractTimeFromStr(str) {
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

async function sendDeleteMenu(dateStr, chatId) {
  if (!isGoogleCalendarConfigured()) {
    await sendTelegramMessage('⚠️ Google Calendar is not configured yet.', { chatId });
    return;
  }
  const events = await listEventsForDate(dateStr);
  const items = events
    .filter((ev) => !(ev?.extendedProperties?.private?.personalSchedulerId || '').startsWith('milestone-'))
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
  const newTitle = !newStartTime && !newDateStr
    ? targetVal.charAt(0).toUpperCase() + targetVal.slice(1)
    : null;

  const res = await updateCalendarEvent({ dateStr, query, newStartTime, newDateStr, newTitle });
  if (!res.updated) {
    await sendTelegramMessage(`❌ Could not find task matching "<b>${escapeHtml(query)}</b>" on ${dateStr}.`, { chatId });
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
  let query = rawText.replace(/^\/delete(@\w+)?\s*/i, '').replace(/^(delete|remove|cancel|del)\s+/i, '').trim();
  if (!query) {
    await sendDeleteMenu(phNow.dateStr, chatId);
    return;
  }
  const isTomorrow = /\b(tomorrow|bukas|tmrw|tom)\b/i.test(query);
  const dateStr = shiftPhDate(phNow, isTomorrow ? 1 : 0);
  query = query.replace(/\b(today|ngayon|tomorrow|bukas|tmrw|tom)\b/gi, '').trim();

  const res = await deleteCalendarEvent({ dateStr, query });
  if (!res.deleted) {
    await sendTelegramMessage(`❌ Could not find task matching "<b>${escapeHtml(query)}</b>" on ${dateStr}.`, { chatId });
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

    // Handle Voice Notes (Telegram voice command!)
    if (message.voice) {
      if (!process.env.GEMINI_API_KEY) {
        await sendTelegramMessage(
          '🎤 Voice commands need a free <code>GEMINI_API_KEY</code> in Vercel env vars. For now, just type naturally like: <code>2pm today clean motor</code>',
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
          '🤖 <b>My Daily Scheduler (PH Time)</b>',
          '',
          'Just type naturally or send a voice note:',
          '• <code>2pm today clean motor</code>',
          '• <code>bukas 9am dentist</code>',
          '',
          '<b>Commands:</b>',
          '• <code>/today</code> — Remaining tasks today',
          '• <code>/edit</code> — Reschedule or rename a task',
          '• <code>/delete</code> — 1-click delete tasks',
          '• <code>/history</code> — Last 7 days completion log & stats',
          '• <code>/clear</code> — Clear Telegram chat (history stays saved)',
          '• <code>/next</code> — Next Monthsary / Anniversary',
          '• <code>/sync</code> — Sync fixed routine to Google Calendar',
        ].join('\n'),
        { chatId }
      );
    } else if (/^\/today/i.test(text)) {
      await sendScheduleForDate(phNow.dateStr, phNow.dayOfWeek, chatId);
    } else if (/^\/history/i.test(text)) {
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
      // Safety guard: never accidentally schedule unknown /commands as tasks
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
          'Try:\n• <code>what\'s my schedule today?</code>\n• <code>2pm today clean motor</code>\n• <code>bukas 9am dentist</code>',
          { chatId }
        );
      } else {
        // Natural text scheduling (works with or without /add!)
        let parsed = parseNaturalTextLocal(text, phNow);
        if ((!parsed || !parsed.startTime) && process.env.GEMINI_API_KEY) {
          const aiParsed = await parseWithGemini({ text, phNow });
          if (aiParsed) parsed = aiParsed;
        }
        if (!parsed) {
          await sendTelegramMessage('Example: <code>2pm today clean motor</code> or <code>bukas 9am dentist</code>', { chatId });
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
