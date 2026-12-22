import assert from 'node:assert/strict';
import { parseNaturalSchedule, detectNaturalIntent } from './_nlp.js';
import { buildSingleTaskKeyboard, buildUndoKeyboard, buildDeleteKeyboard, buildProgressBar } from './_telegram.js';

// Fixed PH timestamp: Tuesday, 2026-12-22 14:15 PH (dayOfWeek = 2)
const TUE = {
  year: 2026,
  month: 12,
  day: 22,
  hour: 14,
  minute: 15,
  dayOfWeek: 2,
  dateStr: '2026-12-22',
  timeStr: '14:15',
  minutesSinceMidnight: 14 * 60 + 15,
};

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Running Personal Scheduler Telegram Upgrade Tests...');

// 1. Natural Dates & Relative Time
test('today 12h: "2pm today clean motor"', () => {
  const r = parseNaturalSchedule('2pm today clean motor', TUE);
  assert.equal(r.dateStr, '2026-12-22');
  assert.equal(r.startTime, '14:00');
  assert.equal(r.title, 'Clean motor');
});

test('Tagalog tomorrow: "bukas 9am dentist"', () => {
  const r = parseNaturalSchedule('bukas 9am dentist', TUE);
  assert.equal(r.dateStr, '2026-12-23');
  assert.equal(r.startTime, '09:00');
  assert.equal(r.title, 'Dentist');
});

test('Weekday Taglish: "sa Friday 7pm dinner"', () => {
  const r = parseNaturalSchedule('sa Friday 7pm dinner', TUE);
  assert.equal(r.dateStr, '2026-12-25');
  assert.equal(r.startTime, '19:00');
  assert.equal(r.title, 'Dinner');
});

test('Month + Day same year: "Dec 28 2pm haircut"', () => {
  const r = parseNaturalSchedule('Dec 28 2pm haircut', TUE);
  assert.equal(r.dateStr, '2026-12-28');
  assert.equal(r.startTime, '14:00');
  assert.equal(r.title, 'Haircut');
});

test('Month + Day next year rollover: "Jan 5 9am checkup"', () => {
  const r = parseNaturalSchedule('Jan 5 9am checkup', TUE);
  assert.equal(r.dateStr, '2027-01-05');
  assert.equal(r.startTime, '09:00');
  assert.equal(r.title, 'Checkup');
});

test('Slash date: "12/28 2pm haircut"', () => {
  const r = parseNaturalSchedule('12/28 2pm haircut', TUE);
  assert.equal(r.dateStr, '2026-12-28');
  assert.equal(r.startTime, '14:00');
  assert.equal(r.title, 'Haircut');
});

test('Relative hours: "in 2 hours drink water"', () => {
  const r = parseNaturalSchedule('in 2 hours drink water', TUE);
  assert.equal(r.dateStr, '2026-12-22');
  assert.equal(r.startTime, '16:15');
  assert.equal(r.title, 'Drink water');
});

test('Relative midnight overflow: "in 30 mins take meds" at 23:45', () => {
  const late = { ...TUE, hour: 23, minute: 45, timeStr: '23:45', minutesSinceMidnight: 23 * 60 + 45 };
  const r = parseNaturalSchedule('in 30 mins take meds', late);
  assert.equal(r.dateStr, '2026-12-23');
  assert.equal(r.startTime, '00:15');
  assert.equal(r.title, 'Take meds');
});

// 2. Recurring Tasks
test('Recurring weekly: "every Friday 8am pay bills"', () => {
  const r = parseNaturalSchedule('every Friday 8am pay bills', TUE);
  assert.equal(r.dateStr, '2026-12-25'); // Starts on Friday, NOT Tuesday!
  assert.equal(r.startTime, '08:00');
  assert.deepEqual(r.recurrenceRules, ['RRULE:FREQ=WEEKLY;BYDAY=FR']);
  assert.equal(r.title, 'Pay bills');
});

test('Recurring multi-day: "every Mon Wed Fri 6am run"', () => {
  const r = parseNaturalSchedule('every Mon Wed Fri 6am run', TUE);
  assert.equal(r.dateStr, '2026-12-23'); // Next matching day is Wednesday
  assert.equal(r.startTime, '06:00');
  assert.deepEqual(r.recurrenceRules, ['RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR']);
  assert.equal(r.title, 'Run');
});

test('Recurring monthly: "every 15th pay rent"', () => {
  const r = parseNaturalSchedule('every 15th pay rent', TUE);
  assert.equal(r.dateStr, '2027-01-15'); // Dec 15 already passed -> rolls to Jan 15, 2027
  assert.deepEqual(r.recurrenceRules, ['RRULE:FREQ=MONTHLY;BYMONTHDAY=15']);
  assert.equal(r.title, 'Pay rent');
});

test('Recurring daily: "every day 7am stretch"', () => {
  const r = parseNaturalSchedule('every day 7am stretch', TUE);
  assert.equal(r.startTime, '07:00');
  assert.deepEqual(r.recurrenceRules, ['RRULE:FREQ=DAILY']);
  assert.equal(r.title, 'Stretch');
});

// 3. Intent Detection
test('Intent: schedule queries', () => {
  assert.deepEqual(detectNaturalIntent("what's my schedule today?"), { type: 'show_schedule', dayOffset: 0 });
  assert.deepEqual(detectNaturalIntent('ano sched ko bukas'), { type: 'show_schedule', dayOffset: 1 });
});

test('Intent: history / streaks', () => {
  assert.equal(detectNaturalIntent('history ko').type, 'history');
  assert.equal(detectNaturalIntent('my gym streaks').type, 'history');
});

test('Intent: clear / delete / edit / milestone', () => {
  assert.equal(detectNaturalIntent('clear chat').type, 'clear');
  assert.equal(detectNaturalIntent('delete clean motor').type, 'delete_natural');
  assert.equal(detectNaturalIntent('move gym to 6pm').type, 'edit_natural');
  assert.equal(detectNaturalIntent('rename clean motor to wash bike').type, 'edit_natural');
  assert.equal(detectNaturalIntent('kailan monthsary namin?').type, 'next_milestone');
});

// 4. Telegram Callback Payload 64-byte Limit Check (critical Telegram API constraint!)
test('Telegram callback_data stays <= 64 bytes for Done, Snooze, Undo, Delete', () => {
  const longId = 'a'.repeat(80);
  const k1 = buildSingleTaskKeyboard('2026-12-22', `gcal:${longId}`);
  for (const btn of k1.inline_keyboard[0]) {
    assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64, `Too long: ${btn.callback_data}`);
  }
  const k2 = buildUndoKeyboard('2026-12-22', longId);
  assert.ok(Buffer.byteLength(k2.inline_keyboard[0][0].callback_data, 'utf8') <= 64);
  const k3 = buildDeleteKeyboard('2026-12-22', [{ refKey: `gcal:${longId}`, title: 'Long task title' }]);
  assert.ok(Buffer.byteLength(k3.inline_keyboard[0][0].callback_data, 'utf8') <= 64);
  assert.equal(buildProgressBar(3, 4, 10), '████████░░');
});

console.log(`\nALL ${passed} TESTS PASSED!`);
