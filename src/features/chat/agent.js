/**
 * Assistant replies from Gemini (Firebase AI Logic), streamed through callbacks:
 *
 *   onActivityStart(id, { label, detail })   started doing something visible (e.g. opening a document)
 *   onActivityEnd(id, { outcome, message })  that thing finished: 'done' | 'failed'
 *   onReplyStart()                           text is about to arrive
 *   onChunk(text)                            a piece of text
 *   onDone({ usage, model, durationMs,       end of the reply, with what history records
 *           firstTokenMs, error,
 *           errorDetail, fallbackFrom })
 *
 * `errorDetail` is the technical cause of a failed turn (for admins; the operator sees a sentence).
 * `fallbackFrom` is set when the turn left a rate-limited model: `model` is the one that took over.
 *
 * Besides talking, the assistant can open indexed documents (tools/readDocument.js), hand the operator
 * a file from the archive with a download button (tools/shareFile.js), query an enabled database
 * connection (tools/queryDatabase.js), and offer a CSV download of a table it put together from any
 * of the above (tools/exportExcel.js). The documents an admin set to "solo archivio" are not read by the
 * assistant and not in its prompt: it finds them with tools/searchArchive.js and hands them over with the
 * same share_file / offer_files; the same tool builds every listing (the latest N, a category), studied
 * documents included. When a request is ambiguous it shows clickable choices instead
 * of guessing: files to pick from (tools/offerFiles.js) or answers to pick from (tools/askOptions.js).
 * It cannot yet read or write customers and applications: the instructions make it say so instead of
 * promising.
 */
import { ThinkingLevel } from 'firebase/ai';
import { getModel } from '@/shared/firebase/ai';
import { isRateLimitError, isTransientError, withRetry } from '@/shared/retry';
import { getChatCatalog } from '@/features/documents/chatCatalog';
import { splitByMode } from '@/features/documents/archiveMode';
import { listingDefaultFilesOf } from '@/features/documents/listingLimits';
import { getChatSchema } from '@/features/database/chatSchema';
import { DEFAULT_SETTINGS } from '@/features/settings/defaultSettings';
import { fallbackModelFor } from '@/features/settings/models';
import { getSettings, trimHistory } from '@/features/settings/settingsStore';
import { describeErrorDetail, describeModelError } from './errors';
import { buildSystemInstruction, toModelHistory } from './systemPrompt';
import { READ_DOCUMENT_TOOL } from './tools/readDocument';
import { SHARE_FILE_TOOL } from './tools/shareFile';
import { OFFER_FILES_TOOL_NAME, offerFilesTool } from './tools/offerFiles';
import { searchArchiveTool } from './tools/searchArchive';
import { ASK_OPTIONS_TOOL, ASK_OPTIONS_TOOL_NAME } from './tools/askOptions';
import { QUERY_DATABASE_TOOL, QUERY_DATABASE_TOOL_NAME } from './tools/queryDatabase';
import { DESCRIBE_TABLE_TOOL, DESCRIBE_TABLE_TOOL_NAME } from './tools/describeTable';
import { EXPORT_EXCEL_TOOL } from './tools/exportExcel';
import { EXPORT_DATABASE_TOOL, EXPORT_DATABASE_TOOL_NAME } from './tools/exportDatabase';
import { showChartTool } from './tools/showChart';
import { chartLimits } from '@/features/charts/chartData';
import { runToolCalls } from './tools/runToolCalls';
import { hostToolDeclarations } from './tools/hostTools';

/**
 * Gemini 3 spends part of `maxOutputTokens` on internal reasoning before writing, and the setting
 * the admin sets is meant to cap the *reply*. Without this headroom the thinking eats the budget
 * and the answer stops mid-sentence (finishReason MAX_TOKENS) — seen in production with the Pro
 * model: 1152 tokens of thinking left 44 for the text. Only added when a ceiling is set at all.
 */
const THINKING_HEADROOM_TOKENS = 2000;

