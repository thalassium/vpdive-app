import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { dayWeather, metres, type DayWeather, type Slot } from '../lib/marine';
import { gridRange, listDaysOf } from '../lib/agenda';
import { familyOf, type AgendaFamily } from '../lib/clubAgenda';
import { ChevronLeft, ChevronRight, Wind, RefreshCw, Check, Plus, ClipboardCheck, Link2, List, CalendarDays, CalendarCheck } from 'lucide-react';
import { Fab } from './Fab';
import { CountBadge } from './CountBadge';
import { Failure } from './Feedback';
import { Page, PageHeader } from './Page';
import { type CalendarEvent } from '../services/vpdive';
import { ymd, MONTHS, WEEKDAYS, longDay } from '../lib/dates';
import { SPOTS, forecastAt } from '../services/marineWeather';


interface Props {
  month: Date; // first day of the displayed month
  onMonthChange: (month: Date) => void;
  events: CalendarEvent[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenEvent: (ev: CalendarEvent) => void;
  /** Proposer un événement (le jour choisi sur téléphone, s'il y en a un). */
  onPropose?: (day: string | null) => void;
  /** Admins : propositions qui attendent une validation. */
  pendingCount?: number;
  onReview?: () => void;
  /** S'abonner à « Mes événements » depuis son agenda (Google, iPhone). */
  onSubscribe?: () => void;
  /** Agendas importés qui n'ont pas répondu. */
  failedFeeds?: string[];
  /** Événements du club (Gabian) illisibles. */
  clubError?: string | null;
}

const eventDay = (ev: CalendarEvent) => ymd(new Date(ev.start));
const timeOf = (ev: CalendarEvent) =>
  ev.allDay ? 'Journée' : new Date(ev.start).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * Météo de l'agenda = celle de l'onglet Météo : Pointe Rouge (le port, SPOTS[0]),
 * Météo-France, de 6 h à 21 h, et ses niveaux (vent moyen, rafales, vagues :
 * lib/marine.ts). Même cache aussi (services/marineWeather.ts, 30 min).
 */
type WeatherOf = (date: string) => DayWeather | null;

/** Le pire créneau de la journée, en clair (infobulles). */
const weatherText = (w: DayWeather) =>
  `Météo 6 h – 21 h (Pointe Rouge) : vent ${w.wind} nd (${w.dir}), rafales ${w.gusts} nd${w.waves !== null ? `, vagues ${metres(w.waves)}` : ''}${
    w.level === 'rouge' ? ' : sortie très menacée' : w.level === 'jaune' ? ' : sortie menacée' : ''
  }`;
/** Couleur du texte selon le niveau : orange en vigilance, rouge au-delà. */
const weatherTone = (w: DayWeather) => (w.level === 'rouge' ? 'text-danger font-semibold' : w.level === 'jaune' ? 'text-warn font-semibold' : 'text-muted');

/** Warning mark next to a threatening forecast; the reason stays in the tooltip. */
const WindWarning = () => (
  <span role="img" aria-label="Sortie menacée par la météo">
    ⚠️
  </span>
);

// Phones open on the list: a 7-column grid of event titles is unreadable at 375 px.
const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

// The view the member chose stays put, visit after visit; only a first visit
// picks one from the screen size.
const VIEW_KEY = 'calendarView';
const readView = (): 'month' | 'list' => {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === 'month' || saved === 'list') return saved;
  } catch {
    // Private browsing: fall back to the screen size.
  }
  return isPhone() ? 'list' : 'month';
};

// Plongées, événements, ou tout : le choix reste d'une visite à l'autre.
const FAMILY_KEY = 'calendarFamily';
type FamilyFilter = 'all' | AgendaFamily;
const readFamily = (): FamilyFilter => {
  try {
    const v = localStorage.getItem(FAMILY_KEY);
    if (v === 'dive' || v === 'event') return v;
  } catch {
    // Navigation privée : tout.
  }
  return 'all';
};
const FAMILIES: { id: FamilyFilter; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'dive', label: 'Plongées' },
  { id: 'event', label: 'Événements' },
];

