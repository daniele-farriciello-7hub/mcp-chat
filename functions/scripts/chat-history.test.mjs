/**
 * Tests the past conversation the chat hands to the model (src/features/chat): `toModelHistory` must always give a
 * history that strictly alternates user / model, opens on a question and ends on a reply — Gemini refuses
 * anything else ("Content with role 'user' can't follow 'user'"), which is what kept an operator from using the
 * chat for a whole day after three questions whose turn never ended — and `markInterrupted` flags the restored
 * questions that never got a reply. Run: npm test.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSrcAlias } from './support/src-alias.mjs';

registerSrcAlias();
const src = file => new URL(`../../src/${file}`, import.meta.url).href;

const { toModelHistory } = await import(src('features/chat/systemPrompt.js'));
const { markInterrupted } = await import(src('features/chat/interruptedQuestions.js'));

const user = (text, extra = {}) => ({ id: `u-${text}`, role: 'user', text, ...extra });
const reply = (text, extra = {}) => ({ id: `a-${text}`, role: 'assistant', text, ...extra });
const activity = id => ({ id, role: 'activity', kind: 'data', outcome: 'done' });
const summary = history => history.map(entry => `${entry.role}:${entry.parts[0].text}`);

test('a normal conversation goes through unchanged', () => {
  const history = toModelHistory([user('q1'), reply('r1'), user('q2'), reply('r2')]);
  assert.deepEqual(summary(history), ['user:q1', 'model:r1', 'user:q2', 'model:r2']);
  assert.deepEqual(history[0], { role: 'user', parts: [{ text: 'q1' }] });
});

test('questions in a row keep only the one that was answered', () => {
  const history = toModelHistory([user('q1'), user('q2'), reply('r2'), user('q3'), reply('r3')]);
  assert.deepEqual(summary(history), ['user:q2', 'model:r2', 'user:q3', 'model:r3']);
});

test('the incident: unanswered questions the flag does not mark, then failures', () => {
  // three questions that never ended, then a fourth that failed at once and stored its error line
  const history = toModelHistory([
    user('q1'),
    user('q2'),
    user('q3'),
    user('q4'),
    reply('Qualcosa non ha funzionato nel rispondere.'),
    user('q5'),
    reply('ok')
  ]);
  assert.deepEqual(summary(history), [
    'user:q4',
    'model:Qualcosa non ha funzionato nel rispondere.',
    'user:q5',
    'model:ok'
  ]);
});

test('a question without a reply at the end is dropped', () => {
  assert.deepEqual(summary(toModelHistory([user('q1'), reply('r1'), user('q2')])), ['user:q1', 'model:r1']);
  assert.deepEqual(toModelHistory([user('q1')]), []);
  assert.deepEqual(summary(toModelHistory([user('q1'), reply('r1'), user('q2'), user('q3')])), [
    'user:q1',
    'model:r1'
  ]);
});

test('replies before the first question are dropped', () => {
  const history = toModelHistory([reply('r0'), reply('r0b'), user('q1'), reply('r1')]);
  assert.deepEqual(summary(history), ['user:q1', 'model:r1']);
  assert.deepEqual(toModelHistory([reply('r0')]), []);
});

test('replies in a row become one', () => {
  const history = toModelHistory([user('q1'), reply('r1'), reply('r1b'), user('q2'), reply('r2')]);
  assert.deepEqual(summary(history), ['user:q1', 'model:r1\n\nr1b', 'user:q2', 'model:r2']);
});

test('messages flagged unanswered, activity rows, notices and empty texts are left out', () => {
  const history = toModelHistory([
    user('q1', { unanswered: true }),
    { id: 'n1', role: 'notice', text: 'Risposta interrotta' },
    user('q2'),
    activity('t1:read-0-0'),
    reply('   '),
    reply('r2'),
    user(''),
    user('q3'),
    reply('r3')
  ]);
  assert.deepEqual(summary(history), ['user:q2', 'model:r2', 'user:q3', 'model:r3']);
});

test('nothing at all gives an empty history', () => {
  assert.deepEqual(toModelHistory(), []);
  assert.deepEqual(toModelHistory([]), []);
  assert.deepEqual(toModelHistory([activity('x'), { role: 'notice', text: 'x' }]), []);
});

test('whatever the mix, the history alternates, opens on a user and ends on a model', () => {
  const kinds = [user, reply];
  for (let seed = 0; seed < 300; seed++) {
    const messages = Array.from({ length: seed % 9 }, (_, i) =>
      kinds[((seed >> i) ^ ((seed * 7) >> (i + 1))) & 1](`m${i}`)
    );
    const history = toModelHistory(messages);
    history.forEach((entry, i) => assert.equal(entry.role, i % 2 === 0 ? 'user' : 'model', `seed ${seed}`));
    if (history.length) assert.equal(history.at(-1).role, 'model', `seed ${seed}`);
  }
});

// ── markInterrupted ──────────────────────────────────────────────────────────

const idSource = () => {
  let n = 0;
  return () => `note${++n}`;
};

test('markInterrupted flags every restored question that has no reply, with a note after it', () => {
  const marked = markInterrupted(
    [user('q1'), user('q2'), user('q3'), activity('c'), reply('r3'), user('q4'), reply('r4'), user('q5')],
    idSource()
  );
  assert.deepEqual(
    marked.map(m => `${m.role}:${m.text ?? m.id}${m.unanswered ? '*' : ''}`),
    [
      'user:q1*',
      'notice:Risposta interrotta: questa domanda è rimasta senza risposta.',
      'user:q2*',
      'notice:Risposta interrotta: questa domanda è rimasta senza risposta.',
      'user:q3',
      'activity:c',
      'assistant:r3',
      'user:q4',
      'assistant:r4',
      'user:q5*',
      'notice:Risposta interrotta: questa domanda è rimasta senza risposta.'
    ]
  );
  assert.deepEqual(
    marked.filter(m => m.role === 'notice').map(m => m.id),
    ['note1', 'note2', 'note3']
  );
});

test('markInterrupted leaves a complete conversation alone', () => {
  const messages = [user('q1'), activity('c'), reply('r1'), user('q2'), reply('r2')];
  assert.deepEqual(markInterrupted(messages, idSource()), messages);
  assert.deepEqual(markInterrupted([], idSource()), []);
});

test('a restored conversation with flagged questions gives the model a valid history', () => {
  const restored = markInterrupted(
    [user('q1'), user('q2'), user('q3'), reply('ok3'), user('q4')],
    idSource()
  );
  assert.deepEqual(summary(toModelHistory(restored)), ['user:q3', 'model:ok3']);
});
