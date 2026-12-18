import { APP_VERSION, RELEASE_CHANNEL, STABLE_RELEASES, STACK_SIZES, TYPES, TOPICS, GROUPS, PERSONS, SPEAKING } from './config.mjs';
import { PACKS, combinePacks, vocabularyByLevel } from './decks/index.mjs';
import { customStack, dailyPractice, eventStats, filterCards, isDue, lemmaMatches, levelMatches, localDay, mixEntries } from './stack.mjs';
import { SCHEMA, STORAGE_KEY, addEvent, advance, emptyProgress, mergeProgress, newSession, openProgress, parseProgress, saveProgress } from './progress.mjs';

const root = document.querySelector('#app');
const notice = document.querySelector('#notice');
const { cards, lemmas, levels } = combinePacks(PACKS);
const vocabulary = vocabularyByLevel(PACKS);
const allCards = [...cards.values()];
const allLemmas = [...lemmas.values()];
const WORD_SUGGESTION_LIMIT = 7;
const WORD_RESULT_LIMIT = 12;
const VERB_SUGGESTION_LIMIT = 5;
const storage = {
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
};
const model = {
  view: 'home', level: levels[0], store: openProgress(storage), scratch: emptyProgress(),
  filters: { types: [], topics: [], groups: [], words: [], people: [] },
  direction: 'es-ru', size: 10, query: '', sessionId: null,
  verbDraft: new Set(),
  answer: false, reading: false, translation: false, answerReading: false, answerTranslation: false,
  exampleHints: new Set(),
  incoming: null, result: null,
};
document.querySelector('#build').textContent = (RELEASE_CHANNEL === 'pilot' ? 'пилот · ' : '') + APP_VERSION;
const RESPONSE_LABELS = {
  sentence: 'показать перевод',
  word: 'показать перевод',
  story: 'показать ответ',
  dialogue: 'пример ответа',
  riddle: 'ответ',
  joke: 'в чём соль?',
};
const FILTER_OPTIONS = { types: TYPES, topics: TOPICS, groups: GROUPS, people: PERSONS };
const escape = text => String(text ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const textBlock = (text, lang = 'ru', cls = 'lines') =>
  '<p class="' + cls + '" lang="' + lang + '">' + escape(text) + '</p>';
const button = (label, action, cls = 'secondary', attributes = '') =>
  '<button type="button" class="' + cls + '" data-action="' + action + '" ' + attributes + '>' + escape(label) + '</button>';
const iconButton = (label, action, icon, attributes = '') =>
  '<button type="button" class="plain icon-button" data-action="' + action + '" aria-label="' + escape(label)
  + '" title="' + escape(label) + '" ' + attributes + '><span class="' + icon + '" aria-hidden="true"></span></button>';
const formatMark = '<span class="format-icon" aria-hidden="true"></span>';
const heading = (title, extra = '') => '<h1>' + escape(title) + '</h1>' + extra;
const actions = content => '<div class="actions">' + content + '</div>';
const panel = content => '<section class="panel">' + content + '</section>';
const data = () => model.store.blocked ? model.scratch : model.store.data;
const alertUser = message => { notice.textContent = message; };
const openSessions = () => Object.values(data().sessions).filter(session => !session.finished)
  .sort((a, b) => b.at - a.at);
const active = () => data().sessions[model.sessionId];
const current = session => session?.entries[session.queue[0]];
const levelName = level => level === 'all' ? levels.join(' + ') : level;
const dailySession = day => openSessions().find(session => session.day === day
  && session.entries.every(({ cardId }) => cards.has(cardId) && levelMatches(cards.get(cardId), model.level)));

function save(next) {
  if (model.store.blocked) {
    model.scratch = next;
    return;
  }
  try {
    model.store.data = saveProgress(storage, next);
  } catch (error) {
    model.store = { ...openProgress(storage), blocked: 'Запись приостановлена. ' + error.message };
    model.scratch = next;
    alertUser(model.store.blocked);
  }
}

function resetHints() {
  model.answer = model.reading = model.translation = model.answerReading = model.answerTranslation = false;
  model.exampleHints.clear();
}

function navigate(view, changeFocus = true) {
  model.view = view;
  render();
  if (changeFocus) {
    root.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

const options = (values, selected) => Object.entries(values).map(([id, label]) =>
  '<option value="' + escape(id) + '"' + (String(selected) === id ? ' selected' : '') + '>' + escape(label) + '</option>').join('');
const select = (name, label, values, selected) =>
  '<label class="block">' + label + '<span class="select-frame"><select id="' + name + '">'
  + options(values, selected) + '</select></span></label>';
const levelSelect = () => select('level', 'уровень',
  Object.fromEntries([...levels, ...(levels.length > 1 ? ['all'] : [])].map(level => [level, levelName(level)])), model.level);
const checks = (group, values) => Object.entries(values).map(([id, label]) =>
  '<label class="choice' + (group === 'types' ? ' type-filter' : '') + '"><input type="checkbox" data-group="' + group + '" value="' + escape(id) + '"'
  + (model.filters[group].includes(id) ? ' checked' : '') + '> ' + escape(label.toLowerCase()) + '</label>').join('');
const allCheck = (group, title, caption = 'все') => '<label class="choice all-choice"><input type="checkbox" data-master="'
  + group + '" aria-label="' + escape(caption === 'все' ? 'все: ' + title : caption) + '"> ' + escape(caption) + '</label>';
const filterDisclosure = (title, group, content) =>
  '<details><summary>' + title + '</summary>' + allCheck(group, title) + content + '</details>';
const sessionLine = session => {
  const entry = current(session);
  const card = cards.get(entry?.cardId);
  return (card ? TYPES[card.type] : 'карточка из другой колоды') + ' · ' + (entry ? session.queue[0] + 1 : 0) + ' / ' + session.entries.length;
};

function home() {
  const today = dailyPractice(allCards, data(), model.level, localDay());
  const inProgress = dailySession(localDay());
  const pending = openSessions();
  const formats = Object.entries(TYPES).map(([type, label]) => '<button type="button" class="format-button" data-action="start-format" data-format="'
    + type + '"' + (allCards.some(card => card.type === type && levelMatches(card, model.level)) ? '' : ' disabled')
    + '>' + formatMark + escape(label) + '</button>').join('');
  const resumable = pending.map(session => {
    const id = 'data-id="' + escape(session.id) + '"';
    const label = sessionLine(session);
    return '<section class="resume-card"><div><h2>продолжить</h2><p>' + escape(label) + '</p></div>'
      + '<div class="resume-controls">' + iconButton('продолжить: ' + label, 'resume', 'play-icon', id)
      + iconButton('закончить: ' + label, 'close-session', 'close-icon', id) + '</div></section>';
  }).join('');
  return '<section class="hero"><div class="hero-copy"><p class="level-mark">' + escape(levelName(model.level)) + '</p>'
    + '<h1 lang="es">poco a poco,<br>pero cada día</h1>'
    + '</div><section class="daily-card"><div><h2>стопка на сегодня</h2><p>'
    + (inProgress ? 'в очереди: ' + inProgress.queue.length
      : today.entries.length ? (today.extra ? 'карточек в случайной стопке: ' : 'карточек в стопке: ') + today.entries.length
        : 'карточек для выбранного уровня пока нет')
    + '</p></div>' + actions(button(inProgress ? 'продолжить' : today.extra && today.entries.length ? 'перемешать и начать' : 'начать',
      'daily', 'primary', inProgress || today.entries.length ? '' : 'disabled')
      + button('изменить', 'builder'))
    + (levels.length > 1 ? levelSelect() : '') + '</section></section>'
    + '<section class="format-picker" aria-label="категории">' + formats + '</section>'
    + (resumable ? '<div class="resume-grid">' + resumable + '</div>' : '');
}

function matches() {
  return filterCards(allCards, { ...model.filters, level: model.level }, lemmas);
}

const isVerb = id => lemmas.get(id)?.groups.includes('verb');
const lemmaLabel = lemma => lemma.es + ' — ' + lemma.ru;

function wordFrequency() {
  const frequency = new Map();
  for (const card of allCards.filter(card => levelMatches(card, model.level))) {
    for (const id of new Set(card.words.map(use => use.id))) frequency.set(id, (frequency.get(id) ?? 0) + 1);
  }
  return frequency;
}

function wordOptions() {
  const frequency = wordFrequency();
  const chosen = model.filters.words;
  const searching = Boolean(model.query.trim());
  const available = allLemmas.filter(lemma => frequency.has(lemma.id) && !chosen.includes(lemma.id)
    && (!searching || lemmaMatches(lemma, model.query)));
  if (!searching) available.sort((a, b) => frequency.get(b.id) - frequency.get(a.id));
  const choices = available.slice(0, searching ? WORD_RESULT_LIMIT : WORD_SUGGESTION_LIMIT)
    .map(lemma => button('+ ' + lemmaLabel(lemma), 'add-word', 'word-option', 'data-id="' + escape(lemma.id)
      + '" aria-label="' + escape('добавить ' + lemmaLabel(lemma)) + '"')).join('');
  const selected = chosen.filter(id => !isVerb(id)).map(id => lemmas.get(id)).filter(Boolean)
    .map(lemma => button(lemmaLabel(lemma) + ' ×', 'remove-word', 'word-option selected-word', 'data-id="' + escape(lemma.id)
      + '" aria-label="' + escape('убрать ' + lemmaLabel(lemma)) + '"')).join('');
  return (selected ? '<div class="word-list" role="group" aria-label="выбранные слова">' + selected + '</div>' : '')
    + (choices ? '<p class="word-caption">' + (searching ? 'совпадения' : 'частые слова') + '</p>'
      + '<div class="word-list">' + choices + '</div>' : searching ? '<p class="word-caption">других совпадений нет</p>' : '')
    + (searching && available.length > WORD_RESULT_LIMIT ? '<p class="word-caption">уточните запрос, чтобы увидеть остальные слова</p>' : '');
}

function updateVerbTrigger() {
  const count = model.filters.words.filter(isVerb).length;
  root.querySelector('#verb-count').textContent = count ? 'выбрано глаголов: ' + count : '';
  const trigger = root.querySelector('[data-action="pick-verbs"]');
  trigger.textContent = count ? 'изменить' : 'выбрать глаголы';
  trigger.setAttribute('aria-label', count ? 'изменить выбранные глаголы' : 'выбрать глаголы');
}

function updateVerbOptions() {
  const query = root.querySelector('#verb-query').value;
  const frequency = wordFrequency();
  const verbs = allLemmas.filter(lemma => isVerb(lemma.id)
    && (frequency.has(lemma.id) || model.verbDraft.has(lemma.id)) && lemmaMatches(lemma, query))
    .sort((a, b) => a.es.localeCompare(b.es, 'es'));
  const frequent = query.trim() ? [] : [...verbs].sort((a, b) => (frequency.get(b.id) ?? 0) - (frequency.get(a.id) ?? 0))
    .slice(0, VERB_SUGGESTION_LIMIT);
  const frequentIds = new Set(frequent.map(lemma => lemma.id));
  const choices = entries => entries.map(lemma => '<label class="choice"><input type="checkbox" data-verb value="'
    + escape(lemma.id) + '"' + (model.verbDraft.has(lemma.id) ? ' checked' : '')
    + '><span><span lang="es">' + escape(lemma.es) + '</span> — ' + escape(lemma.ru) + '</span></label>').join('');
  root.querySelector('#verb-options').innerHTML = (frequent.length ? '<h3>частые глаголы</h3>' + choices(frequent)
    + '<h3>остальные глаголы</h3>' : '') + choices(verbs.filter(lemma => !frequentIds.has(lemma.id)))
    + (verbs.length ? '' : '<p>совпадений нет</p>');
}

function updateWordOptions() {
  root.querySelector('#word-options').innerHTML = wordOptions();
  updateVerbTrigger();
}

function changeWords(words, focus = '#query') {
  model.filters.words = words;
  updateWordOptions();
  updateMatches();
  root.querySelector(focus).focus({ preventScroll: true });
}

function updateMatches() {
  const count = matches().length;
  document.querySelector('#matches').textContent = !count ? 'совпадений нет, снимите один из фильтров'
    : 'совпадений: ' + count + ' · в стопке: ' + Math.min(count, model.size);
  const start = document.querySelector('#start');
  start.disabled = count === 0;
  const types = model.filters.types;
  const selectedTypes = Object.keys(TYPES).filter(type => types.includes(type));
  const selection = selectedTypes.join(' ');
  if (start.dataset.selection !== selection) {
    start.dataset.selection = selection;
    start.dataset.format = selectedTypes[Math.floor(Math.random() * selectedTypes.length)] ?? '';
  }
  const colors = selectedTypes.map(type => 'var(--focus-' + type + ')');
  const contour = colors.length > 1 ? 'linear-gradient(115deg, ' + colors.join(', ') + ')'
    : 'linear-gradient(' + (colors[0] ?? 'var(--graphite)') + ' 0 0)';
  root.querySelector('.builder-panel').style.setProperty('--field-contour', contour);
  root.querySelector('[data-action="clear-words"]').disabled = model.filters.words.length === 0;
  document.querySelector('#direction').disabled = types.length > 0 && !types.includes('sentence');
  root.querySelectorAll('input[data-master]').forEach(control => {
    const group = control.dataset.master;
    const options = groupOptions(group);
    const chosen = model.filters[group];
    control.checked = options.length ? options.every(id => chosen.includes(id)) : chosen.length > 0;
    control.indeterminate = !control.checked && chosen.length > 0;
    control.disabled = !options.length && !chosen.length;
  });
}

function builder() {
  return '<div class="narrow">' + heading('собрать стопку')
    + '<section class="panel builder-panel"><div class="builder-settings">' + levelSelect()
      + select('size', 'размер стопки', Object.fromEntries(STACK_SIZES.map(size => [size, size])), model.size)
      + select('direction', 'перевод предложений', { 'es-ru': 'ES → RU', 'ru-es': 'RU → ES' }, model.direction) + '</div>'
      + '<section class="format-group"><h2 id="formats-heading">категории</h2><fieldset aria-labelledby="formats-heading">'
      + allCheck('types', 'категории', 'все категории') + checks('types', TYPES) + '</fieldset></section>'
      + '<div class="filter-disclosures">'
      + filterDisclosure('темы', 'topics', checks('topics', TOPICS))
      + filterDisclosure('группы слов', 'groups', checks('groups', GROUPS))
      + filterDisclosure('лица глаголов', 'people', checks('people', PERSONS))
      + '<details class="word-filter"><summary>конкретные слова</summary>'
      + '<label class="block">найти слово или форму<input type="search" id="query" value="'
      + escape(model.query) + '" placeholder="например, vivís или писать"></label>'
      + actions('<span id="verb-count"></span>' + button('выбрать глаголы', 'pick-verbs', 'word-option', 'aria-haspopup="dialog"'))
      + '<div id="word-options">' + wordOptions() + '</div>'
      + button('очистить', 'clear-words', 'word-option clear-words') + '</details></div>'
      + '<p id="matches" aria-live="polite"></p>'
      + actions(button('начать', 'start', 'primary', 'id="start"') + button('сбросить фильтры', 'reset'))
    + '</section><dialog id="verb-picker" class="panel verb-picker" aria-labelledby="verb-heading">'
    + '<h2 id="verb-heading">выбрать глаголы</h2>'
    + '<label class="block">найти глагол, форму или перевод<input type="search" id="verb-query" autofocus></label>'
    + '<div id="verb-options" class="verb-options"></div>'
    + actions(button('добавить', 'apply-verbs', 'primary') + button('отмена', 'cancel-verbs')) + '</dialog></div>';
}

const hint = (label, action, isOpen, attributes = '') => button(isOpen ? 'скрыть ' + label[1] : label[0],
  action, 'secondary', 'aria-expanded="' + isOpen + '" ' + attributes);
const reveal = content => '<div class="reveal">' + textBlock(content) + '</div>';

function exampleHint(index, kind, label) {
  const action = 'example-' + kind;
  const isOpen = model.exampleHints.has(action + ':' + index);
  const ariaLabel = (isOpen ? 'скрыть ' + label[1] : label[0]) + ', пример ' + (index + 1);
  return hint(label, action, isOpen, 'data-example="' + index + '" aria-label="' + escape(ariaLabel) + '"');
}

function wordAnswer(card) {
  const translations = card.ru.split(/[,;]\s*(?![^()]*\))/).map(value => value.trim()).filter(Boolean);
  return (translations.length === 1 ? textBlock(translations[0], 'ru', 'prompt')
    : '<ul class="word-translations">' + translations.map(value => '<li>' + escape(value) + '</li>').join('') + '</ul>')
    + (card.examples.length ? '<h3>примеры в предложениях</h3><ul class="word-examples">'
      + card.examples.map((example, index) => '<li>' + textBlock(example.es, 'es')
        + actions(exampleHint(index, 'reading', ['как читается', 'чтение'])
          + exampleHint(index, 'translation', ['показать перевод', 'перевод']))
        + (model.exampleHints.has('example-reading:' + index) ? reveal(example.reading) : '')
        + (model.exampleHints.has('example-translation:' + index) ? reveal(example.ru) : '') + '</li>').join('')
      + '</ul>' : '');
}

function trainer() {
  const session = active();
  const entry = current(session);
  const card = cards.get(entry?.cardId);
  if (!card) return heading('стопка недоступна') + panel('<p>карточки этой стопки доступны в другой сборке или колоде</p>' + button('на главную', 'home'));
  const sentence = card.type === 'sentence';
  const word = card.type === 'word';
  const reverse = sentence && entry.direction === 'ru-es';
  const index = session.queue[0];
  const repeated = Boolean(session.totals.again) && Object.values(data().events)
    .some(event => event.kind === 'again' && event.key === card.id + '|' + entry.direction);
  const prompt = textBlock(reverse ? card.ru : card.es, reverse ? 'ru' : 'es', 'prompt');
  const variants = reverse || !sentence ? card.variants ?? [] : [];
  const answer = sentence ? { es: card.es, ru: card.ru, reading: card.reading } : card.answer;
  const unfoldLabel = reverse ? 'показать по-испански' : RESPONSE_LABELS[card.type];
  const hasTranslationHint = !sentence && !word;
  const showOriginal = sentence && !reverse;
  const translationLabel = card.type === 'dialogue' ? 'перевод фразы' : 'перевод текста';
  const joke = card.type === 'joke';
  const answerTranslationLabel = joke ? 'перевод концовки' : 'перевод ответа';
  const answerHtml = !model.answer ? '' : '<section class="answer" id="answer-content" tabindex="-1" aria-label="раскрытая часть карточки">'
    + (word ? wordAnswer(card) : textBlock(showOriginal ? answer.ru : answer.es, showOriginal ? 'ru' : 'es', 'prompt')
    + (!showOriginal ? actions(hint(['как читается ответ', 'чтение ответа'], 'answer-reading', model.answerReading)
      + (hasTranslationHint ? hint(['показать ' + answerTranslationLabel, answerTranslationLabel], 'answer-translation', model.answerTranslation) : '')) : '')
    + (model.answerReading ? reveal(answer.reading) : '')
    + (model.answerTranslation ? reveal(joke ? answer.ru.split('\n').slice(card.ru.split('\n').length).join('\n') : answer.ru)
      + (card.explanation ? textBlock(card.explanation) : '') : '')
    + (variants.length ? '<details><summary>ещё варианты</summary><ul class="answer-variants">'
      + variants.map(variant => '<li>' + textBlock(variant.es, 'es') + '<details><summary>как читается</summary>'
        + textBlock(variant.reading) + '</details></li>').join('') + '</ul></details>' : '')
    + (showOriginal ? '<details><summary>показать оригинал</summary>' + textBlock(card.es, 'es') + '</details>' : ''))
    + actions(button('ещё раз', 'again') + button('зачесть', 'remembered', 'primary') + button('дальше', 'skipped'))
    + '</section>';
  return '<div class="session" data-format="' + card.type + '">'
    + heading('тренировка', '<p class="meta card-meta">' + formatMark + escape(TYPES[card.type]) + ' · карточка ' + (index + 1) + ' из ' + session.entries.length
      + (word ? '' : ' · ' + TOPICS[card.topic].toLowerCase()) + (sentence ? ' · ' + (reverse ? 'RU → ES' : 'ES → RU') : '')
      + (repeated ? ' · повторение' : '') + '</p>')
    + '<progress class="track" aria-label="завершено карточек" max="' + session.entries.length + '" value="' + (session.entries.length - session.queue.length) + '"></progress>'
    + panel('<div class="card-controls">' + iconButton('поставить на паузу', 'home', 'pause-icon')
      + iconButton('закончить стопку', 'finish', 'close-icon') + '</div>'
      + (reverse && card.reverseNote ? textBlock(card.reverseNote) : '') + prompt
      + (!reverse ? actions(hint(['как читается', 'чтение'], 'reading', model.reading)
        + (hasTranslationHint ? hint(['показать ' + translationLabel, translationLabel], 'translation', model.translation) : '')) : '')
      + (model.reading ? reveal(card.reading) : '')
      + (hasTranslationHint && model.translation ? reveal(card.ru) : '')
      + (!model.answer ? actions(button(unfoldLabel, 'answer', 'outline-accent')) : answerHtml))
    + '</div>';
}

function result() {
  const { totals, queue } = model.result;
  return '<div class="narrow">' + heading('итог стопки')
    + panel('<p>зачтено: ' + totals.remembered + ' · ещё раз: ' + totals.again
      + ' · без оценки: ' + totals.skipped + ' · осталось в очереди: ' + queue.length + '</p>'
      + actions(button('к учёбе', 'home', 'primary') + button('прогресс', 'progress'))) + '</div>';
}

function progress() {
  const { seen, ratings } = eventStats(data().events);
  const day = localDay();
  const progressForLevel = levels.map(level => '<h2>' + level + '</h2><dl class="stats">'
    + Object.entries(TYPES).map(([type, label]) => {
      const set = allCards.filter(card => card.level === level && card.type === type);
      const es = set.filter(card => isDue(ratings.get(card.id + '|es-ru'), day)).length;
      const ru = set.filter(card => isDue(ratings.get(card.id + '|ru-es'), day)).length;
      const due = set.filter(card => ['es-ru', 'ru-es'].some(dir => isDue(ratings.get(card.id + '|' + dir), day))).length;
      const credited = set.filter(card => ['es-ru', 'ru-es'].some(dir => ratings.get(card.id + '|' + dir)?.kind === 'remembered')).length;
      return '<div data-format="' + type + '"><dt>' + formatMark + label + '</dt><dd>просмотрено: ' + set.filter(card => seen.has(card.id)).length
        + ' · зачтено: ' + credited + ' · пора повторить: ' + due
        + (type === 'sentence' ? '<br><small>повторы по направлениям · ES → RU: ' + es + ' · RU → ES: ' + ru + '</small>' : '') + '</dd></div>';
    }).join('') + '</dl>').join('');
  const pending = model.incoming;
  const vocabularyRows = [...vocabulary].map(([level, { words, expressions }]) =>
    '<div><dt>' + escape(level) + '</dt><dd>слов и составных названий: ' + words
    + ' · устойчивых выражений: ' + expressions + '</dd></div>').join('');
  return '<div class="narrow">' + heading('прогресс')
    + panel('<h2>словарь колоды</h2><dl class="stats">' + vocabularyRows + '</dl>'
      + '<p>например, hablar и все его формы считаются одной записью. повторения слова в карточках не увеличивают счётчик. в счётчик входят записи из справки «слова и формы»</p>')
    + panel(progressForLevel)
    + panel('<h2>резервная копия</h2><p>оценки и стопки хранятся в этом браузере. скачайте файл, чтобы перенести их на другое устройство или восстановить после очистки браузера</p>'
      + actions(button('скачать резервную копию', 'export', 'primary'))
      + (model.store.blocked ? '' : '<label class="block import-field">выбрать файл для объединения<input type="file" id="import-file" accept=".json,application/json"></label>')
      + (pending ? '<div class="reveal"><p>новых отметок: ' + pending.events + ' · незавершённых стопок после объединения: ' + pending.sessions + '</p>'
        + actions(button('подтвердить объединение', 'import', 'primary') + button('отмена', 'cancel-import')) + '</div>' : ''))
    + '</div>';
}

function about() {
  const versions = STABLE_RELEASES.length > 1 ? '<ul>' + STABLE_RELEASES.map(release =>
    '<li><a href="' + escape(release.url) + '">' + escape(release.version) + '</a></li>').join('') + '</ul>'
    : '<p>выбор сборки появится, когда будут доступны две стабильные версии</p>';
  const entries = allLemmas.map(lemma => {
    const example = allCards.find(card => card.type === 'sentence' && card.words.some(word => word.id === lemma.id))
      ?? allCards.find(card => card.words.some(word => word.id === lemma.id));
    return '<details><summary><span lang="es">' + escape(lemma.es) + '</span> · ' + escape(lemma.ru) + (lemma.gender ? ' (' + lemma.gender + ')' : '') + '</summary>'
      + '<details><summary>как читается</summary>' + textBlock(lemma.reading) + '</details>'
      + (lemma.usage ? textBlock(lemma.usage) : '')
      + (lemma.forms ? '<dl class="stats">' + Object.entries(lemma.forms).map(([person, form]) =>
        '<div><dt lang="es">' + PERSONS[person] + '</dt><dd><span lang="es">' + escape(form.es) + '</span>'
        + '<details><summary>как читается</summary>' + textBlock(form.reading) + '</details></dd></div>').join('') + '</dl>' : '')
      + (example ? textBlock(example.es, 'es') + textBlock(example.ru)
        + '<details><summary>как читается пример</summary>' + textBlock(example.reading) + '</details>' : '') + '</details>';
  }).join('');
  return '<div class="narrow">' + heading('о приложении')
    + panel('<h2>версии</h2><p>сборка ' + APP_VERSION + ' · схема прогресса ' + SCHEMA + '</p>'
      + PACKS.map(pack => '<p>колода ' + escape(pack.level) + ' · ' + escape(pack.version)
        + ' · ' + (pack.cards.length + pack.lemmas.length) + ' карточек</p>').join('')
      + (RELEASE_CHANNEL === 'pilot' ? '<p>пилотная учебная выборка для личного теста. редакторская проверка для полного релиза продолжается</p>' : '') + versions)
    + panel('<h2>разговорная практика</h2>' + Object.entries(SPEAKING).map(([topic, task]) =>
      '<details><summary>' + TOPICS[topic].toLowerCase() + '</summary>' + textBlock(task) + '</details>').join(''))
    + panel('<h2>слова и формы</h2><p>θ обозначает межзубный звук, рр — усиленное испанское r. русская запись приблизительна</p>' + entries)
    + '</div>';
}

const views = { home, builder, trainer, result, progress, about };
function render() {
  root.classList.toggle('home-page', model.view === 'home');
  document.querySelectorAll('nav button').forEach(item => {
    const view = item.dataset.action === 'train' ? 'trainer' : item.dataset.go;
    if (view === model.view) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  const blocked = model.store.blocked ? '<p class="notice">' + escape(model.store.blocked)
    + ' используйте сборку, в которой сохранён прогресс. исходный файл можно скачать в разделе «прогресс»</p>' : '';
  root.innerHTML = blocked + views[model.view]();
  if (model.view === 'builder') {
    updateVerbTrigger();
    updateMatches();
  }
}

function begin(entries, day = null, newIds = []) {
  if (!entries.length) return;
  const session = newSession(mixEntries(entries), day, newIds);
  const next = structuredClone(data());
  next.sessions[session.id] = session;
  save(next);
  model.sessionId = session.id;
  resetHints();
  navigate('trainer');
}

function resume(id) {
  model.sessionId = id;
  resetHints();
  navigate('trainer');
}

function openDaily() {
  const day = localDay();
  const session = dailySession(day);
  if (session) {
    resume(session.id);
    return;
  }
  const stack = dailyPractice(allCards, data(), model.level, day);
  if (stack.entries.length) begin(stack.entries, day, stack.newIds);
  else navigate('builder');
}

function groupOptions(group) {
  return Object.keys(FILTER_OPTIONS[group]);
}

function setGroup(group, selectAll) {
  model.filters[group] = selectAll ? [...new Set([...model.filters[group], ...groupOptions(group)])] : [];
  root.querySelectorAll('input[data-group="' + group + '"]').forEach(input => {
    input.checked = model.filters[group].includes(input.value);
  });
}

function startCustomStack(candidates, words = []) {
  begin(customStack(candidates, words, model.size)
    .map(card => ({ card, direction: card.type === 'sentence' ? model.direction : 'es-ru' })));
}

function rate(action) {
  const session = active();
  const entry = current(session);
  const card = cards.get(entry.cardId);
  const next = structuredClone(data());
  if (action === 'again' || action === 'remembered') addEvent(next, card, entry.direction, action);
  const updated = advance(session, action);
  delete next.sessions[session.id];
  next.sessions[updated.id] = updated;
  save(next);
  model.sessionId = updated.id;
  resetHints();
  if (updated.finished) {
    model.result = updated;
    navigate('result');
  } else navigate('trainer');
}

function download() {
  if (model.store.blocked && model.store.raw === null) {
    alertUser('в браузере нет доступной исходной копии');
    return;
  }
  const bytes = model.store.blocked ? model.store.raw : JSON.stringify(data(), null, 2);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'spanish-progress-' + localDay() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  alertUser('резервный файл подготовлен');
}

const handlers = {
  home: () => navigate('home'),
  builder: () => navigate('builder'),
  progress: () => navigate('progress'),
  daily: openDaily,
  train: () => {
    const session = active()?.finished === false ? active() : openSessions()[0];
    if (session) resume(session.id);
    else openDaily();
  },
  start: () => startCustomStack(matches(), model.filters.words),
  'add-word': control => changeWords([...model.filters.words, control.dataset.id]),
  'remove-word': control => changeWords(model.filters.words.filter(id => id !== control.dataset.id)),
  'clear-words': () => changeWords([]),
  'pick-verbs': () => {
    model.verbDraft = new Set(model.filters.words.filter(isVerb));
    root.querySelector('#verb-query').value = '';
    updateVerbOptions();
    root.querySelector('#verb-options').scrollTop = 0;
    root.querySelector('#verb-picker').showModal();
  },
  'apply-verbs': () => {
    root.querySelector('#verb-picker').close();
    changeWords([...model.filters.words.filter(id => !isVerb(id)), ...model.verbDraft], '[data-action="pick-verbs"]');
  },
  'cancel-verbs': () => root.querySelector('#verb-picker').close(),
  'start-format': control => {
    const type = control.dataset.format;
    startCustomStack(allCards.filter(card => card.type === type && levelMatches(card, model.level)));
  },
  reset: () => {
    for (const key of Object.keys(model.filters)) model.filters[key] = [];
    model.query = '';
    navigate('builder');
  },
  resume: control => resume(control.dataset.id),
  'close-session': control => {
    const id = control.dataset.id;
    const session = data().sessions[id];
    if (session && !session.finished) {
      const next = structuredClone(data());
      const finished = advance(session, 'finish');
      delete next.sessions[id];
      next.sessions[finished.id] = finished;
      save(next);
    }
    if (model.sessionId === id) model.sessionId = null;
    navigate('home');
  },
  answer: () => {
    const entry = current(active());
    const next = structuredClone(data());
    addEvent(next, cards.get(entry.cardId), entry.direction, 'view');
    save(next);
    model.answer = true;
    render();
    document.querySelector('#answer-content')?.focus();
  },
  again: () => rate('again'),
  remembered: () => rate('remembered'),
  skipped: () => rate('skipped'),
  finish: () => rate('finish'),
  export: download,
  'cancel-import': () => { model.incoming = null; navigate('progress'); },
  import: () => {
    try {
      const existing = openProgress(storage);
      if (existing.blocked) throw new Error(existing.blocked);
      const merged = mergeProgress(existing.data, model.incoming.data);
      model.store.data = saveProgress(storage, merged);
      alertUser('прогресс объединён');
    } catch (error) {
      alertUser(error.message);
    }
    model.incoming = null;
    navigate('progress');
  },
};

document.addEventListener('click', event => {
  const control = event.target.closest('button');
  if (!control) return;
  if (control.dataset.go) {
    navigate(control.dataset.go);
    return;
  }
  const action = control.dataset.action;
  const hintKey = {
    reading: 'reading', translation: 'translation', 'answer-reading': 'answerReading', 'answer-translation': 'answerTranslation',
  }[action];
  if (hintKey) {
    model[hintKey] = !model[hintKey];
    render();
    root.querySelector('[data-action="' + action + '"]')?.focus({ preventScroll: true });
  } else if (action === 'example-reading' || action === 'example-translation') {
    const index = Number(control.dataset.example);
    const key = action + ':' + index;
    if (!model.exampleHints.delete(key)) model.exampleHints.add(key);
    render();
    root.querySelector('[data-action="' + action + '"][data-example="' + index + '"]')?.focus({ preventScroll: true });
  } else handlers[action]?.(control);
});

root.addEventListener('input', event => {
  if (event.target.id === 'verb-query') {
    updateVerbOptions();
    root.querySelector('#verb-options').scrollTop = 0;
    return;
  }
  if (event.target.id !== 'query') return;
  model.query = event.target.value;
  updateWordOptions();
  updateMatches();
});

root.addEventListener('change', async event => {
  const control = event.target;
  if (control.hasAttribute('data-verb')) {
    if (control.checked) model.verbDraft.add(control.value);
    else model.verbDraft.delete(control.value);
    return;
  }
  const group = control.dataset.group;
  if (group) {
    model.filters[group] = control.checked ? [...model.filters[group], control.value] : model.filters[group].filter(value => value !== control.value);
  } else if (control.dataset.master) {
    setGroup(control.dataset.master, control.checked);
  } else if (control.id === 'level') {
    model.level = control.value;
    if (model.view === 'builder') updateWordOptions();
    else render();
  } else if (control.id === 'size') model.size = Number(control.value);
  else if (control.id === 'direction') model.direction = control.value;
  else if (control.id === 'import-file') {
    const file = control.files[0];
    model.incoming = null;
    if (file) {
      try {
        if (file.size > 10 * 1024 * 1024) throw new Error('Файл превышает 10 МБ.');
        const incoming = parseProgress(await file.text());
        const merged = mergeProgress(data(), incoming);
        model.incoming = {
          data: incoming, events: Object.keys(merged.events).length - Object.keys(data().events).length,
          sessions: Object.values(merged.sessions).filter(session => !session.finished).length,
        };
        alertUser('проверьте результат перед объединением');
      } catch (error) { alertUser('импорт отменён. ' + error.message); }
    }
    if (model.view === 'progress') navigate('progress');
  }
  if (model.view === 'builder') updateMatches();
});
window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  model.store = openProgress(storage);
  if (model.view === 'trainer' && !active()) {
    resetHints();
    navigate('home');
    alertUser('стопка обновилась в другой вкладке');
  } else if (model.view !== 'builder') render();
});

render();
