import { GROUPS, TOPICS } from './config.mjs';

export const normalize = value => value.normalize('NFD').replace(/\u0301/g, '').normalize('NFC').toLowerCase().trim();
export const levelMatches = (card, level) => level === 'all' || card.level === level;
export const cardKey = (card, direction) => card.id + '|' + (card.type === 'sentence' ? direction : 'es-ru');
export const localDay = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(number => String(number).padStart(2, '0')).join('-');

export function lemmaMatches(lemma, term) {
  const query = normalize(term);
  return [lemma.es, lemma.ru, ...(lemma.aliases ?? []), ...Object.values(lemma.forms ?? {}).map(form => form.es)]
    .some(field => normalize(field).includes(query));
}

export function filterCards(cards, filters, lemmas) {
  const allGroupsSelected = Object.keys(GROUPS).every(group => filters.groups.includes(group));
  const groups = allGroupsSelected ? [] : filters.groups.filter(group => group !== 'question');
  const questionsOnly = !allGroupsSelected && filters.groups.includes('question');
  return cards.filter(card => {
    const uses = card.words.filter(use => !filters.words.length || filters.words.includes(use.id));
    return levelMatches(card, filters.level)
      && (!filters.types.length || filters.types.includes(card.type))
      && (!filters.topics.length || filters.topics.includes(card.collection) || (card.type === 'word'
        ? card.topics.some(topic => filters.topics.includes(topic))
        : filters.topics.includes(card.topic)))
      && (!questionsOnly || (card.type === 'word'
        ? lemmas.get(card.words[0].id)?.groups.includes('question')
        : card.es.includes('¿')))
      && (!groups.length || card.words.some(use => lemmas.get(use.id)?.groups.some(group => groups.includes(group))))
      && (!filters.words.length || uses.length > 0)
      && (!filters.people.length || uses.some(use => filters.people.includes(use.person)));
  });
}

function shuffle(items, random) {
  const pool = [...items];
  for (let index = pool.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [pool[index], pool[other]] = [pool[other], pool[index]];
  }
  return pool;
}

export function mixEntries(entries, random = Math.random) {
  const groups = new Map();
  for (const entry of shuffle(entries, random)) {
    const type = entry.card.type;
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push(entry);
  }
  const ordered = [];
  let previousType;
  while (groups.size) {
    const available = [...groups].sort((a, b) => b[1].length - a[1].length);
    const [type, group] = available.find(([type]) => type !== previousType) ?? available[0];
    ordered.push(group.shift());
    if (!group.length) groups.delete(type);
    previousType = type;
  }
  return ordered;
}

// Сначала берём разные конструкции. Учитываем артикли и замену одного слова.
function sentencePatterns(card) {
  if (card.type !== 'sentence') return [];
  const tokens = (card.es.toLowerCase().match(/\p{L}+/gu) ?? [])
    .filter(word => !['el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas'].includes(word));
  if (tokens.length < 2) return [];
  const keys = [];
  // У коротких фраз оставляем начальный глагол, например «Compro …».
  for (let i = tokens.length === 2 ? 1 : 0; i < tokens.length; i++) {
    const pattern = [...tokens];
    pattern[i] = '*';
    keys.push(pattern.join(' '));
  }
  // Две подстановки в одной учебной серии, например «Compro … en …».
  if (tokens.length === 4 && tokens[2] === 'en') keys.push(tokens[0] + ' * en *');
  return keys;
}

function variedSelection(pool, size, selected = []) {
  const result = [...selected];
  const seen = new Set(selected.flatMap(sentencePatterns));
  const later = [];
  for (const card of pool) {
    if (result.length >= size) break;
    const patterns = sentencePatterns(card);
    if (patterns.some(key => seen.has(key))) {
      later.push(card);
      continue;
    }
    result.push(card);
    for (const key of patterns) seen.add(key);
  }
  // Узкие фильтры по-прежнему дают все доступные карточки.
  return result.concat(later.slice(0, size - result.length));
}

