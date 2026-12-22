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
  Coffee,
  Sparkles,
  Church,
  Calendar as CalendarIcon,
  History,
  X,
  CheckCircle2,
  AlertCircle,
  Flame,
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

/**
 * Pick a rich category theme & icon for each task node on the Structured vertical spine.
 */
function getTaskVisuals(task) {
  const text = `${task.personalSchedulerId || ''} ${task.title || ''}`.toLowerCase();
  if (text.includes('wakeup') || text.includes('coffee') || text.includes('toothbrush')) {
    return {
      Icon: Coffee,
      nodeBg: 'from-amber-400 to-orange-500',
      nodeGlow: 'shadow-amber-500/35',
      pillBg: 'bg-amber-500/12 text-amber-300 border-amber-400/25',
      cardAccent: 'hover:border-amber-400/35',
    };
  }
  if (text.includes('supplement') || text.includes('creatine') || text.includes('fish oil')) {
    return {
      Icon: Pill,
      nodeBg: 'from-emerald-400 to-teal-500',
      nodeGlow: 'shadow-emerald-500/35',
      pillBg: 'bg-emerald-500/12 text-emerald-300 border-emerald-400/25',
      cardAccent: 'hover:border-emerald-400/35',
    };
  }
  if (text.includes('gym') || text.includes('workout')) {
    return {
      Icon: Dumbbell,
      nodeBg: 'from-blue-400 to-indigo-500',
      nodeGlow: 'shadow-blue-500/40',
      pillBg: 'bg-blue-500/15 text-blue-300 border-blue-400/25',
      cardAccent: 'hover:border-blue-400/40',
    };
  }
  if (text.includes('mass') || text.includes('church')) {
    return {
      Icon: Church,
      nodeBg: 'from-purple-400 to-fuchsia-500',
      nodeGlow: 'shadow-purple-500/35',
      pillBg: 'bg-purple-500/15 text-purple-300 border-purple-400/25',
      cardAccent: 'hover:border-purple-400/40',
    };
  }
  return {
    Icon: Sparkles,
    nodeBg: 'from-sky-400 to-cyan-500',
    nodeGlow: 'shadow-sky-500/35',
    pillBg: 'bg-sky-500/12 text-sky-300 border-sky-400/25',
    cardAccent: 'hover:border-sky-400/35',
  };
}

function CircularProgressRing({ percentage = 0, size = 84, strokeWidth = 7 }) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percentage));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90 drop-shadow-[0_0_12px_rgba(59,130,246,0.35)]">
        <defs>
          <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="100%" stopColor="#34D399" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="url(#ringGrad)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
        <span className="text-xl font-bold text-white">{clamped}%</span>
      </div>
    </div>
  );
}

