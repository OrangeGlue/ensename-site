import { cardKey, dueDates } from './stack.mjs';
import { STACK_SIZES } from './config.mjs';

export const SCHEMA = 2;
export const STORAGE_KEY = 'spanish-in-sentences:progress';
const token = /^[a-z0-9][a-z0-9-]{0,100}$/;
const keyPattern = /^[a-z0-9][a-z0-9-]{0,100}\|(es-ru|ru-es)$/;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const kinds = ['view', 'again', 'remembered'];
export const emptyProgress = () => ({ schema: SCHEMA, events: {}, sessions: {} });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const requireValid = condition => { if (!condition) throw new Error('В файле есть повреждённые или неподдерживаемые записи.'); };
const ids = value => Array.isArray(value) && value.every(id => typeof id === 'string' && token.test(id));
const dateTime = value => Number.isSafeInteger(value) && value >= 0;
const dayValid = value => typeof value === 'string' && dayPattern.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

function validateEvent(id, e) {
  requireValid(record(e) && token.test(id) && e.id === id && typeof e.key === 'string'
    && keyPattern.test(e.key) && dateTime(e.at) && kinds.includes(e.kind)
    && (e.kind === 'view' ? e.due === null : dayValid(e.due)));
  return { id, key: e.key, at: e.at, kind: e.kind, due: e.due };
}

function validateSession(id, s) {
  requireValid(record(s) && token.test(id) && s.id === id && dateTime(s.at) && ids(s.ancestors)
    && !s.ancestors.includes(id) && new Set(s.ancestors).size === s.ancestors.length
    && (s.day === null || dayValid(s.day)) && ids(s.newIds)
    && Array.isArray(s.entries) && s.entries.length >= 1 && s.entries.length <= STACK_SIZES.at(-1)
    && Array.isArray(s.queue) && record(s.totals)
    && ['again', 'remembered', 'skipped'].every(key => dateTime(s.totals[key]))
    && typeof s.finished === 'boolean' && (s.finished || s.queue.length > 0));
  const entries = s.entries.map(entry => {
    requireValid(record(entry) && typeof entry.cardId === 'string' && token.test(entry.cardId)
      && ['es-ru', 'ru-es'].includes(entry.direction));
    return { cardId: entry.cardId, direction: entry.direction };
  });
  const cardIds = new Set(entries.map(entry => entry.cardId));
  requireValid(cardIds.size === entries.length && s.newIds.every(cardId => cardIds.has(cardId))
    && new Set(s.newIds).size === s.newIds.length && s.queue.length <= entries.length
    && new Set(s.queue).size === s.queue.length
    && s.queue.every(index => Number.isInteger(index) && index >= 0 && index < entries.length));
  return {
    id, at: s.at, ancestors: s.ancestors, day: s.day, newIds: s.newIds, entries, queue: s.queue,
    totals: { again: s.totals.again, remembered: s.totals.remembered, skipped: s.totals.skipped },
    finished: s.finished,
  };
}

export function parseProgress(raw) {
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  requireValid(record(data) && Number.isInteger(data.schema));
  if (data.schema > SCHEMA) throw new Error('Этот прогресс записан более новой сборкой.');
  let events, sessions;
  if (data.schema === 1) {
    requireValid(Array.isArray(data.events) && (data.session === null || record(data.session)));
    events = Object.fromEntries(data.events.map(event => [event?.id, event]));
    requireValid(Object.keys(events).length === data.events.length);
    sessions = data.session ? { [data.session.id]: { ...data.session, ancestors: [] } } : {};
  } else {
    requireValid(data.schema === SCHEMA && record(data.events) && record(data.sessions));
    ({ events, sessions } = data);
  }
  return {
    schema: SCHEMA,
    events: Object.fromEntries(Object.entries(events).map(([id, event]) => [id, validateEvent(id, event)])),
    sessions: Object.fromEntries(Object.entries(sessions).map(([id, session]) => [id, validateSession(id, session)])),
  };
}

function union(left, right) {
  for (const [id, value] of Object.entries(right)) {
    if (Object.hasOwn(left, id) && JSON.stringify(left[id]) !== JSON.stringify(value)) {
      throw new Error('Обнаружены разные записи с одним идентификатором. Объединение отменено.');
    }
  }
  return { ...left, ...right };
}

export function mergeProgress(left, right) {
  const snapshots = union(left.sessions, right.sessions);
  const old = new Set(Object.values(snapshots).flatMap(session => session.ancestors));
  return {
    schema: SCHEMA, events: union(left.events, right.events),
    sessions: Object.fromEntries(Object.entries(snapshots).filter(([id]) => !old.has(id))),
  };
}

export function openProgress(storage) {
  let raw = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return { data: emptyProgress(), blocked: null, raw };
    const data = parseProgress(raw);
    if (JSON.parse(raw.replace(/^\uFEFF/, '')).schema === 1) storage.setItem(STORAGE_KEY + ':backup:1', raw);
    return { data, blocked: null, raw };
  } catch (error) {
    return { data: emptyProgress(), blocked: 'Запись приостановлена. ' + error.message, raw };
  }
}

export function saveProgress(storage, data) {
  const existing = openProgress(storage);
  if (existing.blocked) throw new Error(existing.blocked);
  const merged = mergeProgress(existing.data, parseProgress(JSON.stringify(data)));
  storage.setItem(STORAGE_KEY, JSON.stringify(merged));
  return merged;
}

const uid = () => globalThis.crypto.randomUUID?.() ?? Array.from(
  globalThis.crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, '0')
).join('-');

export function newSession(entries, day = null, newIds = []) {
  return {
    id: uid(), at: Date.now(), ancestors: [], day, newIds,
    entries: entries.map(({ card, direction }) => ({ cardId: card.id, direction })),
    queue: entries.map((_, index) => index),
    totals: { again: 0, remembered: 0, skipped: 0 }, finished: false,
  };
}

export function advance(session, action) {
  const [current, ...queue] = session.queue;
  if (action === 'again') queue.push(current);
  const totals = { ...session.totals };
  if (action !== 'finish') totals[action]++;
  return {
    ...session, id: uid(), at: Date.now(), ancestors: [...session.ancestors, session.id],
    queue, totals, finished: action === 'finish' || queue.length === 0,
  };
}

export function addEvent(data, card, direction, kind, now = new Date()) {
  const id = uid();
  data.events[id] = {
    id, key: cardKey(card, direction), kind, at: now.getTime(),
    due: kind === 'view' ? null : dueDates(now, kind),
  };
}