export function customStack(matches, words, size, random = Math.random) {
  const pool = shuffle(matches, random);
  const uncovered = new Set(words);
  const stack = [];
  while (pool.length && stack.length < size && uncovered.size) {
    const score = card => new Set(card.words.map(use => use.id).filter(id => uncovered.has(id))).size;
    const best = pool.reduce((top, card, index) => score(card) > score(pool[top]) ? index : top, 0);
    if (!score(pool[best])) break;
    const [card] = pool.splice(best, 1);
    stack.push(card);
    card.words.forEach(use => uncovered.delete(use.id));
  }
  return variedSelection(pool, size, stack);
}

export function eventStats(events) {
  const seen = new Set();
  const ratings = new Map();
  for (const event of Object.values(events)) {
    seen.add(event.key.split('|')[0]);
    if (event.kind === 'view') continue;
    const previous = ratings.get(event.key);
    if (!previous || event.at > previous.at || (event.at === previous.at && event.id > previous.id)) {
      ratings.set(event.key, event);
    }
  }
  return { seen, ratings };
}

export const isDue = (event, day) => event && event.due <= day;
export function dueDates(date, kind) {
  const next = new Date(date);
  next.setDate(next.getDate() + (kind === 'again' ? 1 : 3));
  return localDay(next);
}

export function dailyStack(cards, progress, level, day) {
  const { seen, ratings } = eventStats(progress.events);
  const reserved = new Set(Object.values(progress.sessions).filter(session => session.day === day)
    .flatMap(session => session.newIds));
  const introduced = new Set([...seen, ...reserved]);
  const ranked = cards.filter(card => levelMatches(card, level));
  const due = ranked.flatMap(card => {
    const directions = card.type === 'sentence' ? ['es-ru', 'ru-es'] : ['es-ru'];
    return directions.map(direction => ({ card, direction, rating: ratings.get(cardKey(card, direction)) }))
      .filter(entry => isDue(entry.rating, day));
  }).sort((a, b) => Number(b.rating.kind === 'again') - Number(a.rating.kind === 'again')
    || a.rating.due.localeCompare(b.rating.due));
  const selected = new Set();
  const reviews = [];
  for (const entry of due) {
    if (selected.has(entry.card.id)) continue;
    selected.add(entry.card.id);
    reviews.push(entry);
    if (reviews.length === 10) break;
  }
  const topicOrder = Object.keys(TOPICS);
  const candidates = ranked.filter(card => card.type !== 'word' && !introduced.has(card.id))
    .sort((a, b) => Number(['riddle', 'joke'].includes(a.type)) - Number(['riddle', 'joke'].includes(b.type))
      || topicOrder.indexOf(a.topic) - topicOrder.indexOf(b.topic));
  const fresh = variedSelection(candidates, Math.min(Math.max(0, 5 - reserved.size), 10 - reviews.length));
  return {
    entries: [...reviews, ...fresh.map(card => ({ card, direction: 'es-ru' }))],
    newIds: fresh.map(card => card.id),
  };
}

export function dailyPractice(cards, progress, level, day, random = Math.random) {
  const scheduled = dailyStack(cards, progress, level, day);
  if (scheduled.entries.length) return { ...scheduled, extra: false };

  const { seen, ratings } = eventStats(progress.events);
  const reserved = new Set(Object.values(progress.sessions)
    .filter(session => session.day === day).flatMap(session => session.newIds));
  const available = cards.filter(card => levelMatches(card, level));
  const familiar = available.filter(card => seen.has(card.id));
  const pool = shuffle(familiar.length ? familiar : available.filter(card => reserved.has(card.id)), random);
  const types = new Set();
  const variety = pool.filter(card => {
    if (types.has(card.type)) return false;
    types.add(card.type);
    return true;
  });
  const selected = new Set(variety);
  const entries = variedSelection(pool.filter(card => !selected.has(card)), 10, variety).map(card => {
    const rated = ['es-ru', 'ru-es'].filter(direction => ratings.has(cardKey(card, direction)));
    const direction = card.type === 'sentence' && rated.length
      ? rated[Math.floor(random() * rated.length)] : 'es-ru';
    return { card, direction };
  });
  return { entries, newIds: [], extra: true };
}
