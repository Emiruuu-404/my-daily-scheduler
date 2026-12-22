/**
 * Telegram Bot API helper (zero external dependencies, uses native fetch)
 * Supports inline keyboard buttons (1-click Mark Done / Skip) and callback updates.
 */

export function isTelegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

async function telegramRequest(method, payload) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('Missing TELEGRAM_BOT_TOKEN environment variable.');
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram API (${method}) error: ${data.description || res.statusText}`);
  }
  return data.result;
}

export async function sendTelegramMessage(text, options = {}) {
  const chatId = options.chatId || process.env.TELEGRAM_CHAT_ID;
  if (!chatId) {
    throw new Error('Missing TELEGRAM_CHAT_ID environment variable.');
  }

  return telegramRequest('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: options.parseMode || 'HTML',
    disable_web_page_preview: true,
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  });
}

export async function answerCallbackQuery(callbackQueryId, text = '') {
  return telegramRequest('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: false,
  });
}

export async function editTelegramMessage(chatId, messageId, text, replyMarkup = null) {
  return telegramRequest('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

/**
 * Build a 1-click inline keyboard row for a single reminder message.
 * callback_data max length in Telegram is 64 bytes, so keep payloads compact.
 */
export function buildSingleTaskKeyboard(dateStr, refKey) {
  const safeKey = String(refKey).slice(0, 40);
  return {
    inline_keyboard: [
      [
        { text: '✅ Mark Done', callback_data: `done|${dateStr}|${safeKey}` },
        { text: '⏭️ Skip Today', callback_data: `skip|${dateStr}|${safeKey}` },
      ],
    ],
  };
}

/**
 * Build 1-click inline checkoff buttons for a list of tasks (Morning Digest / /today).
 */
export function buildChecklistKeyboard(dateStr, items) {
  const rows = [];
  for (const item of items.slice(0, 10)) {
    const label = item.title.length > 26 ? `${item.title.slice(0, 25)}…` : item.title;
    const safeKey = String(item.refKey).slice(0, 40);
    rows.push([
      {
        text: item.done ? `✅ ${label}` : `⬜ Done: ${label}`,
        callback_data: item.done ? `noop` : `listdone|${dateStr}|${safeKey}`,
      },
    ]);
  }
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
