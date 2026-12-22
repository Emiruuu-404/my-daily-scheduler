import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Check,
  Plus,
  Trash2,
  Pencil,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Send,
  Heart,
  Clock,
  Dumbbell,
  Pill,
  Calendar as CalendarIcon,
  History,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  getPhNowParts,
  getFixedSchedulesForDay,
  getMilestoneForDate,
  formatTime12h,
} from './config/personalSchedule.js';

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shiftDate(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const pad = (v) => String(v).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function getDateMeta(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  return {
    year: y,
    month: m,
    day: d,
    dow,
    shortDay: SHORT_DAYS[dow],
    longDay: LONG_DAYS[dow],
    shortMonth: SHORT_MONTHS[m - 1],
    readable: `${LONG_DAYS[dow]}, ${SHORT_MONTHS[m - 1]} ${d}`,
  };
}

function getWeekDates(anchorDateStr) {
  const { dow } = getDateMeta(anchorDateStr);
  const sundayStr = shiftDate(anchorDateStr, -dow);
  return Array.from({ length: 7 }, (_, i) => shiftDate(sundayStr, i));
}

function computeLocalNextMilestone(phNow) {
  for (let offset = 0; offset <= 13; offset++) {
    const totalMonths = phNow.year * 12 + (phNow.month - 1) + offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    if (offset === 0 && phNow.day > 11) continue;
    const ms = getMilestoneForDate(y, m, 11);
    if (ms && ms.isToday) {
      const targetMs = Date.UTC(y, m - 1, 11);
      const todayMs = Date.UTC(phNow.year, phNow.month - 1, phNow.day);
      return {
        ...ms,
        dateStr: `${y}-${String(m).padStart(2, '0')}-11`,
        daysUntil: Math.max(0, Math.round((targetMs - todayMs) / 86400000)),
      };
    }
  }
  return null;
}

function buildLocalFallbackTasks(dateStr) {
  const { dow } = getDateMeta(dateStr);
  return getFixedSchedulesForDay(dow).map((f) => ({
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
}

export default function PersonalSchedulerApp() {
  const phToday = useMemo(() => getPhNowParts(), []);
  const [selectedDate, setSelectedDate] = useState(phToday.dateStr);
  const [activeTab, setActiveTab] = useState('schedule'); // 'schedule' | 'history'
  const [tasks, setTasks] = useState(() => buildLocalFallbackTasks(phToday.dateStr));
  const [nextMilestone, setNextMilestone] = useState(() => computeLocalNextMilestone(phToday));
  const [dayMilestone, setDayMilestone] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [loadingDay, setLoadingDay] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [isLiveApi, setIsLiveApi] = useState(true);

  const [quickInput, setQuickInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [toast, setToast] = useState(null); // { type: 'ok' | 'err', text: string }

  // Inline edit state
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTime, setEditTime] = useState('');

  const showToast = useCallback((type, text) => {
    setToast({ type, text });
    window.clearTimeout(window.__psToastTimer);
    window.__psToastTimer = window.setTimeout(() => setToast(null), 3500);
  }, []);

  const fetchDay = useCallback(async (dateStr) => {
    setLoadingDay(true);
    try {
      const res = await fetch(`/api/google-calendar?date=${encodeURIComponent(dateStr)}`);
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        throw new Error('offline');
      }
      const data = await res.json();
      setTasks(Array.isArray(data.tasks) ? data.tasks : []);
      if (data.nextMilestone) setNextMilestone(data.nextMilestone);
      setDayMilestone(data.milestone || null);
      setIsLiveApi(Boolean(data.configured));
    } catch (_) {
      setTasks(buildLocalFallbackTasks(dateStr));
      const { year, month, day } = getDateMeta(dateStr);
      setDayMilestone(getMilestoneForDate(year, month, day));
      setIsLiveApi(false);
    } finally {
      setLoadingDay(false);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/google-calendar?view=history&days=7');
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) return;
      const data = await res.json();
      if (data.configured) setHistoryData(data);
    } catch (_) {
      // ignore offline
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchDay(selectedDate);
  }, [selectedDate, fetchDay]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);
  const selectedMeta = useMemo(() => getDateMeta(selectedDate), [selectedDate]);
  const doneCount = useMemo(() => tasks.filter((t) => t.isDone).length, [tasks]);

  async function handleQuickAdd(e) {
    e.preventDefault();
    const trimmed = quickInput.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    try {
      const res = await fetch('/api/google-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_natural',
          text: trimmed,
          defaultDate: selectedDate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not add task');
      setQuickInput('');
      showToast('ok', `Added "${data.parsed?.title || trimmed}" to Calendar`);
      const targetDate = data.parsed?.dateStr || selectedDate;
      if (targetDate !== selectedDate) {
        setSelectedDate(targetDate);
      } else {
        fetchDay(selectedDate);
      }
      fetchHistory();
    } catch (err) {
      showToast('err', err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleDone(task) {
    if (task.isDone) return;
    // Optimistic UI update
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, isDone: true } : t)));
    try {
      const res = await fetch('/api/google-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'mark_done',
          dateStr: selectedDate,
          refKey: task.refKey,
          status: 'done',
        }),
      });
      if (!res.ok) throw new Error('Could not mark done');
      showToast('ok', `Completed "${task.title}"`);
      fetchHistory();
    } catch (err) {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, isDone: false } : t)));
      showToast('err', err.message);
    }
  }

  async function handleDelete(task) {
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    try {
      const res = await fetch('/api/google-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_task',
          dateStr: selectedDate,
          refKey: task.refKey,
        }),
      });
      if (!res.ok) throw new Error('Could not delete task');
      showToast('ok', `Deleted "${task.title}"`);
      fetchHistory();
    } catch (err) {
      fetchDay(selectedDate);
      showToast('err', err.message);
    }
  }

  function startEditing(task) {
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditTime(task.startTime || '');
  }

  async function saveEdit(task) {
    const newTitle = editTitle.trim();
    if (!newTitle) return;
    setEditingId(null);
    try {
      const res = await fetch('/api/google-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_task',
          dateStr: selectedDate,
          query: task.title,
          newTitle: newTitle !== task.title ? newTitle : null,
          newStartTime: editTime && editTime !== task.startTime ? editTime : null,
        }),
      });
      if (!res.ok) throw new Error('Could not update task');
      showToast('ok', `Updated "${newTitle}"`);
      fetchDay(selectedDate);
      fetchHistory();
    } catch (err) {
      showToast('err', err.message);
    }
  }

  async function handleSyncFixed() {
    setBusyAction('sync');
    try {
      const res = await fetch('/api/google-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_fixed' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');
      showToast('ok', `Synced · ${data.created?.length || 0} new, ${data.skipped?.length || 0} up to date`);
      fetchDay(selectedDate);
      fetchHistory();
    } catch (err) {
      showToast('err', err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleTestTelegram() {
    setBusyAction('telegram');
    try {
      const res = await fetch('/api/telegram-remind?mode=test');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Telegram ping failed');
      showToast('ok', 'Sent test reminder to Telegram');
    } catch (err) {
      showToast('err', err.message);
    } finally {
      setBusyAction('');
    }
  }

  return (
    <div
      className="min-h-screen bg-[#0C0F14] text-[#F3F6FA] antialiased selection:bg-blue-500/30"
      style={{ fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}
    >
      {/* Top Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border border-[#2A3446] bg-[#161C28] px-4 py-3 text-sm font-medium text-[#F3F6FA] shadow-2xl">
          {toast.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      <div className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        {/* Header */}
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-sm text-[#8B97AB]">
              <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              <span>{isLiveApi ? 'Synced with Google Calendar & Telegram' : 'Local preview mode'}</span>
              <span className="text-[#4B5668]">/</span>
              <span>PH Time</span>
            </div>
            <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              {selectedMeta.readable}
            </h1>
            <p className="mt-1 text-sm text-[#8B97AB] tabular-nums">
              {tasks.length === 0
                ? 'Clear schedule for this day'
                : `${doneCount} of ${tasks.length} completed`}
              {nextMilestone && (
                <>
                  <span className="mx-2 text-[#3A4559]">·</span>
                  <span className="text-rose-300">
                    {nextMilestone.daysUntil === 0
                      ? `Happy ${nextMilestone.label}!`
                      : `${nextMilestone.daysUntil} days until ${nextMilestone.label}`}
                  </span>
                </>
              )}
            </p>
          </div>

          {/* Segmented View Switcher */}
          <div className="flex items-center gap-1 rounded-xl border border-[#222A38] bg-[#141923] p-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setActiveTab('schedule')}
              className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === 'schedule'
                  ? 'bg-[#222C3E] text-white shadow-sm'
                  : 'text-[#8B97AB] hover:text-white'
              }`}
            >
              <CalendarIcon className="h-4 w-4" />
              <span>Schedule</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('history');
                fetchHistory();
              }}
              className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === 'history'
                  ? 'bg-[#222C3E] text-white shadow-sm'
                  : 'text-[#8B97AB] hover:text-white'
              }`}
            >
              <History className="h-4 w-4" />
              <span>7-Day History</span>
            </button>
          </div>
        </header>

        {/* Week Strip */}
        {activeTab === 'schedule' && (
          <section className="mt-6 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDate(d, -7))}
              aria-label="Previous week"
              className="flex h-11 w-9 shrink-0 items-center justify-center rounded-xl border border-[#222A38] bg-[#141923] text-[#8B97AB] transition hover:border-[#344056] hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <div className="grid flex-1 grid-cols-7 gap-1.5 sm:gap-2">
              {weekDates.map((dStr) => {
                const meta = getDateMeta(dStr);
                const isSelected = dStr === selectedDate;
                const isToday = dStr === phToday.dateStr;
                const isEleventh = meta.day === 11;
                return (
                  <button
                    key={dStr}
                    type="button"
                    onClick={() => setSelectedDate(dStr)}
                    className={`relative flex flex-col items-center justify-center rounded-xl border py-2.5 transition tabular-nums ${
                      isSelected
                        ? 'border-blue-500 bg-blue-600 text-white shadow-lg shadow-blue-950/50'
                        : isToday
                          ? 'border-blue-500/40 bg-[#172033] text-white hover:border-blue-500/70'
                          : 'border-[#222A38] bg-[#141923] text-[#9BA7BA] hover:border-[#334056] hover:text-white'
                    }`}
                  >
                    <span className={`text-xs ${isSelected ? 'text-blue-100' : 'text-[#6E7B91]'}`}>
                      {meta.shortDay}
                    </span>
                    <span className="mt-0.5 text-base font-semibold">{meta.day}</span>
                    {isEleventh && (
                      <span
                        className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                          isSelected ? 'bg-white' : 'bg-rose-400'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDate(d, 7))}
              aria-label="Next week"
              className="flex h-11 w-9 shrink-0 items-center justify-center rounded-xl border border-[#222A38] bg-[#141923] text-[#8B97AB] transition hover:border-[#344056] hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            {selectedDate !== phToday.dateStr && (
              <button
                type="button"
                onClick={() => setSelectedDate(phToday.dateStr)}
                className="hidden rounded-xl border border-[#222A38] bg-[#141923] px-3.5 py-2.5 text-xs font-semibold text-blue-400 transition hover:border-blue-500/50 hover:text-blue-300 sm:block"
              >
                Today
              </button>
            )}
          </section>
        )}

        {/* Milestone Banner on the 9th, 10th, 11th, or Anniversary week */}
        {activeTab === 'schedule' && dayMilestone && (
          <div className="mt-5 flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3.5 text-sm text-rose-100">
            <Heart className="h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <span className="font-semibold">
                {dayMilestone.isToday
                  ? `Happy ${dayMilestone.label}!`
                  : dayMilestone.daysBefore === 1
                    ? `Tomorrow is your ${dayMilestone.label}`
                    : `${dayMilestone.daysBefore} days until your ${dayMilestone.label}`}
              </span>
              <span className="ml-2 text-rose-200/75">
                {dayMilestone.isToday
                  ? 'Celebration day'
                  : 'Telegram advance reminder active at 9:00 AM PH'}
              </span>
            </div>
          </div>
        )}

        {/* Main Content Grid */}
        {activeTab === 'schedule' ? (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: Quick Add + Timeline */}
            <div className="space-y-4 lg:col-span-8">
              {/* Natural Quick Add */}
              <form
                onSubmit={handleQuickAdd}
                className="flex items-center gap-2 rounded-2xl border border-[#222A38] bg-[#141923] p-2 transition focus-within:border-blue-500/70"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1D2535] text-blue-400">
                  <Plus className="h-4 w-4" />
                </div>
                <input
                  type="text"
                  value={quickInput}
                  onChange={(e) => setQuickInput(e.target.value)}
                  placeholder='Add task — e.g. "5pm clean motor", "sa Friday 7pm dinner", "every 15th rent"'
                  className="w-full bg-transparent text-sm text-white placeholder-[#5E6B80] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!quickInput.trim() || submitting}
                  className="shrink-0 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {submitting ? 'Adding…' : 'Add'}
                </button>
              </form>

              {/* Task List */}
              <div className="overflow-hidden rounded-2xl border border-[#222A38] bg-[#141923]">
                {loadingDay ? (
                  <div className="space-y-3 p-5">
                    {[1, 2, 3].map((n) => (
                      <div key={n} className="h-14 animate-pulse rounded-xl bg-[#1B2230]" />
                    ))}
                  </div>
                ) : tasks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                    <Clock className="h-8 w-8 text-[#424E63]" />
                    <p className="mt-3 text-base font-medium text-white">No tasks scheduled</p>
                    <p className="mt-1 text-sm text-[#8B97AB]">
                      Type a task above or message your Telegram bot to schedule something for{' '}
                      {selectedMeta.shortMonth} {selectedMeta.day}.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-[#1E2534]">
                    {tasks.map((task) => {
                      const isEditing = editingId === task.id;
                      return (
                        <li
                          key={task.id}
                          className={`group flex items-center gap-3.5 px-4 py-3.5 transition sm:px-5 ${
                            task.isDone ? 'bg-[#11161F]/70' : 'hover:bg-[#19202E]'
                          }`}
                        >
                          {/* 1-Click Check Circle */}
                          <button
                            type="button"
                            onClick={() => handleToggleDone(task)}
                            disabled={task.isDone}
                            aria-label={`Mark ${task.title} done`}
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition ${
                              task.isDone
                                ? 'border-emerald-500 bg-emerald-500 text-[#0C0F14]'
                                : 'border-[#3A465C] text-transparent hover:border-blue-400 hover:bg-blue-500/10'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5 stroke-[3]" />
                          </button>

                          {/* Time Rail */}
                          <div className="w-20 shrink-0 tabular-nums">
                            <span
                              className={`text-xs font-semibold ${
                                task.isDone ? 'text-[#546075]' : 'text-blue-400'
                              }`}
                            >
                              {task.timeLabel}
                            </span>
                          </div>

                          {/* Title or Inline Editor */}
                          {isEditing ? (
                            <div className="flex flex-1 flex-wrap items-center gap-2">
                              <input
                                type="time"
                                value={editTime}
                                onChange={(e) => setEditTime(e.target.value)}
                                className="rounded-lg border border-[#2F3B52] bg-[#0C0F14] px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                              />
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && saveEdit(task)}
                                autoFocus
                                className="min-w-[160px] flex-1 rounded-lg border border-[#2F3B52] bg-[#0C0F14] px-2.5 py-1.5 text-sm text-white focus:border-blue-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => saveEdit(task)}
                                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded-lg p-1.5 text-[#8B97AB] hover:bg-[#232C3F] hover:text-white"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`truncate text-sm font-medium sm:text-[15px] ${
                                    task.isDone ? 'text-[#5E6B80] line-through' : 'text-[#F3F6FA]'
                                  }`}
                                >
                                  {task.title}
                                </p>
                              </div>

                              {/* Hover / Touch Actions */}
                              <div className="flex shrink-0 items-center gap-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
                                {!task.isDone && (
                                  <button
                                    type="button"
                                    onClick={() => startEditing(task)}
                                    aria-label="Edit task"
                                    className="rounded-lg p-1.5 text-[#7A879C] transition hover:bg-[#242E42] hover:text-white"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDelete(task)}
                                  aria-label="Delete task"
                                  className="rounded-lg p-1.5 text-[#7A879C] transition hover:bg-rose-500/15 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            {/* Right Rail: Milestone, 7-Day Consistency, Quick Sync */}
            <aside className="space-y-4 lg:col-span-4">
              {/* Next Milestone Card */}
              {nextMilestone && (
                <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#8B97AB]">Next milestone</span>
                    <Heart className="h-4 w-4 text-rose-400" />
                  </div>
                  <p className="mt-2 text-lg font-bold text-white">{nextMilestone.label}</p>
                  <p className="mt-0.5 text-sm text-[#8B97AB] tabular-nums">
                    {nextMilestone.dateStr} ·{' '}
                    <span className="font-semibold text-rose-300">
                      {nextMilestone.daysUntil === 0 ? 'Today!' : `in ${nextMilestone.daysUntil} days`}
                    </span>
                  </p>
                  <p className="mt-3 rounded-xl bg-[#1A2130] px-3 py-2 text-xs text-[#9AA7BC]">
                    {nextMilestone.type === 'anniversary'
                      ? 'Everyday Telegram reminders whole week before (Nov 4–10 · 9:00 AM).'
                      : 'Everyday Telegram reminders 2 days before (9th & 10th · 9:00 AM).'}
                  </p>
                </div>
              )}

              {/* 7-Day Consistency Card */}
              {historyData?.summary && (
                <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#8B97AB]">7-day consistency</span>
                    <span className="text-sm font-bold text-white tabular-nums">
                      {historyData.summary.pct}%
                    </span>
                  </div>
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#1E2636]">
                    <div
                      className="h-full rounded-full bg-blue-500 transition-all duration-500"
                      style={{ width: `${historyData.summary.pct}%` }}
                    />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-[#1A2130] p-3">
                      <div className="flex items-center gap-1.5 text-xs text-[#8B97AB]">
                        <Dumbbell className="h-3.5 w-3.5 text-blue-400" />
                        <span>Gym</span>
                      </div>
                      <p className="mt-1 text-base font-bold text-white tabular-nums">
                        {historyData.summary.gymDone}/{historyData.summary.gymTotal}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#1A2130] p-3">
                      <div className="flex items-center gap-1.5 text-xs text-[#8B97AB]">
                        <Pill className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Supplements</span>
                      </div>
                      <p className="mt-1 text-base font-bold text-white tabular-nums">
                        {historyData.summary.suppDone}/{historyData.summary.suppTotal}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Sync & Telegram Controls */}
              <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-5">
                <span className="text-xs font-medium text-[#8B97AB]">Cloud controls</span>
                <div className="mt-3 space-y-2">
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleSyncFixed}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#2A3448] bg-[#1A2232] px-3.5 py-2.5 text-sm font-medium text-white transition hover:border-blue-500/50 hover:bg-[#202A3D] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-4 w-4 text-blue-400 ${busyAction === 'sync' ? 'animate-spin' : ''}`} />
                    <span>Sync routine to Calendar</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleTestTelegram}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#2A3448] bg-[#1A2232] px-3.5 py-2.5 text-sm font-medium text-white transition hover:border-sky-500/50 hover:bg-[#202A3D] disabled:opacity-50"
                  >
                    <Send className="h-4 w-4 text-sky-400" />
                    <span>Send test Telegram ping</span>
                  </button>
                </div>
              </div>
            </aside>
          </div>
        ) : (
          /* 7-Day History Tab */
          <section className="mt-6 space-y-4">
            {loadingHistory ? (
              <div className="space-y-3 rounded-2xl border border-[#222A38] bg-[#141923] p-5">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-16 animate-pulse rounded-xl bg-[#1B2230]" />
                ))}
              </div>
            ) : !historyData?.days?.length ? (
              <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-10 text-center text-sm text-[#8B97AB]">
                No history records found yet.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-4">
                    <span className="text-xs text-[#8B97AB]">Completion</span>
                    <p className="mt-1 text-2xl font-bold text-white tabular-nums">
                      {historyData.summary.pct}%
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-4">
                    <span className="text-xs text-[#8B97AB]">Completed</span>
                    <p className="mt-1 text-2xl font-bold text-emerald-400 tabular-nums">
                      {historyData.summary.done}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-4">
                    <span className="text-xs text-[#8B97AB]">Missed</span>
                    <p className="mt-1 text-2xl font-bold text-rose-400 tabular-nums">
                      {historyData.summary.missed}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#222A38] bg-[#141923] p-4">
                    <span className="text-xs text-[#8B97AB]">Gym sessions</span>
                    <p className="mt-1 text-2xl font-bold text-blue-400 tabular-nums">
                      {historyData.summary.gymDone}/{historyData.summary.gymTotal}
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {historyData.days.map((day) => {
                    const meta = getDateMeta(day.dateStr);
                    return (
                      <div
                        key={day.dateStr}
                        className="overflow-hidden rounded-2xl border border-[#222A38] bg-[#141923]"
                      >
                        <div className="flex items-center justify-between border-b border-[#1E2534] px-5 py-3">
                          <span className="text-sm font-semibold text-white">
                            {meta.readable}{' '}
                            <span className="ml-1.5 font-normal text-[#6E7B91] tabular-nums">
                              {day.dateStr}
                            </span>
                          </span>
                          <span className="text-xs font-medium text-[#8B97AB] tabular-nums">
                            {day.done}/{day.total} done
                          </span>
                        </div>
                        <ul className="divide-y divide-[#1A2130]">
                          {day.items.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center gap-3 px-5 py-2.5 text-sm"
                            >
                              <span
                                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                                  item.state === 'done'
                                    ? 'bg-emerald-500/20 text-emerald-400'
                                    : item.state === 'missed'
                                      ? 'bg-rose-500/20 text-rose-400'
                                      : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {item.state === 'done' ? '✓' : item.state === 'missed' ? '×' : '·'}
                              </span>
                              <span className="w-20 shrink-0 text-xs text-[#7D8AA0] tabular-nums">
                                {item.timeLabel}
                              </span>
                              <span
                                className={`flex-1 truncate ${
                                  item.state === 'done'
                                    ? 'text-[#9AA6BA]'
                                    : item.state === 'missed'
                                      ? 'text-rose-200/80'
                                      : 'text-white'
                                }`}
                              >
                                {item.title}
                              </span>
                              {item.state === 'missed' && (
                                <span className="rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                                  Missed
                                </span>
                              )}
                              {item.state === 'upcoming' && (
                                <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300">
                                  Upcoming
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
