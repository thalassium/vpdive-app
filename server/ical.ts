/**
 * Agendas au format iCalendar (.ics) : lecture des agendas importés (adresse
 * iCal secrète d'un Google Agenda, d'Outlook ou d'iCloud) et écriture du flux
 * « Mes événements » auquel chaque membre s'abonne depuis son téléphone.
 *
 * La lecture passe par ical.js (fuseaux horaires, répétitions, exceptions) ;
 * l'écriture est faite ici, le format est court.
 */
import ICAL from 'ical.js';

/** Un événement d'agenda, tel que l'appli le montre et l'exporte. */
export interface IcsEvent {
  /** Identifiant stable (UID, plus la date de l'occurrence pour une répétition). */
  id: string;
  title: string;
  /** ISO (UTC) ; journée entière : AAAA-MM-JJ. */
  start: string;
  /** ISO (UTC) ; journée entière : AAAA-MM-JJ, dernier jour inclus. */
  end: string;
  allDay: boolean;
  location: string;
  description: string;
}

const MAX_OCCURRENCES = 2000;
// Garde-fou de déroulement : une répétition quotidienne commencée il y a cinquante ans y tient.
const MAX_STEPS = 20_000;
const MAX_TEXT = 2000;

const clip = (s: unknown, max = MAX_TEXT) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

/** AAAA-MM-JJ d'une date ical.js « journée entière ». */
const dateOnly = (t: ICAL.Time) => `${String(t.year).padStart(4, '0')}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;

/** Veille d'une date AAAA-MM-JJ (la fin d'une journée entière est exclusive en iCal). */
function dayBefore(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function nextDay(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function occurrence(id: string, ev: ICAL.Event, start: ICAL.Time, end: ICAL.Time | null): IcsEvent {
  const allDay = start.isDate;
  let s: string;
  let e: string;
  if (allDay) {
    s = dateOnly(start);
    const endDay = end ? dateOnly(end) : nextDay(s);
    e = endDay > s ? dayBefore(endDay) : s;
  } else {
    s = start.toJSDate().toISOString();
    e = (end ?? start).toJSDate().toISOString();
  }
  return { id, title: clip(ev.summary, 200) || '(Sans titre)', start: s, end: e, allDay, location: clip(ev.location, 300), description: clip(ev.description) };
}

/** Début et fin (en ms) d'un événement, pour le comparer à une période. */
function span(e: IcsEvent): [number, number] {
  const a = Date.parse(e.allDay ? `${e.start}T00:00:00Z` : e.start);
  const b = Date.parse(e.allDay ? `${nextDay(e.end)}T00:00:00Z` : e.end);
  return [a, Math.max(a, b)];
}

/**
 * Les événements d'un fichier .ics qui touchent la période [from, to[, répétitions
 * déroulées (exceptions et dates retirées comprises). Au plus `max` événements.
 * Fichier illisible : erreur.
 */
export function parseIcs(text: string, from: Date, to: Date, max = 1500): IcsEvent[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(tz);
    } catch {
      // Fuseau mal décrit : ses heures seront lues comme flottantes.
    }
  }
  const lo = from.getTime();
  const hi = to.getTime();
  const out: IcsEvent[] = [];
  const keep = (e: IcsEvent) => {
    const [a, b] = span(e);
    if (b > lo && a < hi) out.push(e);
  };

  const vevents = root.getAllSubcomponents('vevent');
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Component[] = [];
  for (const v of vevents) {
    if (v.hasProperty('recurrence-id')) exceptions.push(v);
    else {
      const uid = clip(v.getFirstPropertyValue('uid'), 300) || `sans-uid-${masters.size}`;
      masters.set(uid, new ICAL.Event(v));
    }
  }
  for (const x of exceptions) {
    const master = masters.get(clip(x.getFirstPropertyValue('uid'), 300));
    try {
      if (master) master.relateException(x);
      else {
        // Exception sans événement d'origine : montrée telle quelle.
        const ev = new ICAL.Event(x);
        keep(occurrence(`${ev.uid}:${ev.recurrenceId?.toString() ?? ''}`, ev, ev.startDate, ev.endDate));
      }
    } catch {
      // Exception illisible : ignorée.
    }
  }

  for (const [uid, ev] of masters) {
    if (out.length >= max) break;
    if (ev.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
    if (!ev.startDate) continue;
    if (!ev.isRecurring()) {
      keep(occurrence(uid, ev, ev.startDate, ev.endDate));
      continue;
    }
    const it = ev.iterator();
    const first = out.length;
    for (let i = 0; i < MAX_STEPS && out.length - first < MAX_OCCURRENCES && out.length < max; i++) {
      const next = it.next();
      if (!next) break;
      if (next.toJSDate().getTime() >= hi) break;
      const d = ev.getOccurrenceDetails(next);
      if (d.item.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
      keep(occurrence(`${uid}:${next.toString()}`, d.item, d.startDate, d.endDate));
    }
  }
  return out.sort((a, b) => span(a)[0] - span(b)[0]).slice(0, max);
}

// ── Écriture ────────────────────────────────────────────────────

/** Texte iCal : barre oblique inverse, point-virgule, virgule et retours à la ligne échappés. */
function esc(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Lignes de 75 octets au plus, suites précédées d'une espace (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder();
  if (bytes.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = bytes.encode(ch).length;
    if (size + n > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = '';
      size = 0;
    }
    cur += ch;
    size += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const stamp = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d+/, '');

export interface FeedEvent extends IcsEvent {
  url?: string;
}

/** Un fichier .ics (flux d'abonnement) avec ces événements. */
export function writeIcs(name: string, events: FeedEvent[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Septentrion Environnement//Agenda//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`,
    'X-WR-TIMEZONE:Europe/Paris',
    'X-PUBLISHED-TTL:PT1H',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
  ];
  const dtstamp = stamp(now.toISOString());
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${esc(e.id)}@septentrion-environnement`, `DTSTAMP:${dtstamp}`);
    if (e.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${e.start.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${nextDay(e.end >= e.start ? e.end : e.start).replace(/-/g, '')}`);
    } else {
      lines.push(`DTSTART:${stamp(new Date(e.start).toISOString())}`, `DTEND:${stamp(new Date(e.end >= e.start ? e.end : e.start).toISOString())}`);
    }
    lines.push(`SUMMARY:${esc(e.title)}`);
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
