/** Dates d'un événement en clair, et lien « Ajouter à Google Agenda ». */

/** « samedi 6 mars, 09:00 – 12:00 » ; journée entière : le jour, ou « du … au … ». */
export function formatRange(start: string, end: string, allDay: boolean): string {
  if (!start) return 'Date non précisée';
  const s = new Date(start);
  const e = end ? new Date(end) : null;
  const day = s.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  if (allDay) {
    const last = e ? e.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : day;
    return last === day ? day : `du ${day} au ${last}`;
  }
  const t = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const sameDay = e && e.toDateString() === s.toDateString();
  return e ? `${day}, ${t(s)} – ${sameDay ? t(e) : `${e.toLocaleDateString('fr-FR')} ${t(e)}`}` : `${day}, ${t(s)}`;
}

export function googleCalendarUrl(title: string, start: string, end: string, location: string, allDay = false): string {
  const fmt = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  // Journée entière : dates seules, la fin étant le lendemain (convention Google).
  const day = (iso: string, plus = 0) => {
    const d = new Date(iso);
    d.setDate(d.getDate() + plus);
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  };
  const params = new URLSearchParams({ action: 'TEMPLATE', text: title, location });
  if (start) params.set('dates', allDay ? `${day(start)}/${day(end || start, 1)}` : `${fmt(start)}/${fmt(end || start)}`);
  return `https://calendar.google.com/calendar/render?${params}`;
}