/**
 * Rate limits (429) come in bursts and clear within seconds, so a rate-limited call is retried for
 * longer than an overload: 5 tries, waiting 2 + 4 + 6 + 6 s at most (a little less, with jitter),
 * before the round is handed to the fallback model.
 */
const RATE_LIMIT_PATIENCE = { attempts: 5, maxDelayMs: 6000 };

// tools whose card ends the model's turn: the operator answers by clicking
const CLARIFICATION_TOOL_NAMES = new Set([OFFER_FILES_TOOL_NAME, ASK_OPTIONS_TOOL_NAME]);

const DATABASE_TOOL_NAMES = new Set([
  QUERY_DATABASE_TOOL_NAME,
  DESCRIBE_TABLE_TOOL_NAME,
  EXPORT_DATABASE_TOOL_NAME
]);

export async function streamAgentReply({
  text,
  context,
  history = [],
  isAdmin = false,
  onActivityStart,
  onActivityEnd,
  onReplyStart,
  onChunk,
  onDone
}) {
  let replyStarted = false;
  const startedAt = Date.now();
  let firstTokenMs = null;
  const emit = chunk => {
    if (!replyStarted) {
      onReplyStart();
      replyStarted = true;
      firstTokenMs = Date.now() - startedAt;
    }
    onChunk(chunk);
  };
  // summed over every round, tool rounds and the out-of-rounds one included: each one is billed
  const usage = { input: 0, output: 0, thinking: 0 };
  const addUsage = metadata => {
    usage.input += metadata?.promptTokenCount || 0;
    usage.output += metadata?.candidatesTokenCount || 0;
    usage.thinking += metadata?.thoughtsTokenCount || 0;
  };
  let usedModel = null;
  let fallbackFrom = null;
  let failed = false;
  let errorDetail;

  try {
    const settings = await getSettings();
    // best effort: an unreachable archive or database must not break the chat, only disable that tool
    const [catalog, schema] = await Promise.all([
      getChatCatalog().catch(() => []),
      getChatSchema().catch(() => [])
    ]);

    // combined into one Tool: Gemini expects every functionDeclarations array under a single tool.
    // export_excel rides along whenever there's at least one other data source to export from —
    // pointless (and not offered) on its own, since it never fetches anything itself.
    const hasDataSource = catalog.length > 0 || schema.length > 0;
    // `catalog` holds every indexed document. Only the studied ones can be read; every one can be handed
    // over. search_archive searches all of them, so it is there whenever there is any document: the
    // archive-only ones are found only with it (they are not in the system prompt), and every listing ("le
    // ultime 20 comunicazioni") is built with it, studied documents included
    const { studied } = splitByMode(catalog);
    // how many files a list shows when nobody asks for a number: the admin's, 1 to 50 (Modello IA → Uso dei documenti)
    const listingDefaultFiles = listingDefaultFilesOf(settings.listingDefaultFiles);
    const toolDeclarations = [
      ...(studied.length ? READ_DOCUMENT_TOOL.functionDeclarations : []),
      ...(catalog.length
        ? [
            ...SHARE_FILE_TOOL.functionDeclarations,
            ...offerFilesTool(listingDefaultFiles).functionDeclarations
          ]
        : []),
      ...(catalog.length
        ? searchArchiveTool(settings.documentCategories, listingDefaultFiles).functionDeclarations
        : []),
      ...(schema.length
        ? [
            ...QUERY_DATABASE_TOOL.functionDeclarations,
            ...DESCRIBE_TABLE_TOOL.functionDeclarations,
            ...EXPORT_DATABASE_TOOL.functionDeclarations
          ]
        : []),
      ...(hasDataSource
        ? [
            ...EXPORT_EXCEL_TOOL.functionDeclarations,
            ...showChartTool(chartLimits(settings.chartLimits)).functionDeclarations
          ]
        : []),
      // clarification needs no data source: a question can be ambiguous with nothing indexed at all
      ...ASK_OPTIONS_TOOL.functionDeclarations,
      // embedded in 7Hub: search customers / leads / practices and open pages, in the operator's session
      ...hostToolDeclarations(context, settings.hostToolsConfig)
    ];

    const buildModel = modelId =>
      getModel({
        model: modelId,
        systemInstruction: buildSystemInstruction({
          instructions: settings.instructions,
          instructionsAttachments: settings.instructionsAttachments,
          context,
          catalog,
          documentSelection: settings.documentSelectionInstructions,
          documentSelectionAttachments: settings.documentSelectionAttachments,
          documentCategories: settings.documentCategories,
          listingDefaultFiles,
          listingInstructions: settings.listingInstructions,
          schema,
          databaseInstructions: settings.databaseInstructions,
          databaseSelection: settings.databaseSelectionInstructions,
          databaseAttachments: settings.databaseAttachments,
          databaseSelectionAttachments: settings.databaseSelectionAttachments,
          hostToolsInstructions: settings.hostToolsInstructions,
          hostToolsAttachments: settings.hostToolsAttachments,
          hostToolsConfig: settings.hostToolsConfig,
          clarificationFrequency: settings.clarificationFrequency,
          clarificationInstructions: settings.clarificationInstructions
        }),
        generationConfig: {
          temperature: settings.temperature,
          // 0 means "no ceiling of ours": the field is left out and the model's own limit applies
          ...(settings.maxOutputTokens > 0
            ? { maxOutputTokens: settings.maxOutputTokens + THINKING_HEADROOM_TOKENS }
            : {}),
          // an unknown value would silently disable thinking, so fall back to the default
          thinkingConfig: {
            thinkingLevel:
              ThinkingLevel[settings.thinkingLevel] || ThinkingLevel[DEFAULT_SETTINGS.thinkingLevel]
          }
        },
        tools: toolDeclarations.length ? [{ functionDeclarations: toolDeclarations }] : undefined
      });
    // user/assistant only, before trimming: restored activity rows would otherwise eat the limit
    const modelHistory = toModelHistory(
      trimHistory(
        history.filter(m => m.role === 'user' || m.role === 'assistant'),
        settings.historyLimit
      )
    );
    let chat = buildModel(settings.chatModel).startChat({ history: modelHistory });
    usedModel = settings.chatModel;
    // set only when it differs from the chat model; see the switch inside the loop below
    const databaseModelId =
      schema.length && settings.databaseModel && settings.databaseModel !== settings.chatModel
        ? settings.databaseModel
        : null;
    let onDatabaseModel = false;

    // a 503/429 can surface either when opening the stream or while reading its chunks; retrying
    // the whole round is safe as long as no text has reached the user yet — once it has, a retry
    // would show a duplicated answer, so from there the failure just falls through to the catch
    const attemptRound = (message, { patient }) =>
      withRetry(
        async () => {
          const stream = await chat.sendMessageStream(message);
          // the usage arrives on the stream's last chunk; the aggregated response does not always
          // carry it over (seen as all zeros with Firebase AI Logic), so keep the last one seen
          let usageMetadata = null;
          for await (const chunk of stream.stream) {
            if (chunk.usageMetadata) usageMetadata = chunk.usageMetadata;
            const chunkText = chunk.text();
            if (chunkText) emit(chunkText);
          }
          const response = await stream.response;
          addUsage(response.usageMetadata || usageMetadata);
          return response;
        },
        {
          attempts: 3,
          rateLimit: patient ? RATE_LIMIT_PATIENCE : undefined,
          shouldRetry: error => !replyStarted && (isTransientError(error) || isRateLimitError(error))
        }
      );

    // One round on the current model. If it stays rate-limited after the retries and nothing has
    // reached the user, the turn moves — silently, once — to the fallback model: a new chat there
    // with everything the current one has seen so far (earlier rounds of this turn included), and
    // the same message sent again. From then on every round, and the database switch below, stays
    // on that model. `fallbackFrom` is what history shows for it.
    const streamRound = async message => {
      try {
        return await attemptRound(message, { patient: !fallbackFrom });
      } catch (error) {
        if (fallbackFrom || replyStarted || !isRateLimitError(error)) throw error;
        const fallbackId = fallbackModelFor(usedModel);
        let fallbackChat;
        try {
          fallbackChat = buildModel(fallbackId).startChat({ history: [...(await chat.getHistory())] });
        } catch {
          throw error; // the history cannot be carried over: report the rate limit, as before
        }
        console.warn(`[agent] ${usedModel} is rate-limited, continuing this turn on ${fallbackId}`);
        fallbackFrom = usedModel;
        usedModel = fallbackId;
        chat = fallbackChat;
        return attemptRound(message, { patient: false });
      }
    };

    const maxRounds = Math.max(1, settings.maxToolRounds || DEFAULT_SETTINGS.maxToolRounds);
    let outOfRounds = false;
    let choiceShown = false;
    // a list that search_archive showed itself (`list_title`): its card is on screen, but nothing waits for a pick
    let listShown = false;
    let message = text;
    for (let round = 0; round < maxRounds; round++) {
      let response = await streamRound(message);
      let calls = response.functionCalls();
      // The first model is about to touch the database: hand the turn to the database model instead.
      // Its call is dropped unrun and the same message goes to a fresh chat on the other model, so it
      // is that model — not this one — that writes the SQL, fixes it and answers. The original question
      // is what is replayed, even from a later round: a function response has no meaning in a chat
      // that never saw the call it answers. It only happens once per turn; every later round, the final answer included, stays on the database model.
      // Not after a fallback, though: a turn that had to leave a rate-limited model stays on the fallback.
      if (
        databaseModelId &&
        !onDatabaseModel &&
        !fallbackFrom &&
        calls?.some(call => DATABASE_TOOL_NAMES.has(call.name))
      ) {
        onDatabaseModel = true;
        chat = buildModel(databaseModelId).startChat({ history: modelHistory });
        usedModel = databaseModelId;
        response = await streamRound(text);
        calls = response.functionCalls();
      }
      if (response.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
        emit('\n\n[Risposta interrotta: ha superato la lunghezza massima impostata.]');
        break;
      }

      if (!calls?.length) break;
      message = await runToolCalls(calls, {
        catalog,
        categories: settings.documentCategories,
        listingDefaultFiles,
        schema,
        round,
        isAdmin,
        onActivityStart,
        onActivityEnd,
        maxQueryRows: settings.maxQueryRows || DEFAULT_SETTINGS.maxQueryRows,
        queryTimeoutSeconds: settings.queryTimeoutSeconds || DEFAULT_SETTINGS.queryTimeoutSeconds,
        chartLimits: chartLimits(settings.chartLimits)
      });
      choiceShown ||= message.some(
        part => CLARIFICATION_TOOL_NAMES.has(part.functionResponse.name) && part.functionResponse.response?.ok
      );
      listShown ||= message.some(part => part.functionResponse.response?.listed === true);

      // last round: the documents just read would go in the bin, so spend one more call asking for
      // the answer with what is on the table instead of throwing the work away
      if (round === maxRounds - 1) {
        outOfRounds = true;
        await streamRound(message);
      }
    }

    if (!replyStarted) {
      // the card is already on screen and says it all: a silent model after it is not a failure. A
      // line is still written, since a question with no reply would break the history sent next time
      emit(
        choiceShown
          ? 'Scegli una delle opzioni qui sopra.'
          : listShown
            ? 'Ecco l’elenco qui sopra.'
            : outOfRounds
              ? 'Ho provato ad aprire documenti o interrogare il database ma non sono arrivato a una risposta. Prova a chiedermi una cosa per volta.'
              : 'Non riesco a rispondere a questo. Prova a riformularlo.'
      );
    }
  } catch (error) {
    // the operator sees a readable sentence; the real cause stays in the console
    console.error('[agent] model request failed:', error);
    failed = true;
    errorDetail = describeErrorDetail(error);
    emit(describeModelError(error));
  }
  return onDone({
    usage,
    model: usedModel,
    durationMs: Date.now() - startedAt,
    firstTokenMs,
    error: failed,
    errorDetail,
    fallbackFrom
  });
}
