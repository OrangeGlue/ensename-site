import a1 from './a1.mjs';

export const PACKS = [a1];

function verbExamples(examples) {
  const choices = examples.filter(card => card.collection === 'verbs');
  if (choices.length < 3) return examples.slice(0, 3);
  const picks = [];
  const take = test => {
    const options = choices.filter(card => !picks.includes(card) && test(card.es));
    const next = options.find(card => !picks.some(pick => pick.topic === card.topic)) ?? options[0];
    if (next) picks.push(next);
  };
  take(es => !es.includes('¿') && !/\bno\b/i.test(es));
  take(es => es.includes('¿'));
  take(es => /\bno\b/i.test(es));
  for (const card of choices) {
    if (picks.length === 3) break;
    if (!picks.includes(card)) picks.push(card);
  }
  return picks;
}

function wordCards(pack) {
  const examplesByLemma = new Map();
  for (const card of pack.cards) {
    if (card.type !== 'sentence') continue;
    for (const id of new Set(card.words.map(use => use.id))) {
      if (!examplesByLemma.has(id)) examplesByLemma.set(id, []);
      examplesByLemma.get(id).push(card);
    }
  }
  return pack.lemmas.map(({ id, es, ru, reading, gender, collection, forms }) => {
    const examples = examplesByLemma.get(id) ?? [];
    const topics = new Set(examples.map(card => card.topic));
    if (forms && examples.some(card => card.collection === 'verbs')) topics.add('verbs');
    return {
      id: id + '-word-card',
      type: 'word',
      level: pack.level,
      revision: 1,
      es, ru, reading, gender, collection,
      words: [{ id }],
      topics: [...topics],
      examples: forms ? verbExamples(examples) : examples.slice(0, 3),
    };
  });
}

export function vocabularyByLevel(packs) {
  const entries = new Map();
  for (const { level, lemmas } of packs) {
    if (!entries.has(level)) entries.set(level, new Map());
    for (const lemma of lemmas) entries.get(level).set(lemma.id, lemma);
  }
  return new Map([...entries].map(([level, lemmas]) => {
    const expressions = [...lemmas.values()].filter(lemma => lemma.groups.includes('expression')).length;
    return [level, { words: lemmas.size - expressions, expressions }];
  }));
}

export function combinePacks(packs) {
  const cards = new Map(), lemmas = new Map();
  for (const pack of packs) {
    for (const card of [...pack.cards, ...wordCards(pack)]) {
      if (cards.has(card.id)) throw new Error('Повтор ID карточки ' + card.id);
      cards.set(card.id, card);
    }
    for (const lemma of pack.lemmas) {
      if (lemmas.has(lemma.id)) throw new Error('Повтор ID леммы ' + lemma.id);
      lemmas.set(lemma.id, lemma);
    }
  }
  return { cards, lemmas, levels: [...new Set(packs.map(pack => pack.level))] };
}

