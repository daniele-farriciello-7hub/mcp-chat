const INTERRUPTED_NOTICE = 'Risposta interrotta: questa domanda è rimasta senza risposta.';

/**
 * A restored conversation with questions that never got a reply (closed tab, crash — a turn is only
 * stored when it ends): each stays visible with a note, but is marked `unanswered` and kept out of
 * what the model sees — a history with two questions in a row is not something the model should have
 * to make sense of. A question has its reply when an assistant message comes before the next
 * question (activity rows in between belong to the same turn). `toModelHistory` enforces the
 * alternation on its own as well, so this is about the screen and the flag, not the only safeguard.
 *
 * `newId` makes the id of a note.
 */
export function markInterrupted(messages, newId) {
  const answered = new Set();
  let replied = false;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') replied = true;
    else if (messages[i].role === 'user') {
      if (replied) answered.add(messages[i].id);
      replied = false;
    }
  }
  return messages.flatMap(message =>
    message.role !== 'user' || answered.has(message.id)
      ? [message]
      : [
          { ...message, unanswered: true },
          { id: newId(), role: 'notice', text: INTERRUPTED_NOTICE }
        ]
  );
}