export function StandardCalendar({ month, onMonthChange, events, isLoading, error, onRefresh, onOpenEvent, onPropose, pendingCount = 0, onReview, onSubscribe, failedFeeds = [], clubError = null }: Props) {
  // Météo : un bonus. Si Open-Meteo ne répond pas, l'agenda s'affiche sans le vent.
  const [slots, setSlots] = useState<Slot[] | null>(null);
  useEffect(() => {
    let live = true;
    const port = SPOTS[0];
    forecastAt(port.lat, port.lon).then(
      (s) => live && setSlots(s),
      (e) => console.warn('Météo indisponible :', e),
    );
    return () => {
      live = false;
    };
  }, []);
  const weatherOf: WeatherOf = useCallback((date: string) => (slots ? dayWeather(slots, date) : null), [slots]);

  const [viewMode, setViewModeState] = useState<'month' | 'list'>(readView);
  const setViewMode = (mode: 'month' | 'list') => {
    setViewModeState(mode);
    try {
      localStorage.setItem(VIEW_KEY, mode);
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };
  /** Month cell showing all its outings instead of the first three. */
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [onlyMine, setOnlyMine] = useState(false);
  const [family, setFamilyState] = useState<FamilyFilter>(readFamily);
  const setFamily = (f: FamilyFilter) => {
    setFamilyState(f);
    try {
      localStorage.setItem(FAMILY_KEY, f);
    } catch {
      // Navigation privée : le choix dure le temps de la visite.
    }
  };
  /** Téléphone, vue Mois : le jour tapé, dont les sorties s'affichent juste sous la grille. */
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const year = month.getFullYear();
  const m = month.getMonth();
  const todayStr = ymd(new Date());
  const inMonth = (d: string) => Number(d.slice(5, 7)) - 1 === m && Number(d.slice(0, 4)) === year;

  const filtered = useMemo(() => events.filter((ev) => (!onlyMine || ev.registered) && (family === 'all' || familyOf(ev) === family)), [events, onlyMine, family]);

  const byDay = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    for (const ev of filtered) (map[eventDay(ev)] ??= []).push(ev);
    return map;
  }, [filtered]);

  const days = useMemo(() => {
    const [start, end] = gridRange(month);
    const out: { date: string; day: number; inMonth: boolean; weekend: boolean }[] = [];
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      out.push({ date: ymd(d), day: d.getDate(), inMonth: d.getMonth() === m, weekend: d.getDay() === 0 || d.getDay() === 6 });
    }
    return out;
  }, [month, m]);

  // Jour montré sous la grille sur téléphone : aujourd'hui s'il est dans le mois, sinon la première sortie du mois.
  // Revu quand le mois, les sorties ou la date changent : pendant le rendu, d'après ce qu'avait vu le rendu précédent.
  const [dayFor, setDayFor] = useState<{ year: number; m: number; byDay: Record<string, CalendarEvent[]>; today: string } | null>(null);
  if (!dayFor || dayFor.year !== year || dayFor.m !== m || dayFor.byDay !== byDay || dayFor.today !== todayStr) {
    setDayFor({ year, m, byDay, today: todayStr });
    const visible = (d: string) => Number(d.slice(5, 7)) - 1 === m && Number(d.slice(0, 4)) === year;
    setSelectedDay((cur) => {
      if (cur && visible(cur)) return cur;
      if (visible(todayStr)) return todayStr;
      return Object.keys(byDay).filter(visible).sort()[0] ?? null;
    });
  }

  // Current month: the list starts the day before (older outings are history); other months show in full.
  const isCurrentMonth = inMonth(todayStr);
  const listDays = listDaysOf(Object.keys(byDay), year, m, todayStr);
  // Ce qui est affiché : la liste (depuis la veille, « Mes sorties ») ou tout le mois.
  const shownCount = (viewMode === 'list' ? listDays.flatMap((d) => byDay[d] ?? []) : filtered.filter((e) => inMonth(eventDay(e)))).length;
  /** Inscriptions sur le bouton « Mes sorties » : celles que la liste montrerait (depuis la veille pour le mois en cours). */
  const mineDays = new Set(listDaysOf(events.filter((e) => e.registered).map(eventDay), year, m, todayStr));
  const mineCount = events.filter((e) => e.registered && mineDays.has(eventDay(e))).length;
  const firstLoad = isLoading && events.length === 0;
  const nextMonth = () => onMonthChange(new Date(year, m + 1, 1));
  const empty = (
    <div className="py-14 text-center">
      <p className="text-muted">
        {isCurrentMonth ? 'Plus aucun' : 'Aucun'} événement ce mois-ci.
      </p>
      <button type="button" onClick={nextMonth} className="btn btn-quiet mt-4">
        Voir le mois suivant <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
  const agenda = (dates: string[]) => (
    <AgendaList dates={dates} byDay={byDay} weatherOf={weatherOf} todayStr={todayStr} onOpenEvent={onOpenEvent} />
  );

  /** Plongées, événements ou tout : un seul contrôle segmenté. */
  const familyFilter = (
    <div className="flex max-sm:flex-1 min-w-0 rounded-full bg-tint p-1" role="group" aria-label="Afficher">
      {FAMILIES.map((f) => (
        <button key={f.id} type="button" onClick={() => setFamily(f.id)} aria-pressed={family === f.id} className="tab-pill max-sm:flex-auto h-8 sm:h-9 px-2 min-[380px]:px-2.5 sm:px-3 text-[0.8125rem] min-[380px]:text-[0.875rem] sm:text-[0.9375rem]">
          {f.label}
        </button>
      ))}
    </div>
  );
  /** Mes inscriptions : une icône et son nombre sur téléphone, le libellé en plus sur ordinateur. */
  const mineButton = (
    <button
      type="button"
      onClick={() => setOnlyMine((v) => !v)}
      aria-pressed={onlyMine}
      aria-label={`Mes événements${mineCount > 0 ? ` (${mineCount})` : ''}`}
      title="Mes événements"
      className={`relative btn shrink-0 h-10 w-10 sm:w-auto sm:h-11 px-0 sm:px-3 gap-2 whitespace-nowrap border ${
        onlyMine ? 'bg-fill text-on-fill border-fill hover:bg-fill-hover' : 'bg-surface text-brand border-field-border/45 hover:bg-raised'
      }`}
    >
      <CalendarCheck aria-hidden className="w-5 h-5" />
      <span aria-hidden className="max-sm:hidden">
        Mes événements
      </span>
      {mineCount > 0 && (
        <span aria-hidden className="max-sm:absolute max-sm:-top-1.5 max-sm:-right-1.5">
          <CountBadge count={mineCount} tone={onlyMine ? 'surface' : 'soft'} />
        </span>
      )}
    </button>
  );

  return (
    <Page width="wide">
      {/* Le mois est le titre de l'écran. Ordinateur : les commandes sur la même ligne ; téléphone : une rangée dessous. */}
      <PageHeader
        live
        title={`${MONTHS[m]} ${year}`}
        start={
          <IconButton label="Mois précédent" onClick={() => onMonthChange(new Date(year, m - 1, 1))}>
            <ChevronLeft className="w-6 h-6" />
          </IconButton>
        }
        end={
          <IconButton label="Mois suivant" onClick={nextMonth}>
            <ChevronRight className="w-6 h-6" />
          </IconButton>
        }
        actions={
          <>
            {familyFilter}
            {mineButton}
            <div className="inline-flex shrink-0 rounded-full bg-tint p-1" role="group" aria-label="Vue">
              {(['list', 'month'] as const).map((mode) => (
                <button key={mode} type="button" onClick={() => setViewMode(mode)} aria-pressed={viewMode === mode} aria-label={mode === 'month' ? 'Mois' : 'Liste'} title={mode === 'month' ? 'Mois' : 'Liste'} className="tab-pill h-9 w-10 px-0">
                  {mode === 'month' ? <CalendarDays aria-hidden className="w-5 h-5" /> : <List aria-hidden className="w-5 h-5" />}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-busy={isLoading}
              aria-label="Actualiser depuis VPDive"
              title="Actualiser depuis VPDive"
              className="icon-btn-ring w-11 h-11 disabled:opacity-50"
            >
              <RefreshCw aria-hidden className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            {onPropose && (
              <button type="button" onClick={() => onPropose(viewMode === 'month' ? selectedDay : null)} className="btn btn-primary sm:h-11">
                <Plus aria-hidden className="w-5 h-5" /> Proposer
              </button>
            )}
          </>
        }
      />

      {/* Téléphone : une seule rangée ; la vue (liste ou mois) se bascule d'une icône. */}
      <div className="sm:hidden flex items-center gap-1.5">
        {familyFilter}
        {mineButton}
        <button
          type="button"
          onClick={() => setViewMode(viewMode === 'month' ? 'list' : 'month')}
          aria-label={viewMode === 'month' ? 'Voir en liste' : 'Voir le mois'}
          title={viewMode === 'month' ? 'Voir en liste' : 'Voir le mois'}
          className="icon-btn-ring w-10 h-10 shrink-0"
        >
          {viewMode === 'month' ? <List aria-hidden className="w-5 h-5" /> : <CalendarDays aria-hidden className="w-5 h-5" />}
        </button>
      </div>

      {((pendingCount > 0 && onReview) || (onlyMine && onSubscribe)) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {pendingCount > 0 && onReview && (
            <button type="button" onClick={onReview} className="btn btn-quiet sm:h-10 border-warn/40 bg-warn-soft text-warn hover:brightness-95">
              <ClipboardCheck className="w-4 h-4" /> {pendingCount} à valider
            </button>
          )}
          {onlyMine && onSubscribe && (
            <button type="button" onClick={onSubscribe} className="btn btn-quiet sm:h-10">
              <Link2 className="w-4 h-4" /> Ajouter à mon agenda
            </button>
          )}
        </div>
      )}

      {failedFeeds.length > 0 && <p className="mt-3 text-sm text-warn">Agenda injoignable : {failedFeeds.join(', ')}</p>}
      {clubError && (
        <p role="alert" className="mt-3 text-sm text-danger">
          Événements du club non chargés : {clubError}
        </p>
      )}

      {error && (
        <div className="mt-5">
          <Failure
            look="soft"
            onRetry={onRefresh}
            text={
              <>
                <strong className="block font-semibold">L’agenda n’a pas pu être chargé depuis VPDive.</strong>
                {error}
              </>
            }
          />
        </div>
      )}

      {viewMode === 'month' ? (
        <>
          <div className="mt-6 card overflow-hidden">
            <div className="grid grid-cols-7 border-b border-line text-center label py-3">
              {WEEKDAYS.map((d) => (
                <div key={d}>
                  <span className="sm:hidden">{d.slice(0, 1).toUpperCase()}</span>
                  <span className="hidden sm:inline">{d}</span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {days.map((day, i) => {
                const dayEvents = byDay[day.date] ?? [];
                const wind = weatherOf(day.date);
                const isToday = day.date === todayStr;
                const isSelected = day.date === selectedDay;

                return (
                  <div
                    key={day.date}
                    className={`relative min-h-[60px] sm:min-h-[132px] p-1.5 sm:p-2 flex flex-col border-line ${i % 7 !== 6 ? 'border-r' : ''} ${
                      i < days.length - 7 ? 'border-b' : ''
                    } ${!day.inMonth ? 'bg-canvas/70' : day.weekend ? 'bg-raised/60' : ''} ${isSelected ? 'max-sm:bg-tint' : ''}`}
                  >
                    {/* Téléphone : toute la case choisit le jour, ses sorties s'affichent sous la grille */}
                    <button
                      className="sm:hidden absolute inset-0"
                      onClick={() => setSelectedDay(day.date)}
                      aria-label={`${longDay(day.date)} : ${dayEvents.length} sortie${dayEvents.length > 1 ? 's' : ''}`}
                      aria-pressed={isSelected}
                    />

                    <div className="flex items-center justify-between max-sm:justify-center">
                      <span
                        className={`text-sm tabular-nums w-7 h-7 flex items-center justify-center rounded-full ${
                          isToday ? 'bg-fill text-on-fill font-bold' : day.inMonth ? 'text-ink font-medium' : 'text-muted'
                        }`}
                      >
                        {day.day}
                      </span>
                      {wind && day.inMonth && (
                        <span title={weatherText(wind)} className={`hidden sm:inline-flex items-center gap-1 text-xs tabular-nums ${weatherTone(wind)}`}>
                          <Wind className="w-3.5 h-3.5" />
                          {wind.wind}/{wind.gusts} nd{wind.level !== 'ok' && <WindWarning />}
                        </span>
                      )}
                    </div>

                    {/* Téléphone : une puce par sortie, à la couleur de l'activité, cerclée de vert si inscrit */}
                    {dayEvents.length > 0 && (
                      <div aria-hidden className="sm:hidden mt-1.5 flex items-center justify-center gap-1">
                        {dayEvents.slice(0, 3).map((ev) => (
                          <span
                            key={ev.token}
                            className={`w-2 h-2 rounded-full ${ev.registered ? 'ring-2 ring-ok ring-offset-1 ring-offset-surface' : ''} ${ev.cancelled ? 'opacity-40' : ''}`}
                            style={{ backgroundColor: ev.color }}
                          />
                        ))}
                      </div>
                    )}

                    {/* Larger screens: chips */}
                    <div className="hidden sm:block mt-1.5 space-y-1 flex-1">
                      {(expandedDay === day.date ? dayEvents : dayEvents.slice(0, 3)).map((ev) => (
                        <EventChip key={ev.token} ev={ev} onClick={() => onOpenEvent(ev)} />
                      ))}
                      {dayEvents.length > 3 && (
                        <button
                          onClick={() => setExpandedDay(expandedDay === day.date ? null : day.date)}
                          className="text-xs text-brand underline underline-offset-2 block ml-auto"
                        >
                          {expandedDay === day.date ? 'Réduire' : `+${dayEvents.length - 3} de plus`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Téléphone : les sorties du jour choisi, juste sous la grille, en lignes compactes */}
          {selectedDay && (
            <section className="sm:hidden mt-5" aria-live="polite">
              <DayHeading date={selectedDay} wind={weatherOf(selectedDay)} today={selectedDay === todayStr} />
              {(byDay[selectedDay] ?? []).length ? (
                <div className="space-y-3">
                  {(byDay[selectedDay] ?? []).map((ev) => (
                    <EventCard key={ev.token} ev={ev} today={selectedDay === todayStr} onClick={() => onOpenEvent(ev)} />
                  ))}
                </div>
              ) : (
                <p className="text-muted px-1">Aucune sortie ce jour-là.</p>
              )}
            </section>
          )}
        </>
      ) : (
        <div className="mt-6">
          {firstLoad ? <Skeletons /> : shownCount === 0 ? !isLoading && !error && empty : agenda(listDays)}
        </div>
      )}
      {onPropose && (
        <Fab label="Proposer un événement" onClick={() => onPropose(viewMode === 'month' ? selectedDay : null)}>
          <Plus aria-hidden className="w-7 h-7" />
        </Fab>
      )}
    </Page>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="icon-btn text-brand sm:w-9"
    >
      {children}
    </button>
  );
}

/**
 * L'agenda en cartes : une carte par sortie, la date à gauche (jour de la
 * semaine, numéro, vent de la journée), puis l'heure, le titre et le type
 * d'activité, et à droite un seul état : inscrit, ou les places restantes
 * avec leur jauge. Le lieu et le détail sont dans la fiche, à un tap.
 */
export function AgendaList({
  dates,
  byDay,
  weatherOf,
  todayStr,
  onOpenEvent,
}: {
  dates: string[];
  byDay: Record<string, CalendarEvent[]>;
  weatherOf: WeatherOf;
  todayStr: string;
  onOpenEvent: (ev: CalendarEvent) => void;
}) {
  return (
    <div className="space-y-3">
      {dates.map((date) => (
        <section key={date} aria-label={longDay(date)} className="space-y-3">
          {(byDay[date] ?? []).map((ev) => (
            <EventCard key={ev.token} ev={ev} today={date === todayStr} wind={weatherOf(date)} onClick={() => onOpenEvent(ev)} />
          ))}
        </section>
      ))}
    </div>
  );
}

/**
 * La météo de la journée (6 h – 21 h, comme l'onglet Météo), sous la date : « 18/25 nd »
 * (vent / rafales du pire créneau). En vigilance (vent, rafales ou vagues : lib/marine.ts),
 * en orange avec ⚠️, en rouge au-delà ; la direction est dans l'infobulle et l'écran Météo.
 */
function DayWind({ wind }: { wind: DayWeather }) {
  return (
    <span title={weatherText(wind)} className={`mt-1.5 inline-flex items-center gap-0.5 text-xs tabular-nums whitespace-nowrap ${weatherTone(wind)}`}>
      {wind.level !== 'ok' ? <WindWarning /> : <Wind className="w-3 h-3 shrink-0" aria-hidden />}
      {wind.wind}/{wind.gusts} nd
    </span>
  );
}

/** Le jour choisi dans la grille, au-dessus de ses sorties (téléphone). */
function DayHeading({ date, wind, today }: { date: string; wind: DayWeather | null; today?: boolean }) {
  return (
    // Étroit : la date garde sa ligne, le vent passe dessous au lieu de l'écraser.
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 mb-2 px-1">
      <h2 className="text-lg font-semibold text-brand first-letter:uppercase flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="whitespace-nowrap">{longDay(date)}</span>
        {today && <span className="alpha bg-fill text-on-fill text-sm font-semibold pl-2 py-0.5">Aujourd’hui</span>}
      </h2>
      {wind && (
        <span
          title={weatherText(wind)}
          className={`inline-flex items-center gap-1.5 text-sm tabular-nums whitespace-nowrap px-2.5 py-1 rounded-md ${wind.level !== 'ok' ? `bg-warn-soft ${weatherTone(wind)}` : 'text-muted'}`}
        >
          <Wind className="w-4 h-4" /> {wind.wind} nd {wind.dir} · raf. {wind.gusts}
          {wind.level !== 'ok' && <WindWarning />}
        </span>
      )}
    </div>
  );
}

/** Pendant le premier chargement : des cartes à la forme de l'agenda. */
function Skeletons() {
  return (
    <div className="space-y-3 animate-pulse" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="card h-[6.5rem] flex items-center gap-4 px-4">
          <div className="w-10 h-12 rounded-lg bg-tint" />
          <div className="flex-1 space-y-3">
            <div className="h-4 w-3/4 rounded-md bg-tint" />
            <div className="h-4 w-1/3 rounded-md bg-tint" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Places d'une sortie : le texte (« 15 pl. disponibles », « Complet ») et, si VPDive donne la
 * capacité, la jauge des inscrits. Jauge en vert d'eau, en ambre passé 60 %, en corail à deux
 * places ou moins ; ses chiffres en warn / danger, lisibles (la jauge, elle, est décorative).
 */
function spots(ev: CalendarEvent): { text: string; fill: number | null; bar: string; tone: string } | null {
  if (ev.availableSpots === null) return null;
  const max = ev.maxParticipants;
  const left = ev.availableSpots;
  const fill = max ? Math.min(1, Math.max(0, ev.registeredCount / max)) : null;
  const tight = left <= 2;
  const busy = fill !== null && fill >= 0.6;
  return {
    text: left === 0 ? (ev.hasWaitingList ? 'Complet · attente' : 'Complet') : `${left} place${left > 1 ? 's' : ''}`,
    fill,
    bar: tight ? 'bg-gauge-high' : busy ? 'bg-gauge-mid' : 'bg-ok',
    tone: tight ? 'text-danger' : busy ? 'text-warn' : 'text-muted',
  };
}

/** Une sortie, une carte. Le tap ouvre la fiche. */
export function EventCard({ ev, today, wind, onClick }: { ev: CalendarEvent; today?: boolean; wind?: DayWeather | null; onClick: () => void }) {
  const d = new Date(ev.start);
  const kind = ev.type?.name || ev.activity?.name || '';
  const s = spots(ev);
  return (
    <button
      onClick={onClick}
      data-event-card
      title={[ev.title, ev.location].filter(Boolean).join(' — ')}
      className={`card relative w-full overflow-hidden text-left flex items-stretch transition-colors hover:border-field-border focus-visible:border-brand ${ev.cancelled ? 'bg-raised/60' : ''}`}
    >
      {/* Inscrit : un liseré vert d'eau sur le bord gauche */}
      {ev.registered && !ev.cancelled && <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-ok" />}

      {/* La date : jour de la semaine, numéro (sur pastille marine aujourd'hui), vent de la journée */}
      <span className="w-16 sm:w-24 shrink-0 my-3 flex flex-col items-center justify-center gap-0.5 border-r border-line">
        <span className="text-sm text-muted uppercase leading-none">{d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')}</span>
        <span
          className={`text-[1.75rem] font-bold tabular-nums leading-none mt-1 ${today ? 'w-10 h-10 rounded-full bg-fill text-on-fill inline-flex items-center justify-center text-xl' : 'text-brand'}`}
        >
          {d.getDate()}
        </span>
        {today && <span className="sr-only">Aujourd’hui</span>}
        {wind && <DayWind wind={wind} />}
      </span>

      <span className="flex-1 min-w-0 flex items-center gap-2.5 sm:gap-5 pl-3.5 pr-3 sm:px-5 py-3.5 sm:py-4">
        {/* L'heure : sa colonne à partir de la tablette ; sur téléphone, au-dessus du titre, qui garde la largeur. */}
        <span className={`hidden sm:block shrink-0 tabular-nums font-bold ${ev.allDay ? 'text-sm w-14' : 'text-xl'} ${ev.cancelled ? 'text-muted' : 'text-brand'}`}>{timeOf(ev)}</span>
        <span className="flex-1 min-w-0">
          <span className={`sm:hidden block mb-0.5 text-sm tabular-nums font-bold ${ev.cancelled ? 'text-muted' : 'text-brand'}`}>{timeOf(ev)}</span>
          <span className={`block font-bold leading-snug line-clamp-2 text-[0.9375rem] min-[400px]:text-base sm:text-lg ${ev.cancelled ? 'text-muted line-through decoration-muted/50' : 'text-ink'}`}>{ev.title}</span>
          {kind && (
            <span className="mt-1.5 inline-flex items-center gap-1.5 max-w-full px-2 py-0.5 rounded-md border border-field-border/45 text-sm text-ink">
              {/* Couleur de l'activité, telle que le club la règle dans VPDive */}
              <span aria-hidden className={`w-2 h-2 shrink-0 rounded-full ${ev.cancelled ? 'opacity-40' : ''}`} style={{ backgroundColor: ev.color }} />
              <span className="truncate">{kind}</span>
            </span>
          )}
        </span>

        {ev.cancelled ? (
          <span className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-sm font-semibold text-muted">Annulée</span>
        ) : ev.pending ? (
          <span className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold ${ev.pending === 'refused' ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn'}`}>
            {ev.pending === 'refused' ? 'Refusé' : 'À valider'}
          </span>
        ) : ev.registered ? (
          <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-ok-soft text-ok px-2.5 min-[400px]:px-3 py-1.5 text-sm font-semibold">
            <Check className="w-4 h-4" strokeWidth={2.5} /> Inscrit
          </span>
        ) : ev.onWaitingList ? (
          <span className="shrink-0 rounded-full bg-warn-soft text-warn px-3 py-1.5 text-sm font-semibold">Liste d’attente</span>
        ) : (
          s && (
            <span className="shrink-0 w-[4.75rem] min-[400px]:w-[5.5rem] sm:w-36 text-right">
              <span className={`block text-sm leading-tight ${s.fill === null ? s.tone : left0(ev) ? 'text-danger font-semibold' : 'text-ink'}`}>{s.text}</span>
              {s.fill !== null && (
                <span className="mt-2 flex items-center gap-2">
                  <span aria-hidden className="flex-1 h-1.5 rounded-full bg-tint overflow-hidden">
                    <span className={`block h-full rounded-full ${s.bar}`} style={{ width: `${Math.max(s.fill * 100, s.fill ? 6 : 0)}%` }} />
                  </span>
                  <span className={`text-sm tabular-nums font-medium ${s.tone}`}>
                    {ev.registeredCount}/{ev.maxParticipants}
                  </span>
                </span>
              )}
            </span>
          )
        )}
      </span>
    </button>
  );
}
const left0 = (ev: CalendarEvent) => ev.availableSpots === 0;

/** Availability wording + tone, shared by cards and chips. */
function availability(ev: CalendarEvent): { text: string; tone: 'ok' | 'warn' | 'muted' } | null {
  if (ev.availableSpots === null) return null;
  if (ev.availableSpots === 0) return { text: ev.hasWaitingList ? 'Complet · liste d’attente' : 'Complet', tone: 'warn' };
  return { text: `${plural(ev.availableSpots, 'place')} libre${ev.availableSpots > 1 ? 's' : ''}`, tone: ev.availableSpots <= 2 ? 'warn' : 'muted' };
}

function EventChip({ ev, onClick }: { ev: CalendarEvent; onClick: () => void }) {
  const a = availability(ev);
  return (
    <button
      onClick={onClick}
      data-event-chip
      className={`relative w-full text-left pl-3 pr-2 py-1.5 rounded-lg overflow-hidden transition-colors block text-xs leading-snug ${
        ev.cancelled ? 'bg-raised/60 hover:bg-raised' : ev.registered ? 'bg-ok-soft hover:brightness-95' : 'bg-raised hover:bg-tint'
      }`}
    >
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${ev.cancelled ? 'opacity-30' : ''}`} style={{ backgroundColor: ev.color }} />
      <span className="flex items-center justify-between gap-1 mb-0.5">
        <span className="text-muted tabular-nums">{timeOf(ev)}</span>
        {ev.cancelled ? (
          <span className="font-semibold text-muted">Annulée</span>
        ) : ev.pending ? (
          <span className={`font-semibold ${ev.pending === 'refused' ? 'text-danger' : 'text-warn'}`}>{ev.pending === 'refused' ? 'refusé' : 'à valider'}</span>
        ) : ev.registered ? (
          <span className="font-semibold text-ok inline-flex items-center gap-0.5">
            <Check className="w-3 h-3" strokeWidth={3} /> Inscrit
          </span>
        ) : (
          a && (
            <span className={`${a.tone === 'warn' ? 'text-warn font-semibold' : 'text-muted'}`}>
              {ev.availableSpots === 0 ? 'complet' : `${ev.availableSpots} pl.`}
            </span>
          )
        )}
      </span>
      <span className={`lg:text-sm font-semibold line-clamp-2 ${ev.cancelled ? 'text-muted line-through decoration-muted/50' : ev.registered ? 'text-ok' : 'text-brand'}`}>
        {ev.title}
      </span>
    </button>
  );
}
