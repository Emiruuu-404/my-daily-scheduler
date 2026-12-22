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
  Church,
  Calendar as CalendarIcon,
  History,
  X,
  CheckCircle2,
  AlertCircle,
  Sun,
  Moon,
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

function getCategoryMeta(task) {
  const text = `${task.personalSchedulerId || ''} ${task.title || ''}`.toLowerCase();
  if (text.includes('wakeup') || text.includes('coffee') || text.includes('toothbrush')) {
    return { Icon: Coffee, label: 'Morning', tintLight: 'text-amber-700', tintDark: 'text-amber-400' };
  }
  if (text.includes('supplement') || text.includes('creatine') || text.includes('fish oil')) {
    return { Icon: Pill, label: 'Health', tintLight: 'text-emerald-700', tintDark: 'text-emerald-400' };
  }
  if (text.includes('gym') || text.includes('workout')) {
    return { Icon: Dumbbell, label: 'Training', tintLight: 'text-blue-700', tintDark: 'text-blue-400' };
  }
  if (text.includes('mass') || text.includes('church')) {
    return { Icon: Church, label: 'Church', tintLight: 'text-violet-700', tintDark: 'text-violet-400' };
  }
  return { Icon: Clock, label: 'Task', tintLight: 'text-stone-600', tintDark: 'text-zinc-400' };
}

