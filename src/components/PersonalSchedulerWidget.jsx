import React, { useState, useMemo } from 'react';
import { Bell, Calendar, Send, RefreshCw, X, Heart, CheckCircle2, AlertCircle, RotateCcw } from 'lucide-react';
import {
  DEFAULT_FIXED_SCHEDULES,
  getPhNowParts,
  getMilestoneForDate,
  formatTime12h,
} from '../config/personalSchedule.js';
import { restoreDefaultFixedSchedule } from '../utils/seedPersonalSchedule.js';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function computeNextMilestone() {
  const phNow = getPhNowParts();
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

export default function PersonalSchedulerWidget() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState(null); // { type: 'ok' | 'err', text: string }

  const nextMilestone = useMemo(() => computeNextMilestone(), []);

  async function callApi(label, url, options = {}) {
    setBusy(label);
    setStatus(null);
    try {
      const res = await fetch(url, options);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    } catch (err) {
      setStatus({ type: 'err', text: err.message });
      return null;
    } finally {
      setBusy('');
    }
  }

  async function handleSyncFixedToGoogle() {
    const data = await callApi('sync_fixed', '/api/google-calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_fixed' }),
    });
    if (data) {
      setStatus({
        type: 'ok',
        text: `Google Calendar synced! Created: ${data.created?.length || 0}, Already existed: ${data.skipped?.length || 0}.`,
      });
    }
  }

  async function handleSyncTodayTasksToGoogle() {
    const phNow = getPhNowParts();
    let allTasks = [];
    try {
      allTasks = JSON.parse(window.localStorage.getItem('day-planner-tasks') || '[]');
    } catch (_) {
      allTasks = [];
    }
    const todayTasks = allTasks.filter((t) => t && t.date === phNow.dateStr && !t.completed);
    if (todayTasks.length === 0) {
      setStatus({ type: 'ok', text: `No extra custom tasks found for today (${phNow.dateStr}).` });
      return;
    }
    const data = await callApi('sync_today', '/api/google-calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_day_tasks', dateStr: phNow.dateStr, tasks: todayTasks }),
    });
    if (data) {
      setStatus({
        type: 'ok',
        text: `Synced today's tasks! Created: ${data.created?.length || 0}, Skipped: ${data.skipped?.length || 0}.`,
      });
    }
  }

  async function handleSendTelegram(mode) {
    const data = await callApi(`tg_${mode}`, `/api/telegram-remind?mode=${mode}`);
    if (data) {
      setStatus({
        type: 'ok',
        text: mode === 'digest' ? 'Morning Digest sent to your Telegram!' : 'Test ping sent to your Telegram!',
      });
    }
  }

  function handleRestoreDefaults() {
    const count = restoreDefaultFixedSchedule();
    setStatus({
      type: 'ok',
      text: `Restored ${count} default fixed schedule templates. Refreshing timeline...`,
    });
    setTimeout(() => window.location.reload(), 700);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Telegram & Google Calendar Sync"
        className="fixed top-2.5 left-14 z-[9990] flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-md transition hover:bg-indigo-500 active:scale-95"
      >
        <Bell className="h-3.5 w-3.5" />
        <span>Telegram &amp; GCal</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-indigo-500" />
                <h2 className="text-base font-bold">Personal Scheduler · Telegram &amp; GCal</h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              {/* Next Milestone Card */}
              {nextMilestone && (
                <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-900/50 dark:bg-rose-950/30">
                  <Heart className="mt-0.5 h-5 w-5 shrink-0 text-rose-500" />
                  <div>
                    <div className="font-semibold text-rose-700 dark:text-rose-300">
                      Next Milestone: {nextMilestone.label} ({nextMilestone.dateStr})
                    </div>
                    <div className="text-xs text-rose-600/80 dark:text-rose-300/80">
                      {nextMilestone.type === 'anniversary'
                        ? 'Everyday Telegram reminders whole week before (Nov 4–10 · 9:00 AM PH) & on Nov 11.'
                        : 'Everyday Telegram reminders 2 days before (9th & 10th · 9:00 AM PH) & on the 11th.'}
                    </div>
                  </div>
                </div>
              )}

              {/* Fixed Routine List */}
              <div>
                <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Default Fixed Schedule (PH Time · UTC+8)
                </div>
                <div className="space-y-1.5">
                  {DEFAULT_FIXED_SCHEDULES.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/60"
                    >
                      <div>
                        <div className="font-medium">{item.title}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {item.recurrenceType === 'daily'
                            ? 'Every day'
                            : item.daysOfWeek.map((d) => DAY_NAMES[d]).join(', ')}
                          {' · '}
                          {item.remindBeforeMinutes > 0
                            ? `Telegram ping ${item.remindBeforeMinutes}m before`
                            : 'Exact-time Telegram ping'}
                        </div>
                      </div>
                      <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                        {formatTime12h(item.startTime)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleSyncFixedToGoogle}
                  className="flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${busy === 'sync_fixed' ? 'animate-spin' : ''}`} />
                  Sync Fixed &amp; Monthsaries → GCal
                </button>

                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleSyncTodayTasksToGoogle}
                  className="flex items-center justify-center gap-2 rounded-xl bg-slate-800 px-3 py-2.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-slate-700 dark:hover:bg-slate-600"
                >
                  <Calendar className="h-4 w-4" />
                  Sync Today&apos;s Tasks → GCal
                </button>

                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => handleSendTelegram('digest')}
                  className="flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  Send Daily Digest to Telegram
                </button>

                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => handleSendTelegram('test')}
                  className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Bell className="h-4 w-4" />
                  Test Telegram Ping
                </button>
              </div>

              <button
                type="button"
                onClick={handleRestoreDefaults}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore Default Fixed Schedule on Timeline
              </button>

              {status && (
                <div
                  className={`flex items-start gap-2 rounded-xl p-3 text-xs ${
                    status.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-200'
                  }`}
                >
                  {status.type === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{status.text}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
