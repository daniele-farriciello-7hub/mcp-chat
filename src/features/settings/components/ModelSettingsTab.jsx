import MarkdownTextarea from '@/shared/ui/MarkdownTextarea';
import PromptAttachments from '@/shared/ui/PromptAttachments';
import Section from '@/shared/ui/Section';
import SegmentedControl from '@/shared/ui/SegmentedControl';
import Slider from '@/shared/ui/Slider';
import Switch from '@/shared/ui/Switch';
import { HELP_TEXT_CLASS, INPUT_CLASS } from '@/shared/ui/formStyles';
import ModelPicker from './ModelPicker';
import { CLARIFICATION_FREQUENCIES, DEFAULT_SETTINGS } from '@/features/settings/defaultSettings';
import { MAX_LISTING_FILES, listingDefaultFilesOf } from '@/features/documents/listingLimits';
import { CHART_LIMIT_BOUNDS, chartLimits } from '@/features/charts/chartData';
import { inSubsection } from '@/features/settings/settingsSections';

const creativityLabel = t => (t <= 0.3 ? 'Prevedibile' : t <= 0.6 ? 'Equilibrata' : 'Creativa');

/**
 * Instructions come first: they are the only field people iterate on. `subsection` (settingsSections.js) says which group the
 * sidebar chose: istruzioni · modelli · documenti (indexing, choosing documents and lists of files) · risposte · grafici · memoria
 * (conversation memory and the AI notice). None = all of them, in this order.
 */