export default function PersonalSchedulerApp() {
  const [dark, setDark] = useState(() => {
    try {
      return window.localStorage.getItem('ps-theme') === 'dark';
    } catch (_) {
      return false;
    }
  });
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

  useEffect(() => {
    const id = window.setInterval(() => setPhNow(getPhNowParts()), 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('ps-theme', dark ? 'dark' : 'light');
    } catch (_) {
      // ignore
    }
    document.body.style.backgroundColor = dark ? '#111214' : '#F7F6F2';
  }, [dark]);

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
  const remainingCount = tasks.length - doneCount;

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
      showToast('ok', `Synced · ${data.created?.length || 0} new, ${data.skipped?.length || 0} current`);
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

  // Solid, real-material palette tokens (zero gradients, zero glows, zero glassmorphism)
  const T = dark
    ? {
        canvas: 'bg-[#111214] text-[#F2F2F0]',
        rail: 'bg-[#17181B] border-[#26282D]',
        surface: 'bg-[#1A1C20] border-[#292B31] shadow-[0_1px_2px_rgba(0,0,0,0.4),0_8px_20px_-10px_rgba(0,0,0,0.6)]',
        subtleBg: 'bg-[#22242A]',
        border: 'border-[#26282D]',
        divider: 'divide-[#24262C]',
        textPrimary: 'text-[#F2F2F0]',
        textSecondary: 'text-[#9C9EA6]',
        textMuted: 'text-[#6E7078]',
        rowHover: 'hover:bg-[#202228]',
        inputBg: 'bg-[#141518] border-[#2C2E35] text-[#F2F2F0] placeholder-[#6A6C75]',
        tabActive: 'bg-[#F2F2F0] text-[#111214]',
        tabIdle: 'text-[#9C9EA6] hover:text-[#F2F2F0]',
        dayActive: 'bg-[#1D4ED8] border-[#1D4ED8] text-white',
        dayToday: 'bg-[#1E2433] border-[#3B5998] text-[#F2F2F0]',
        dayIdle: 'bg-[#1A1C20] border-[#26282D] text-[#A2A4AC] hover:border-[#3A3D47] hover:text-white',
      }
    : {
        canvas: 'bg-[#F7F6F2] text-[#161618]',
        rail: 'bg-[#EFECE6] border-[#E2DED6]',
        surface: 'bg-white border-[#E4E0D8] shadow-[0_1px_2px_rgba(22,22,24,0.04),0_8px_20px_-12px_rgba(22,22,24,0.08)]',
        subtleBg: 'bg-[#F2EFE9]',
        border: 'border-[#E4E0D8]',
        divider: 'divide-[#ECE8E0]',
        textPrimary: 'text-[#161618]',
        textSecondary: 'text-[#5A5852]',
        textMuted: 'text-[#8B877E]',
        rowHover: 'hover:bg-[#FAF9F6]',
        inputBg: 'bg-white border-[#D9D4CA] text-[#161618] placeholder-[#8E8A80]',
        tabActive: 'bg-[#161618] text-white',
        tabIdle: 'text-[#5A5852] hover:text-[#161618]',
        dayActive: 'bg-[#1D4ED8] border-[#1D4ED8] text-white shadow-[0_2px_8px_rgba(29,78,216,0.22)]',
        dayToday: 'bg-[#EEF2FF] border-[#93B4F5] text-[#161618]',
        dayIdle: 'bg-white border-[#E4E0D8] text-[#5A5852] hover:border-[#C9C3B8] hover:text-[#161618]',
      };

  return (
    <div
      className={`min-h-screen antialiased transition-colors duration-200 ${T.canvas}`}
      style={{ fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}
    >
      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium ${
            dark
              ? 'border-[#33363E] bg-[#1E2025] text-white shadow-[0_10px_28px_rgba(0,0,0,0.5)]'
              : 'border-[#D9D4CA] bg-[#161618] text-white shadow-[0_10px_28px_rgba(22,22,24,0.22)]'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Two-Column Operating Shell: Left Navigation Rail + Main Timetable Stage */}
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col lg:flex-row">
        {/* LEFT RAIL: Navigation, Live Clock, Milestone, Consistency, Controls */}
        <aside className={`w-full shrink-0 border-b px-5 py-6 lg:w-72 lg:border-b-0 lg:border-r lg:px-6 lg:py-8 ${T.rail}`}>
          <div className="flex items-center justify-between">
            <div>
              <span className="text-base font-bold tracking-tight">Daily Scheduler</span>
              <div className={`mt-0.5 flex items-center gap-1.5 text-xs ${T.textSecondary}`}>
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-600" />
                <span>{isLiveApi ? 'Calendar & Telegram' : 'Offline preview'}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDark((v) => !v)}
              aria-label="Toggle light or dark theme"
              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${T.border} ${
                dark ? 'bg-[#22242A] text-amber-300 hover:bg-[#2B2E36]' : 'bg-white text-[#5A5852] hover:text-[#161618]'
              }`}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>

          {/* Primary Navigation */}
          <nav className="mt-6 flex gap-1.5 lg:flex-col">
            <button
              type="button"
              onClick={() => setActiveTab('schedule')}
              className={`flex flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition lg:flex-none ${
                activeTab === 'schedule' ? T.tabActive : T.tabIdle
              }`}
            >
              <CalendarIcon className="h-4 w-4" />
              <span>Schedule</span>
              <span className="ml-auto text-xs opacity-70 tabular-nums">{remainingCount}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('history');
                fetchHistory();
              }}
              className={`flex flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition lg:flex-none ${
                activeTab === 'history' ? T.tabActive : T.tabIdle
              }`}
            >
              <History className="h-4 w-4" />
              <span>7-day history</span>
            </button>
          </nav>

          {/* Horizontal Rule */}
          <hr className={`my-6 hidden lg:block ${T.border}`} />

          {/* Secondary Info: Milestone + 7-Day Consistency (Flat editorial rows, zero nested cards) */}
          <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:mt-0 lg:grid-cols-1">
            {nextMilestone && (
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
                  <Heart className="h-3.5 w-3.5" />
                  <span>{nextMilestone.label}</span>
                </div>
                <p className="mt-1 text-sm font-semibold tabular-nums">
                  {nextMilestone.daysUntil === 0
                    ? 'Today'
                    : `${nextMilestone.daysUntil} days left`}
                  <span className={`ml-1.5 font-normal ${T.textSecondary}`}>
                    ({nextMilestone.dateStr})
                  </span>
                </p>
                <p className={`mt-1 text-xs leading-relaxed ${T.textSecondary}`}>
                  {nextMilestone.type === 'anniversary'
                    ? 'Daily Telegram reminders Nov 4–10 at 9:00 AM.'
                    : 'Daily Telegram reminders on the 9th & 10th at 9:00 AM.'}
                </p>
              </div>
            )}

            {historyData?.summary && (
              <div>
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className={T.textSecondary}>Last 7 days</span>
                  <span className="font-semibold tabular-nums">{historyData.summary.pct}%</span>
                </div>
                <div className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${dark ? 'bg-[#2A2D35]' : 'bg-[#DDD8CE]'}`}>
                  <div
                    className="h-full rounded-full bg-[#1D4ED8] transition-all duration-300"
                    style={{ width: `${historyData.summary.pct}%` }}
                  />
                </div>
                <div className={`mt-2.5 flex items-center justify-between text-xs tabular-nums ${T.textSecondary}`}>
                  <span className="inline-flex items-center gap-1.5">
                    <Dumbbell className="h-3.5 w-3.5" />
                    Gym {historyData.summary.gymDone}/{historyData.summary.gymTotal}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Pill className="h-3.5 w-3.5" />
                    Supps {historyData.summary.suppDone}/{historyData.summary.suppTotal}
                  </span>
                </div>
              </div>
            )}
          </div>

          <hr className={`my-6 hidden lg:block ${T.border}`} />

          {/* Controls */}
          <div className="mt-5 flex gap-2 lg:mt-0 lg:flex-col">
            <button
              type="button"
              onClick={handleSyncFixed}
              disabled={Boolean(busyAction)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition lg:justify-start ${T.border} ${
                dark ? 'bg-[#1F2127] text-[#E4E4E7] hover:bg-[#272A32]' : 'bg-white text-[#161618] hover:bg-[#F7F6F2]'
              } disabled:opacity-50`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`} />
              <span>Sync routine</span>
            </button>
            <button
              type="button"
              onClick={handleTestTelegram}
              disabled={Boolean(busyAction)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition lg:justify-start ${T.border} ${
                dark ? 'bg-[#1F2127] text-[#E4E4E7] hover:bg-[#272A32]' : 'bg-white text-[#161618] hover:bg-[#F7F6F2]'
              } disabled:opacity-50`}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Test Telegram</span>
            </button>
          </div>
        </aside>

        {/* MAIN STAGE: Editorial Date Header + Week Selector + Swiss Timetable */}
        <main className="min-w-0 flex-1 px-5 py-6 sm:px-8 lg:px-10 lg:py-9">
          {/* Date Header */}
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <div>
              <h1
                className="text-3xl font-medium tracking-tight sm:text-4xl"
                style={{ fontFamily: "'Newsreader', Georgia, serif" }}
              >
                {activeTab === 'schedule' ? selectedMeta.readable : '7-day history'}
              </h1>
              <p className={`mt-1 text-sm tabular-nums ${T.textSecondary}`}>
                {activeTab === 'schedule'
                  ? `${doneCount} of ${tasks.length} done · PH time now ${formatTime12h(phNow.timeStr)}`
                  : historyData
                    ? `${historyData.startDate} to ${historyData.endDate}`
                    : 'Loading completion log…'}
              </p>
            </div>

            {activeTab === 'schedule' && selectedDate !== phNow.dateStr && (
              <button
                type="button"
                onClick={() => setSelectedDate(phNow.dateStr)}
                className="rounded-lg border border-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] transition hover:bg-[#1D4ED8] hover:text-white"
              >
                Back to today
              </button>
            )}
          </div>

          {activeTab === 'schedule' ? (
            <>
              {/* Week Date Strip */}
              <div className="mt-6 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedDate((d) => shiftDate(d, -7))}
                  aria-label="Previous week"
                  className={`flex h-11 w-9 shrink-0 items-center justify-center rounded-lg border transition ${T.dayIdle}`}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <div className="grid flex-1 grid-cols-7 gap-1.5">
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
                        className={`flex flex-col items-center justify-center rounded-lg border py-2 transition tabular-nums ${
                          isSelected ? T.dayActive : isToday ? T.dayToday : T.dayIdle
                        }`}
                      >
                        <span className={`text-[11px] ${isSelected ? 'text-blue-100' : T.textMuted}`}>
                          {meta.shortDay}
                        </span>
                        <span className="text-sm font-semibold">{meta.day}</span>
                        {isEleventh && (
                          <span
                            className={`mt-0.5 h-1 w-1 rounded-full ${
                              isSelected ? 'bg-white' : 'bg-rose-600'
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
                  className={`flex h-11 w-9 shrink-0 items-center justify-center rounded-lg border transition ${T.dayIdle}`}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {/* Milestone Notice (only on 9th, 10th, 11th, or Anniversary week) */}
              {dayMilestone && (
                <div
                  className={`mt-5 flex items-center gap-2.5 rounded-lg border px-4 py-2.5 text-sm ${
                    dark
                      ? 'border-rose-900 bg-rose-950/40 text-rose-200'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  <Heart className="h-4 w-4 shrink-0 text-rose-600" />
                  <span className="font-semibold">
                    {dayMilestone.isToday
                      ? `Happy ${dayMilestone.label}!`
                      : dayMilestone.daysBefore === 1
                        ? `Tomorrow is your ${dayMilestone.label}.`
                        : `${dayMilestone.daysBefore} days until ${dayMilestone.label}.`}
                  </span>
                </div>
              )}

              {/* Quick Add Input */}
              <form onSubmit={handleQuickAdd} className="mt-6 flex items-center gap-2">
                <div className="relative flex-1">
                  <Plus className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${T.textMuted}`} />
                  <input
                    type="text"
                    value={quickInput}
                    onChange={(e) => setQuickInput(e.target.value)}
                    placeholder='Add a task — "5pm clean motor", "sa Friday 7pm dinner", "every 15th rent"'
                    className={`w-full rounded-lg border py-2.5 pl-10 pr-4 text-sm transition focus:border-[#1D4ED8] focus:outline-none ${T.inputBg}`}
                  />
                </div>
                <button
                  type="submit"
                  disabled={!quickInput.trim() || submitting}
                  className="shrink-0 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.3)] transition hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#93B4F5] dark:disabled:bg-[#25355C] dark:disabled:text-[#7F9AD1]"
                >
                  {submitting ? 'Adding…' : 'Add task'}
                </button>
              </form>

              {/* SWISS TIMETABLE SHEET (Signature Move: crisp time column + vertical hairline + zero clutter) */}
              <div className={`mt-6 overflow-hidden rounded-xl border ${T.surface}`}>
                {loadingDay ? (
                  <div className="space-y-3 p-5">
                    {[1, 2, 3].map((n) => (
                      <div key={n} className={`h-12 animate-pulse rounded-md ${T.subtleBg}`} />
                    ))}
                  </div>
                ) : tasks.length === 0 ? (
                  <div className="px-6 py-14 text-center">
                    <p className="text-sm font-semibold">Nothing scheduled for {selectedMeta.shortMonth} {selectedMeta.day}.</p>
                    <p className={`mt-1 text-sm ${T.textSecondary}`}>
                      Add a task above or message your Telegram bot to plot your day.
                    </p>
                  </div>
                ) : (
                  <ul className={`divide-y ${T.divider}`}>
                    {tasks.map((task) => {
                      const isEditing = editingId === task.id;
                      const cat = getCategoryMeta(task);
                      const CatIcon = cat.Icon;

                      return (
                        <li
                          key={task.id}
                          className={`group flex items-stretch transition ${T.rowHover}`}
                        >
                          {/* Left Timetable Time Column */}
                          <div
                            className={`flex w-24 shrink-0 items-center justify-end border-r px-3.5 py-4 text-xs font-semibold tabular-nums sm:w-28 sm:px-4 ${T.border} ${
                              task.isDone ? T.textMuted : T.textSecondary
                            }`}
                          >
                            {task.timeLabel}
                          </div>

                          {/* Right Task Cell */}
                          <div className="flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 sm:px-5">
                            <button
                              type="button"
                              onClick={() => handleToggleDone(task)}
                              disabled={task.isDone}
                              aria-label={`Mark ${task.title} done`}
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition ${
                                task.isDone
                                  ? 'border-emerald-700 bg-emerald-700 text-white'
                                  : dark
                                    ? 'border-[#454852] hover:border-[#1D4ED8]'
                                    : 'border-[#C5BFB4] hover:border-[#1D4ED8]'
                              }`}
                            >
                              {task.isDone && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                            </button>

                            {isEditing ? (
                              <div className="flex flex-1 flex-wrap items-center gap-2">
                                <input
                                  type="time"
                                  value={editTime}
                                  onChange={(e) => setEditTime(e.target.value)}
                                  className={`rounded-md border px-2.5 py-1 text-xs focus:border-[#1D4ED8] focus:outline-none ${T.inputBg}`}
                                />
                                <input
                                  type="text"
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  onKeyDown={(e) => e.key === 'Enter' && saveEdit(task)}
                                  autoFocus
                                  className={`min-w-[160px] flex-1 rounded-md border px-2.5 py-1 text-sm focus:border-[#1D4ED8] focus:outline-none ${T.inputBg}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => saveEdit(task)}
                                  className="rounded-md bg-[#1D4ED8] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  className={`rounded-md p-1 ${T.textSecondary}`}
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="min-w-0 flex-1">
                                  <p
                                    className={`truncate text-sm font-medium sm:text-[15px] ${
                                      task.isDone ? `line-through ${T.textMuted}` : T.textPrimary
                                    }`}
                                  >
                                    {task.title}
                                  </p>
                                </div>

                                <span
                                  className={`hidden items-center gap-1 text-xs sm:inline-flex ${
                                    task.isDone ? T.textMuted : dark ? cat.tintDark : cat.tintLight
                                  }`}
                                >
                                  <CatIcon className="h-3.5 w-3.5" />
                                  <span>{cat.label}</span>
                                </span>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  {!task.isDone ? (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleDone(task)}
                                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold transition active:scale-95 ${
                                        dark
                                          ? 'border-emerald-700/70 bg-emerald-950/60 text-emerald-300 hover:bg-emerald-900/70'
                                          : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                      }`}
                                    >
                                      <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                                      <span>Done</span>
                                    </button>
                                  ) : (
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                                        dark ? 'text-emerald-400/80' : 'text-emerald-700'
                                      }`}
                                    >
                                      <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                                      <span>Done</span>
                                    </span>
                                  )}
                                  {!task.isDone && (
                                    <button
                                      type="button"
                                      onClick={() => startEditing(task)}
                                      aria-label="Edit task"
                                      title="Edit task"
                                      className={`rounded-md border p-1.5 transition ${
                                        dark
                                          ? 'border-[#2D3038] bg-[#22252C] text-[#A2A5AE] hover:border-[#3E424E] hover:text-white'
                                          : 'border-[#E4E0D8] bg-[#FAF9F6] text-[#5A5852] hover:border-[#C9C3B8] hover:text-[#161618]'
                                      }`}
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(task)}
                                    aria-label="Delete task"
                                    title="Delete task"
                                    className={`rounded-md border p-1.5 transition ${
                                      dark
                                        ? 'border-[#2D3038] bg-[#22252C] text-[#A2A5AE] hover:border-rose-800 hover:bg-rose-950/50 hover:text-rose-400'
                                        : 'border-[#E4E0D8] bg-[#FAF9F6] text-[#5A5852] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700'
                                    }`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          ) : (
            /* 7-DAY HISTORY TABLE */
            <section className="mt-6 space-y-6">
              {loadingHistory ? (
                <div className={`space-y-3 rounded-xl border p-5 ${T.surface}`}>
                  {[1, 2, 3].map((n) => (
                    <div key={n} className={`h-12 animate-pulse rounded-md ${T.subtleBg}`} />
                  ))}
                </div>
              ) : !historyData?.days?.length ? (
                <div className={`rounded-xl border p-10 text-center text-sm ${T.surface} ${T.textSecondary}`}>
                  No history records found yet.
                </div>
              ) : (
                <>
                  {/* Clean Inline Summary Strip (no 4-box metric card slop) */}
                  <div className={`flex flex-wrap items-center gap-x-8 gap-y-2 border-y py-3.5 text-sm tabular-nums ${T.border}`}>
                    <div>
                      <span className={T.textSecondary}>Completion </span>
                      <span className="font-bold">{historyData.summary.pct}%</span>
                    </div>
                    <div>
                      <span className={T.textSecondary}>Done </span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        {historyData.summary.done}
                      </span>
                    </div>
                    <div>
                      <span className={T.textSecondary}>Missed </span>
                      <span className="font-bold text-rose-700 dark:text-rose-400">
                        {historyData.summary.missed}
                      </span>
                    </div>
                    <div>
                      <span className={T.textSecondary}>Gym </span>
                      <span className="font-bold">
                        {historyData.summary.gymDone}/{historyData.summary.gymTotal}
                      </span>
                    </div>
                    <div>
                      <span className={T.textSecondary}>Supplements </span>
                      <span className="font-bold">
                        {historyData.summary.suppDone}/{historyData.summary.suppTotal}
                      </span>
                    </div>
                  </div>

                  {/* Per-Day Timetable Logs */}
                  <div className="space-y-5">
                    {historyData.days.map((day) => {
                      const meta = getDateMeta(day.dateStr);
                      return (
                        <div key={day.dateStr} className={`overflow-hidden rounded-xl border ${T.surface}`}>
                          <div className={`flex items-center justify-between border-b px-4 py-2.5 text-xs font-semibold ${T.border} ${T.subtleBg}`}>
                            <span>
                              {meta.readable}
                              <span className={`ml-2 font-normal tabular-nums ${T.textMuted}`}>
                                {day.dateStr}
                              </span>
                            </span>
                            <span className={`tabular-nums ${T.textSecondary}`}>
                              {day.done}/{day.total} done
                            </span>
                          </div>
                          <ul className={`divide-y ${T.divider}`}>
                            {day.items.map((item) => (
                              <li key={item.id} className="flex items-stretch text-sm">
                                <div className={`flex w-24 shrink-0 items-center justify-end border-r px-3.5 py-2.5 text-xs tabular-nums ${T.border} ${T.textMuted}`}>
                                  {item.timeLabel}
                                </div>
                                <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5">
                                  <span
                                    className={`text-xs font-bold ${
                                      item.state === 'done'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : item.state === 'missed'
                                          ? 'text-rose-700 dark:text-rose-400'
                                          : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {item.state === 'done' ? 'Done' : item.state === 'missed' ? 'Missed' : 'Upcoming'}
                                  </span>
                                  <span className={`truncate ${item.state === 'done' ? T.textSecondary : T.textPrimary}`}>
                                    {item.title}
                                  </span>
                                </div>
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
        </main>
      </div>
    </div>
  );
}
