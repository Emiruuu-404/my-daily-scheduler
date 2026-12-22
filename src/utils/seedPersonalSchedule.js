/**
 * Auto-seeds the user's default fixed PH schedules and Monthsary/Anniversary
 * reminders into dayGLANCE's localStorage recurring tasks bucket on first launch.
 */
import { buildDayGlanceSeedTemplates } from '../config/personalSchedule.js';

const RECURRING_KEY = 'day-planner-recurring-tasks';
const SEEDED_IDS_KEY = 'personal-scheduler-seeded-ids';

export function seedPersonalScheduleIfNeeded() {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const previouslySeeded = new Set(
      JSON.parse(window.localStorage.getItem(SEEDED_IDS_KEY) || '[]').map(String)
    );
    const existing = JSON.parse(window.localStorage.getItem(RECURRING_KEY) || '[]');
    const existingIds = new Set(existing.map((t) => String(t?.id)));
    const templates = buildDayGlanceSeedTemplates();

    // Only auto-add templates that have never been seeded yet and aren't already present
    const toAdd = templates.filter(
      (t) => !previouslySeeded.has(String(t.id)) && !existingIds.has(String(t.id))
    );

    if (toAdd.length > 0) {
      const merged = [...existing, ...toAdd];
      window.localStorage.setItem(RECURRING_KEY, JSON.stringify(merged));
    }

    for (const t of templates) {
      previouslySeeded.add(String(t.id));
    }
    window.localStorage.setItem(SEEDED_IDS_KEY, JSON.stringify([...previouslySeeded]));
    return toAdd.length > 0;
  } catch (err) {
    console.error('Failed to seed personal fixed schedule:', err);
    return false;
  }
}

export function restoreDefaultFixedSchedule() {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  try {
    const existing = JSON.parse(window.localStorage.getItem(RECURRING_KEY) || '[]');
    const templates = buildDayGlanceSeedTemplates();
    const templateIds = new Set(templates.map((t) => String(t.id)));
    const nonFixed = existing.filter((t) => !templateIds.has(String(t?.id)));
    const merged = [...nonFixed, ...templates];
    window.localStorage.setItem(RECURRING_KEY, JSON.stringify(merged));
    window.localStorage.setItem(SEEDED_IDS_KEY, JSON.stringify(templates.map((t) => String(t.id))));
    return templates.length;
  } catch (err) {
    console.error('Failed to restore default fixed schedule:', err);
    return 0;
  }
}