export default function ModelSettingsTab({ settings, onChange, subsection }) {
  const { historyLimit } = settings;
  const limits = chartLimits(settings.chartLimits);
  const setLimit = (key, value) => onChange('chartLimits', { ...limits, [key]: value });
  const shows = id => inSubsection(subsection, id);
  const listingFiles = listingDefaultFilesOf(settings.listingDefaultFiles);
  return (
    <div className="flex flex-col gap-6">
      {shows('istruzioni') && (
        <Section
          title="Istruzioni al modello"
          description="Definiscono cosa sa fare e cosa deve rifiutare. È il punto in cui si tiene fuori la valutazione dell’affidabilità creditizia."
        >
          <MarkdownTextarea
            rows={12}
            value={settings.instructions}
            onChange={e => onChange('instructions', e.target.value)}
            ariaLabel="Istruzioni al modello"
            mentionables={settings.instructionsAttachments?.map(a => a.name)}
          />
          <PromptAttachments
            value={settings.instructionsAttachments}
            onChange={value => onChange('instructionsAttachments', value)}
          />
          <p className={HELP_TEXT_CLASS}>
            Il testo dei file va per intero nel prompt, non un riassunto: usali per una guida che il modello
            deve seguire da subito, non per materiale da consultare solo a volte — per quello c’è l’archivio
            documenti. Per far seguire un file solo in certi casi, nominalo nel testo qui sopra — scrivi “@”
            per farti suggerire i file allegati — così il modello vede entrambi nello stesso prompt e li
            collega da solo.
          </p>
        </Section>
      )}

      {shows('modelli') && (
        <>
          <Section title="Chi risponde" description="Il modello che risponde agli operatori in chat.">
            <ModelPicker value={settings.chatModel} onChange={value => onChange('chatModel', value)} />
          </Section>

          <Section
            title="Chi indicizza i documenti"
            description="Il modello che legge ogni documento e ne scrive la scheda-indice. Lavora una volta per documento, senza limite di lunghezza"
          >
            <ModelPicker
              value={settings.indexingModel}
              onChange={value => onChange('indexingModel', value)}
            />
          </Section>
        </>
      )}

      {shows('documenti') && (
        <>
          <Section
            title="Istruzioni per l’indicizzazione"
            description="Come deve leggere un documento e cosa metterci nella scheda. È la scheda che decide se l’assistente apre quel documento o lo ignora."
          >
            <MarkdownTextarea
              rows={8}
              value={settings.indexingInstructions}
              onChange={e => onChange('indexingInstructions', e.target.value)}
              ariaLabel="Istruzioni per l’indicizzazione"
              mentionables={settings.indexingAttachments?.map(a => a.name)}
            />
            <PromptAttachments
              value={settings.indexingAttachments}
              onChange={value => onChange('indexingAttachments', value)}
            />
          </Section>

          <Section
            title="Come sceglie i documenti"
            description="Va in fondo all’elenco delle schede, dove il modello decide quale aprire. Quando sceglie non ha ancora letto nessun documento: vede solo i riassunti."
          >
            <MarkdownTextarea
              rows={6}
              value={settings.documentSelectionInstructions}
              onChange={e => onChange('documentSelectionInstructions', e.target.value)}
              ariaLabel="Come sceglie i documenti"
              mentionables={settings.documentSelectionAttachments?.map(a => a.name)}
            />
            <PromptAttachments
              value={settings.documentSelectionAttachments}
              onChange={value => onChange('documentSelectionAttachments', value)}
            />
            <p className={HELP_TEXT_CLASS}>
              Il nome dello strumento è <code>read_document</code>: se lo togli dal testo, il modello può
              ancora aprirli, ma glielo stai ricordando in meno.
            </p>
          </Section>

          <Section
            title="Elenchi di file"
            description="Quando l’operatore chiede quali file ci sono (“che moduli ci sono per il mutuo?”, “le ultime 20 comunicazioni”) l’assistente mostra un elenco con un pulsante per scaricare ogni file. Qui decidi quanti ne mostra e cosa scrive sotto l’elenco."
          >
            <Slider
              label="Quanti file mostra se nessuno dice un numero"
              reading={listingFiles === 1 ? '1 file' : `${listingFiles} file`}
              min={1}
              max={MAX_LISTING_FILES}
              step={1}
              value={listingFiles}
              rangeLabels={['1', `${MAX_LISTING_FILES}`]}
              onChange={value => onChange('listingDefaultFiles', value)}
            />
            <p className={`${HELP_TEXT_CLASS} -mt-1.5`}>
              Vale quando né l’operatore né le istruzioni indicano un numero (di serie{' '}
              {DEFAULT_SETTINGS.listingDefaultFiles}). Se l’operatore chiede “gli ultimi 20” vale il suo, fino
              a {MAX_LISTING_FILES}: di più non se ne mostrano mai. Non cambia gli elenchi di «Documenti senza
              AI», che hanno ognuno il proprio numero.
            </p>
            <MarkdownTextarea
              rows={6}
              value={settings.listingInstructions}
              onChange={e => onChange('listingInstructions', e.target.value)}
              ariaLabel="Come presenta gli elenchi di file"
            />
            <div className="flex items-start justify-between gap-3">
              <p className={HELP_TEXT_CLASS}>
                Come si comporta l’assistente con gli elenchi: quale numero vale se operatore e istruzioni non
                coincidono, cosa scrive sotto l’elenco (per esempio quanti file ci sono in tutto). Lasciato
                vuoto vale il testo predefinito. Le regole tecniche restano fisse e non si cambiano da qui:
                una sola chiamata a <code>search_archive</code> con il titolo dell’elenco, l’elenco lo mostra
                l’app e l’assistente non lo ripete a parole, il massimo di {MAX_LISTING_FILES} file, i file di
                solo archivio che si consegnano soltanto.
              </p>
              <button
                type="button"
                disabled={settings.listingInstructions === DEFAULT_SETTINGS.listingInstructions}
                onClick={() => onChange('listingInstructions', DEFAULT_SETTINGS.listingInstructions)}
                className="shrink-0 rounded-lg px-2 py-1 text-fs-11 font-semibold text-brand-600 transition hover:bg-brand-50 disabled:cursor-default disabled:text-slate-soft disabled:hover:bg-transparent"
              >
                Ripristina testo
              </button>
            </div>
          </Section>
        </>
      )}

      {shows('risposte') && (
        <>
          <Section title="Come risponde">
            <Slider
              label="Creatività"
              reading={`${creativityLabel(settings.temperature)} · ${settings.temperature.toFixed(1)}`}
              min={0}
              max={1}
              step={0.1}
              value={settings.temperature}
              rangeLabels={['Sempre uguale', 'Inventa di più']}
              onChange={value => onChange('temperature', value)}
            />
            <Switch
              checked={settings.maxOutputTokens === 0}
              onChange={value => onChange('maxOutputTokens', value ? 0 : 1200)}
              label="Nessun tetto alla lunghezza"
              description="Si ferma quando ha finito di rispondere, o al limite del modello che è molto più alto del nostro."
            />
            {settings.maxOutputTokens > 0 && (
              <Slider
                label="Lunghezza massima"
                reading={`≈ ${Math.round((settings.maxOutputTokens * 0.7) / 10) * 10} parole`}
                min={300}
                max={8000}
                step={100}
                value={settings.maxOutputTokens}
                rangeLabels={['Risposte corte', 'Risposte lunghe']}
                onChange={value => onChange('maxOutputTokens', value)}
              />
            )}
            <p className={HELP_TEXT_CLASS}>
              È un tetto, non un obiettivo: se la risposta finisce prima, finisce prima. A limitare la
              lunghezza sono soprattutto le istruzioni, che chiedono risposte brevi.
            </p>
            <Slider
              label="Quante volte può aprire documenti o interrogare il database"
              reading={`${settings.maxToolRounds} ${settings.maxToolRounds === 1 ? 'giro' : 'giri'}`}
              min={1}
              max={12}
              step={1}
              value={settings.maxToolRounds}
              rangeLabels={['Risponde subito', 'Cerca più a lungo']}
              onChange={value => onChange('maxToolRounds', value)}
            />
            <p className={HELP_TEXT_CLASS}>
              Per confrontare due istituti deve aprire almeno due documenti, e gli serve un giro in più per
              scrivere la risposta. Su una domanda al database ne servono almeno tre anche per una sola
              tabella: uno per controllarne le colonne (describe_table), uno per interrogarla, uno per
              scrivere la risposta — di più se tocca più tabelle o una query va corretta. Alzarlo rende le
              risposte più lente e più costose.
            </p>
          </Section>

          <Section
            title="Domande di chiarimento"
            description="Quando una richiesta è ambigua l’assistente mostra delle scelte cliccabili invece di tirare a indovinare. Come si presentano le scelte è fisso; qui decidi quanto spesso chiedere e su cosa."
          >
            <SegmentedControl
              options={CLARIFICATION_FREQUENCIES}
              value={settings.clarificationFrequency}
              onChange={value => onChange('clarificationFrequency', value)}
              ariaLabel="Quanto spesso chiede chiarimenti"
            />
            <p className={HELP_TEXT_CLASS}>
              {CLARIFICATION_FREQUENCIES.find(f => f.id === settings.clarificationFrequency)?.description}
            </p>
            <label className="block">
              <span className="text-fs-12 font-semibold text-ink">
                Ambiguità tipiche della vostra azienda
              </span>
              <textarea
                rows={4}
                value={settings.clarificationInstructions}
                onChange={e => onChange('clarificationInstructions', e.target.value)}
                placeholder="«Lead» può voler dire creati, lavorati o chiusi: chiedi quale."
                className={`${INPUT_CLASS} mt-1 resize-y text-fs-12 leading-snug`}
              />
            </label>
            <p className={HELP_TEXT_CLASS}>
              Facoltativo, una per riga. Va al modello subito dopo le regole fisse: indica le parole o le
              richieste che, da voi, hanno più significati e su cui conviene chiedere.
            </p>
          </Section>

          <Section
            title="Quanto ci pensa su"
            description="Prima di scrivere, il modello si ferma a ragionare. Per trovare un dato in un documento ne serve poco; per mettere a confronto due istituti, di più."
          >
            <select
              value={settings.thinkingLevel}
              onChange={e => onChange('thinkingLevel', e.target.value)}
              className={INPUT_CLASS}
              aria-label="Quanto ci pensa su"
            >
              <option value="MINIMAL">Minimo</option>
              <option value="LOW">Basso</option>
              <option value="MEDIUM">Medio</option>
              <option value="HIGH">Alto</option>
            </select>
            <p className={HELP_TEXT_CLASS}>
              Anche ragionare costa, come scrivere. E se hai messo un tetto basso alla lunghezza, il
              ragionamento si mangia lo spazio della risposta.
            </p>
          </Section>
        </>
      )}

      {shows('grafici') && (
        <>
          <Section
            title="Grafici nella chat"
            description="Quanto possono essere grandi i grafici che l’assistente mostra quando gli chiedi un andamento o un confronto."
          >
            <Slider
              label="Barre al massimo"
              reading={`${limits.bar} barre`}
              min={CHART_LIMIT_BOUNDS.bar.min}
              max={CHART_LIMIT_BOUNDS.bar.max}
              step={10}
              value={limits.bar}
              rangeLabels={['Più leggibile', 'Più dettaglio']}
              onChange={value => setLimit('bar', value)}
            />
            <Slider
              label="Punti al massimo in un andamento (grafico a linea)"
              reading={`${limits.line.toLocaleString('it-IT')} punti`}
              min={CHART_LIMIT_BOUNDS.line.min}
              max={CHART_LIMIT_BOUNDS.line.max}
              step={50}
              value={limits.line}
              rangeLabels={['Più leggibile', 'Più dettaglio']}
              onChange={value => setLimit('line', value)}
            />
            <Slider
              label="Fette al massimo in una torta"
              reading={`${limits.donut} fette`}
              min={CHART_LIMIT_BOUNDS.donut.min}
              max={CHART_LIMIT_BOUNDS.donut.max}
              step={1}
              value={limits.donut}
              rangeLabels={['Più leggibile', 'Più dettaglio']}
              onChange={value => setLimit('donut', value)}
            />
            <Slider
              label="Serie a confronto in uno stesso grafico"
              reading={`${limits.series} serie`}
              min={CHART_LIMIT_BOUNDS.series.min}
              max={CHART_LIMIT_BOUNDS.series.max}
              step={1}
              value={limits.series}
              rangeLabels={['Una alla volta', 'Più confronti']}
              onChange={value => setLimit('series', value)}
            />
            <p className="rounded-xl bg-surface px-3 py-2.5 text-fs-11 leading-snug text-slate-soft">
              <span className="font-semibold text-ink">Sono limiti di leggibilità, non di costo.</span> I
              grafici li disegna l’app con i numeri esatti, non l’intelligenza artificiale: un grafico più
              grande non aumenta il consumo AI, perché al modello torna sempre solo un breve riepilogo.
              Alzarli permette grafici più dettagliati, ma oltre una certa soglia diventano difficili da
              leggere: in quel caso l’assistente raggruppa i dati (per mese, per banca…), e nelle torte le
              voci in più finiscono in «Altro». Un andamento con molti punti chiede solo un po’ più di tempo
              al database.
            </p>
          </Section>
        </>
      )}

      {shows('memoria') && (
        <>
          <Section
            title="Memoria della conversazione"
            description="Più contesto significa risposte più pertinenti, ma più dati inviati fuori. L’analisi privacy chiede di tenerlo al minimo utile."
          >
            <div className="flex gap-2">
              <select
                value={historyLimit.unit}
                onChange={e => onChange('historyLimit', { ...historyLimit, unit: e.target.value })}
                className={INPUT_CLASS}
                aria-label="Unità del limite"
              >
                <option value="messages">Ultimi messaggi</option>
                <option value="tokens">Token stimati</option>
              </select>
              <input
                type="number"
                min="1"
                value={historyLimit.value}
                onChange={e => onChange('historyLimit', { ...historyLimit, value: Number(e.target.value) })}
                className={`${INPUT_CLASS} w-24`}
                aria-label="Quanti"
              />
            </div>
            <p className="rounded-xl bg-surface px-3 py-2 text-fs-11 leading-snug text-slate-soft">
              {historyLimit.unit === 'messages'
                ? `Il modello vedrà gli ultimi ${historyLimit.value} messaggi. Il resto è dimenticato.`
                : `Il modello vedrà al massimo ${historyLimit.value} token di conversazione, partendo dai più recenti.`}
            </p>
          </Section>

          <Section title="Trasparenza">
            <Switch
              checked={settings.showAiNotice !== false}
              onChange={value => onChange('showAiNotice', value)}
              label="Avviso che è un’AI"
              description="Richiesto dall’AI Act. Eliminarlo è una scelta da concordare con chi segue la conformità."
            />
          </Section>
        </>
      )}
    </div>
  );
}