export default function PersonalSchedulerApp() {
  const [phNow, setPhNow] = useState(() => getPhNowParts());
  const [selectedDate, setSelectedDate] = useState(() => getPhNowParts().dateStr);
  const [activeTab, setActiveTab] = useState('schedule'); // 'schedule' | 'history'
  const [tasks, setTasks] = useState(() => buildLocalFallbackTasks(getPhNowParts().dateStr));
  const [nextMilestone, setNextMilestone] = useState(() => computeLocalNextMilestone(getPhNowParts()));
  const [dayMilestone, setDayMilestone] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [loadingDay, setLoadingDay] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [isLiveApi, setIsLiveApi] = useState(true);

  const [quickInput, setQuickInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [toast, setToast] = useState(null);

  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTime, setEditTime] = useState('');

  // Live PH clock tick every 15s
  useEffect(() => {
    const id = window.setInterval(() => setPhNow(getPhNowParts()), 15000);
    return () => window.clearInterval(id);
  }, []);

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
      if (!res.ok || !contentType.includes('application/json')) throw new Error('offline');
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
  const dayPct = useMemo(
    () => (tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0),
    [doneCount, tasks.length]
  );

  // Next upcoming task for the Bento Hero spotlight
  const upNextTask = useMemo(() => {
    const remaining = tasks.filter((t) => !t.isDone);
    if (remaining.length === 0) return null;
    if (selectedDate !== phNow.dateStr) return remaining[0];
    return remaining.find((t) => t.sortMin >= phNow.minutesSinceMidnight) || remaining[0];
  }, [tasks, selectedDate, phNow]);

  const upNextCountdown = useMemo(() => {
    if (!upNextTask || selectedDate !== phNow.dateStr || upNextTask.sortMin < 0) return null;
    const diff = upNextTask.sortMin - phNow.minutesSinceMidnight;
    if (diff <= 0) return 'Due now';
    const hrs = Math.floor(diff / 60);
    const mins = diff % 60;
    if (hrs > 0 && mins > 0) return `in ${hrs}h ${mins}m`;
    if (hrs > 0) return `in ${hrs}h`;
    return `in ${mins}m`;
  }, [upNextTask, selectedDate, phNow]);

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
      showToast('ok', `Added "${data.parsed?.title || trimmed}"`);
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

  // Shared glass-depth card class (top specular bevel + layered shadow)
  const bentoCard =
    'relative overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-b from-white/[0.06] to-white/[0.02] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.09)] backdrop-blur-xl';

  return (
    <div
      className="relative min-h-screen overflow-x-hidden bg-[#070A10] text-[#F3F6FA] antialiased selection:bg-blue-500/30"
      style={{ fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}
    >
      {/* Ambient Background Depth Lighting */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-28 -top-28 h-[420px] w-[420px] rounded-full bg-blue-600/20 blur-[120px]" />
        <div className="absolute -right-24 top-10 h-[360px] w-[360px] rounded-full bg-rose-500/15 blur-[120px]" />
        <div className="absolute bottom-0 left-1/3 h-[320px] w-[420px] rounded-full bg-indigo-600/10 blur-[130px]" />
      </div>

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-2xl border border-white/15 bg-[#121826]/95 px-4 py-3 text-sm font-medium text-white shadow-[0_16px_40px_rgba(0,0,0,0.75)] backdrop-blur-xl">
          {toast.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      <div className="relative mx-auto max-w-5xl px-4 pb-20 pt-6 sm:px-6 sm:pt-9">
        {/* Top Bar: Status + View Switcher + Quick Cloud Buttons */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <span>{isLiveApi ? 'Live · Google Calendar & Telegram' : 'Local preview'}</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
              <button
                type="button"
                onClick={() => setActiveTab('schedule')}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'schedule'
                    ? 'bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-[0_4px_14px_rgba(37,99,235,0.45)]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                <span>Timeline</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('history');
                  fetchHistory();
                }}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'history'
                    ? 'bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-[0_4px_14px_rgba(37,99,235,0.45)]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>7-Day History</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleSyncFixed}
              disabled={Boolean(busyAction)}
              title="Sync fixed routine to Google Calendar"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-slate-300 transition hover:border-blue-400/40 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
            >
              <RefreshCw className={`h-4 w-4 ${busyAction === 'sync' ? 'animate-spin text-blue-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleTestTelegram}
              disabled={Boolean(busyAction)}
              title="Send test ping to Telegram"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-slate-300 transition hover:border-sky-400/40 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* BENTO HERO ROW (3 Dimensional Widgets) */}
        <section className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* Hero Widget 1: Live PH Clock + Up Next Spotlight */}
          <div className={`${bentoCard} p-5 sm:p-6 md:col-span-6`}>
            <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-blue-500/20 blur-3xl" />
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-blue-300/90">
                  {selectedMeta.readable} · PH Time
                </p>
                <h1 className="mt-1 text-3xl font-bold tracking-tight text-white tabular-nums sm:text-4xl">
                  {formatTime12h(phNow.timeStr)}
                </h1>
              </div>
              {selectedDate !== phNow.dateStr && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(phNow.dateStr)}
                  className="rounded-xl border border-blue-400/30 bg-blue-500/15 px-3 py-1.5 text-xs font-semibold text-blue-300 transition hover:bg-blue-500/25"
                >
                  Jump to Today
                </button>
              )}
            </div>

            <div className="mt-5 rounded-2xl border border-white/[0.07] bg-black/25 p-3.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.35)]">
              {upNextTask ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="font-semibold text-blue-400">Up next</span>
                      <span>·</span>
                      <span className="tabular-nums">{upNextTask.timeLabel}</span>
                      {upNextCountdown && (
                        <span className="rounded-full bg-blue-500/20 px-2 py-0.5 text-[11px] font-semibold text-blue-300">
                          {upNextCountdown}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-white">
                      {upNextTask.title}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleDone(upNextTask)}
                    className="shrink-0 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-600 px-3 py-2 text-xs font-bold text-[#05120B] shadow-[0_6px_18px_rgba(16,185,129,0.35)] transition hover:brightness-110 active:scale-95"
                  >
                    Mark done
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                    <Check className="h-5 w-5 stroke-[2.5]" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-emerald-300">All caught up for {selectedMeta.shortDay}</p>
                    <p className="text-xs text-slate-400">
                      {doneCount} of {tasks.length} tasks completed today.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Hero Widget 2: Circular Progress Ring + Habit Streaks */}
          <div className={`${bentoCard} flex flex-col justify-between p-5 md:col-span-3`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">Daily progress</span>
              <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] font-semibold text-slate-300 tabular-nums">
                {doneCount}/{tasks.length}
              </span>
            </div>

            <div className="my-2 flex items-center justify-center">
              <CircularProgressRing percentage={dayPct} size={88} strokeWidth={8} />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.03] py-1.5 text-xs">
                <Dumbbell className="h-3.5 w-3.5 text-blue-400" />
                <span className="font-semibold text-white tabular-nums">
                  {historyData?.summary ? `${historyData.summary.gymDone}/${historyData.summary.gymTotal}` : '–'}
                </span>
              </div>
              <div className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.03] py-1.5 text-xs">
                <Pill className="h-3.5 w-3.5 text-emerald-400" />
                <span className="font-semibold text-white tabular-nums">
                  {historyData?.summary ? `${historyData.summary.suppDone}/${historyData.summary.suppTotal}` : '–'}
                </span>
              </div>
            </div>
          </div>

          {/* Hero Widget 3: Monthsary / Anniversary Countdown Tile */}
          <div className="relative overflow-hidden rounded-3xl border border-rose-400/20 bg-gradient-to-br from-rose-500/20 via-[#191220] to-[#0E121D] p-5 shadow-[0_20px_50px_-20px_rgba(244,63,94,0.28),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-xl md:col-span-3">
            <div className="pointer-events-none absolute -bottom-10 -right-10 h-32 w-32 rounded-full bg-rose-500/25 blur-2xl" />
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-rose-200/80">Next milestone</span>
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/20 text-rose-300">
                <Heart className="h-3.5 w-3.5 fill-rose-400/40" />
              </div>
            </div>

            {nextMilestone ? (
              <div className="mt-3">
                <div className="flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-4xl font-extrabold tracking-tight text-white">
                    {nextMilestone.daysUntil}
                  </span>
                  <span className="text-sm font-medium text-rose-200/80">
                    {nextMilestone.daysUntil === 1 ? 'day left' : 'days left'}
                  </span>
                </div>
                <p className="mt-1 text-sm font-bold text-rose-100">{nextMilestone.label}</p>
                <p className="mt-0.5 text-xs text-rose-200/65 tabular-nums">{nextMilestone.dateStr}</p>
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-black/25 px-2.5 py-1 text-[11px] text-rose-200/85">
                  <Flame className="h-3 w-3 text-rose-400" />
                  <span>
                    {nextMilestone.type === 'anniversary' ? '7-day daily alerts' : '2-day daily alerts'}
                  </span>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-sm text-rose-200/70">No upcoming milestone</p>
            )}
          </div>
        </section>

        {/* SCHEDULE TAB: Week Strip + Quick Add + Structured Vertical Timeline Spine */}
        {activeTab === 'schedule' ? (
          <div className="mt-6 space-y-5">
            {/* Week Strip */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate((d) => shiftDate(d, -7))}
                aria-label="Previous week"
                className="flex h-12 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.04] text-slate-400 transition hover:border-white/20 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="grid flex-1 grid-cols-7 gap-1.5 sm:gap-2.5">
                {weekDates.map((dStr) => {
                  const meta = getDateMeta(dStr);
                  const isSelected = dStr === selectedDate;
                  const isToday = dStr === phNow.dateStr;
                  const isEleventh = meta.day === 11;
                  return (
                    <button
                      key={dStr}
                      type="button"
                      onClick={() => setSelectedDate(dStr)}
                      className={`relative flex flex-col items-center justify-center rounded-2xl border py-2.5 transition duration-200 tabular-nums ${
                        isSelected
                          ? 'border-blue-400/60 bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-[0_10px_24px_-6px_rgba(37,99,235,0.65),inset_0_1px_0_rgba(255,255,255,0.3)] -translate-y-0.5'
                          : isToday
                            ? 'border-blue-400/35 bg-blue-500/10 text-white hover:bg-blue-500/20'
                            : 'border-white/[0.06] bg-white/[0.03] text-slate-400 hover:border-white/15 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <span className={`text-[11px] font-medium ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                        {meta.shortDay}
                      </span>
                      <span className="mt-0.5 text-base font-bold">{meta.day}</span>
                      {isEleventh && (
                        <span
                          className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                            isSelected ? 'bg-white' : 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]'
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
                className="flex h-12 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.04] text-slate-400 transition hover:border-white/20 hover:text-white"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {/* Day Milestone Callout */}
            {dayMilestone && (
              <div className="flex items-center gap-3 rounded-2xl border border-rose-400/30 bg-gradient-to-r from-rose-500/15 to-transparent px-4 py-3 text-sm text-rose-100">
                <Heart className="h-4 w-4 shrink-0 fill-rose-400 text-rose-400" />
                <span className="font-semibold">
                  {dayMilestone.isToday
                    ? `Happy ${dayMilestone.label}!`
                    : dayMilestone.daysBefore === 1
                      ? `Tomorrow is your ${dayMilestone.label}`
                      : `${dayMilestone.daysBefore} days until ${dayMilestone.label}`}
                </span>
              </div>
            )}

            {/* Tactile Quick Add Command Bar */}
            <form
              onSubmit={handleQuickAdd}
              className="flex items-center gap-2.5 rounded-2xl border border-white/[0.09] bg-white/[0.04] p-2 shadow-[0_14px_34px_-16px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl transition focus-within:border-blue-400/60 focus-within:shadow-[0_0_0_3px_rgba(59,130,246,0.18)]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-blue-500/25 to-blue-600/10 text-blue-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
                <Plus className="h-4 w-4" />
              </div>
              <input
                type="text"
                value={quickInput}
                onChange={(e) => setQuickInput(e.target.value)}
                placeholder='Type naturally — "5pm clean motor", "sa Friday 7pm dinner", "every 15th rent"'
                className="w-full bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!quickInput.trim() || submitting}
                className="shrink-0 rounded-xl bg-gradient-to-b from-blue-500 to-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-[0_6px_18px_rgba(37,99,235,0.45),inset_0_1px_0_rgba(255,255,255,0.25)] transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting ? 'Adding…' : 'Schedule'}
              </button>
            </form>

            {/* STRUCTURED VERTICAL TIMELINE SPINE */}
            <div className={`${bentoCard} p-5 sm:p-7`}>
              {loadingDay ? (
                <div className="space-y-4">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-20 animate-pulse rounded-2xl bg-white/[0.04]" />
                  ))}
                </div>
              ) : tasks.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-slate-400">
                    <Clock className="h-6 w-6" />
                  </div>
                  <p className="mt-4 text-base font-semibold text-white">Open day ahead</p>
                  <p className="mt-1 max-w-xs text-sm text-slate-400">
                    Schedule something above or send a quick message to your Telegram bot.
                  </p>
                </div>
              ) : (
                <div className="relative pl-12 sm:pl-14">
                  {/* Continuous Glowing Vertical Spine */}
                  <div className="pointer-events-none absolute bottom-5 left-[21px] top-5 w-[2px] rounded-full bg-gradient-to-b from-amber-400/50 via-blue-500/50 to-indigo-500/20 sm:left-[23px]" />

                  <ul className="space-y-4">
                    {tasks.map((task) => {
                      const { Icon, nodeBg, nodeGlow, pillBg, cardAccent } = getTaskVisuals(task);
                      const isEditing = editingId === task.id;

                      return (
                        <li key={task.id} className="relative">
                          {/* Color-Coded Icon Bubble on the Spine */}
                          <button
                            type="button"
                            onClick={() => handleToggleDone(task)}
                            disabled={task.isDone}
                            title={task.isDone ? 'Completed' : 'Tap to mark Done'}
                            className={`absolute -left-12 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-2xl border transition duration-200 sm:-left-14 sm:h-12 sm:w-12 ${
                              task.isDone
                                ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.25)]'
                                : `border-white/25 bg-gradient-to-br ${nodeBg} text-white shadow-lg ${nodeGlow} hover:scale-105 active:scale-95`
                            }`}
                          >
                            {task.isDone ? (
                              <Check className="h-5 w-5 stroke-[3]" />
                            ) : (
                              <Icon className="h-5 w-5" />
                            )}
                          </button>

                          {/* Tactile Task Card */}
                          <div
                            className={`group rounded-2xl border p-4 transition duration-200 ${
                              task.isDone
                                ? 'border-white/[0.05] bg-white/[0.02] opacity-75'
                                : `border-white/[0.09] bg-gradient-to-r from-white/[0.055] to-white/[0.025] shadow-[0_12px_28px_-14px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.08)] hover:-translate-y-0.5 ${cardAccent}`
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="time"
                                  value={editTime}
                                  onChange={(e) => setEditTime(e.target.value)}
                                  className="rounded-xl border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white focus:border-blue-400 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  onKeyDown={(e) => e.key === 'Enter' && saveEdit(task)}
                                  autoFocus
                                  className="min-w-[160px] flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-1.5 text-sm text-white focus:border-blue-400 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => saveEdit(task)}
                                  className="rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  className="rounded-xl p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                        task.isDone
                                          ? 'border-white/10 bg-white/[0.04] text-slate-500'
                                          : pillBg
                                      }`}
                                    >
                                      {task.timeLabel}
                                    </span>
                                    {task.isDone && (
                                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                                        <Check className="h-3 w-3" /> Done
                                      </span>
                                    )}
                                  </div>
                                  <p
                                    className={`mt-1.5 text-sm font-semibold sm:text-[15px] ${
                                      task.isDone ? 'text-slate-500 line-through' : 'text-white'
                                    }`}
                                  >
                                    {task.title}
                                  </p>
                                </div>

                                {/* Actions */}
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {!task.isDone && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleDone(task)}
                                      className="hidden rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20 sm:inline-flex"
                                    >
                                      Done
                                    </button>
                                  )}
                                  {!task.isDone && (
                                    <button
                                      type="button"
                                      onClick={() => startEditing(task)}
                                      aria-label="Edit task"
                                      className="rounded-xl p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(task)}
                                    aria-label="Delete task"
                                    className="rounded-xl p-2 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* 7-DAY HISTORY VIEW */
          <section className="mt-6 space-y-4">
            {loadingHistory ? (
              <div className={`${bentoCard} space-y-3 p-6`}>
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-16 animate-pulse rounded-2xl bg-white/[0.04]" />
                ))}
              </div>
            ) : !historyData?.days?.length ? (
              <div className={`${bentoCard} p-12 text-center text-sm text-slate-400`}>
                No history records found yet.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className={`${bentoCard} p-4`}>
                    <span className="text-xs text-slate-400">7-day score</span>
                    <p className="mt-1 text-2xl font-bold text-white tabular-nums">
                      {historyData.summary.pct}%
                    </p>
                  </div>
                  <div className={`${bentoCard} p-4`}>
                    <span className="text-xs text-slate-400">Completed</span>
                    <p className="mt-1 text-2xl font-bold text-emerald-400 tabular-nums">
                      {historyData.summary.done}
                    </p>
                  </div>
                  <div className={`${bentoCard} p-4`}>
                    <span className="text-xs text-slate-400">Missed</span>
                    <p className="mt-1 text-2xl font-bold text-rose-400 tabular-nums">
                      {historyData.summary.missed}
                    </p>
                  </div>
                  <div className={`${bentoCard} p-4`}>
                    <span className="text-xs text-slate-400">Gym sessions</span>
                    <p className="mt-1 text-2xl font-bold text-blue-400 tabular-nums">
                      {historyData.summary.gymDone}/{historyData.summary.gymTotal}
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {historyData.days.map((day) => {
                    const meta = getDateMeta(day.dateStr);
                    return (
                      <div key={day.dateStr} className={bentoCard}>
                        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
                          <span className="text-sm font-bold text-white">
                            {meta.readable}
                            <span className="ml-2 text-xs font-normal text-slate-500 tabular-nums">
                              {day.dateStr}
                            </span>
                          </span>
                          <span className="rounded-full bg-white/[0.05] px-2.5 py-0.5 text-xs font-semibold text-slate-300 tabular-nums">
                            {day.done}/{day.total} done
                          </span>
                        </div>
                        <ul className="divide-y divide-white/[0.05]">
                          {day.items.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center gap-3 px-5 py-3 text-sm"
                            >
                              <span
                                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                                  item.state === 'done'
                                    ? 'bg-emerald-500/20 text-emerald-400'
                                    : item.state === 'missed'
                                      ? 'bg-rose-500/20 text-rose-400'
                                      : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {item.state === 'done' ? '✓' : item.state === 'missed' ? '×' : '·'}
                              </span>
                              <span className="w-20 shrink-0 text-xs text-slate-400 tabular-nums">
                                {item.timeLabel}
                              </span>
                              <span
                                className={`flex-1 truncate font-medium ${
                                  item.state === 'done'
                                    ? 'text-slate-300'
                                    : item.state === 'missed'
                                      ? 'text-rose-200/80'
                                      : 'text-white'
                                }`}
                              >
                                {item.title}
                              </span>
                              {item.state === 'missed' && (
                                <span className="rounded-lg bg-rose-500/15 px-2 py-0.5 text-xs font-semibold text-rose-300">
                                  Missed
                                </span>
                              )}
                              {item.state === 'upcoming' && (
                                <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">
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
