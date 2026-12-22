import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Forbidden,
  InvalidInput,
  addFeed,
  createGroup,
  deleteEvent,
  editEvent,
  eventFields,
  feedUrl,
  joinEvent,
  joinGroup,
  coverImage,
  deleteMessage,
  editMessage,
  postMessage,
  canManage,
  groupFields,
  mergeOutings,
  myFeed,
  proposeEvent,
  reviewEvent,
  visibleEvents,
  type Person,
} from './community.js';
import { parseIcs, writeIcs } from './ical.js';

const uct = (tag: string) => `${tag}-`.padEnd(24, 'x');
const ANNE: Person = { uct: uct('anne'), name: 'Anne' };
const BOB: Person = { uct: uct('bob'), name: 'Bob' };
const ADMIN: Person = { uct: uct('admin'), name: 'Admin' };

const fields = (over: Record<string, unknown> = {}) => eventFields({ title: 'Nettoyage de plage', start: '2027-01-10T09:00:00.000Z', end: '2027-01-10T12:00:00.000Z', ...over });

test('un membre propose : en attente et visible de tous ; refusé, seul l’auteur le voit encore', () => {
  const { doc, event } = proposeEvent(null, fields(), ANNE, false);
  assert.equal(event.status, 'pending');
  assert.deepEqual(event.participants, [ANNE]);
  const from = new Date('2027-01-01T00:00:00Z');
  const to = new Date('2027-02-01T00:00:00Z');
  assert.equal(visibleEvents(doc, from, to, BOB, false).length, 1);
  assert.equal(visibleEvents(doc, from, to, ANNE, false).length, 1);
  const refused = reviewEvent(doc, event.id, false, '', ADMIN);
  assert.equal(visibleEvents(refused, from, to, BOB, false).length, 0);
  assert.equal(visibleEvents(refused, from, to, ANNE, false).length, 1);
  // Un admin voit ce qui attend, même hors de la période.
  assert.equal(visibleEvents(doc, new Date('2030-01-01'), new Date('2030-02-01'), ADMIN, true).length, 1);
});

test('un admin propose : validé d’office', () => {
  assert.equal(proposeEvent(null, fields(), ADMIN, true).event.status, 'approved');
});

test('validation, inscription, refus', () => {
  const { doc, event } = proposeEvent(null, fields(), ANNE, false);
  assert.throws(() => joinEvent(doc, event.id, BOB, true), InvalidInput);
  const ok = reviewEvent(doc, event.id, true, '', ADMIN);
  const joined = joinEvent(ok, event.id, BOB, true);
  assert.deepEqual(joined[event.id]!.participants.map((p) => p.name), ['Anne', 'Bob']);
  assert.deepEqual(joinEvent(joined, event.id, BOB, false)[event.id]!.participants.map((p) => p.name), ['Anne']);
  const refused = reviewEvent(doc, event.id, false, 'Date déjà prise', ADMIN);
  assert.equal(refused[event.id]!.status, 'refused');
  assert.equal(refused[event.id]!.reviewNote, 'Date déjà prise');
  // L'auteur corrige un refus : il repart en validation.
  const fixed = editEvent(refused, event.id, fields({ title: 'Nettoyage de plage (samedi)' }), ANNE, false);
  assert.equal(fixed[event.id]!.status, 'pending');
  assert.equal(fixed[event.id]!.reviewNote, undefined);
});

test('droits : un membre ne modifie ni ne supprime ce qui n’est pas à lui', () => {
  const { doc, event } = proposeEvent(null, fields(), ANNE, false);
  assert.throws(() => deleteEvent(doc, event.id, BOB, false), InvalidInput);
  assert.throws(() => editEvent(doc, event.id, fields(), BOB, false), InvalidInput);
  const ok = reviewEvent(doc, event.id, true, '', ADMIN);
  assert.throws(() => editEvent(ok, event.id, fields(), ANNE, false), InvalidInput);
  assert.equal(Object.keys(deleteEvent(ok, event.id, ADMIN, true)).length, 0);
});

test('champs : titre requis, fin après le début, journée entière', () => {
  assert.throws(() => eventFields({ title: ' ', start: '2027-01-10', allDay: true }), InvalidInput);
  assert.throws(() => eventFields({ title: 'x', start: '2027-01-10', end: '2027-01-09', allDay: true }), InvalidInput);
  assert.throws(() => eventFields({ title: 'x', start: 'demain' }), InvalidInput);
  const f = eventFields({ title: 'Week-end', start: '2027-01-10', end: '2027-01-11', allDay: true, groupId: '' });
  assert.equal(f.end, '2027-01-11');
  assert.equal(f.groupId, null);
});

test('adresse d’agenda : https public seulement', () => {
  assert.equal(feedUrl('webcal://calendar.google.com/calendar/ical/x/basic.ics'), 'https://calendar.google.com/calendar/ical/x/basic.ics');
  for (const bad of ['http://calendar.google.com/x.ics', 'https://127.0.0.1/x.ics', 'https://localhost/x.ics', 'https://intranet/x.ics', 'https://a.com:8443/x.ics', 'file:///etc/passwd']) {
    assert.throws(() => feedUrl(bad), InvalidInput, bad);
  }
  const { list } = addFeed(null, { name: 'Club', url: 'https://calendar.google.com/a.ics' }, 'Admin');
  assert.throws(() => addFeed(list, { name: 'Encore', url: 'https://calendar.google.com/a.ics' }, 'Admin'), InvalidInput);
});

test('flux « Mes événements » : sorties, participations, événements de mes groupes', () => {
  const { doc: g0, group } = createGroup(null, { name: 'Posidonie', description: '', themeId: 'sciences' }, ADMIN);
  const groups = joinGroup(g0, group.id, BOB, true);
  let { doc: events } = proposeEvent(null, fields({ title: 'Comptage', groupId: group.id }), ADMIN, true);
  events = proposeEvent(events, fields({ title: 'Apéro' }), ANNE, true).doc;
  const pending = proposeEvent(events, fields({ title: 'En attente', groupId: group.id }), ANNE, false).doc;
  const outings = mergeOutings(null, '2027-01-01', '2027-01-31', [{ token: 'abc', title: 'Moyades', start: '2027-01-12T08:00:00Z', end: '2027-01-12T12:00:00Z', allDay: false, location: '' }], Date.parse('2027-01-01'));
  const feed = myFeed(BOB.uct, outings, pending, groups, 'https://app.example');
  assert.deepEqual(feed.map((e) => e.title).sort(), ['Comptage (Posidonie)', 'Moyades']);
  const ics = writeIcs('Test', feed, new Date('2027-01-01T00:00:00Z'));
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /SUMMARY:Comptage \(Posidonie\)\r\n/);
  assert.match(ics, /DTSTART:20270110T090000Z/);
  // Relu par le lecteur : mêmes événements.
  assert.equal(parseIcs(ics, new Date('2027-01-01'), new Date('2027-02-01')).length, 2);
});

test('sorties gardées : la période relue est remplacée, le reste demeure', () => {
  const o = (token: string, day: string) => ({ token, title: token, start: `${day}T08:00:00Z`, end: `${day}T12:00:00Z`, allDay: false, location: '' });
  const now = Date.parse('2027-01-01');
  const saved = mergeOutings(null, '2027-01-01', '2027-02-28', [o('a', '2027-01-05'), o('b', '2027-02-05')], now);
  const next = mergeOutings(saved, '2027-02-01', '2027-02-28', [o('c', '2027-02-10')], now);
  assert.deepEqual(next.map((x) => x.token).sort(), ['a', 'c']);
});

test('lecture iCal : fuseau, répétition, exception, journée entière, texte échappé', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Paris',
    'BEGIN:STANDARD',
    'DTSTART:19701025T030000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'END:STANDARD',
    'BEGIN:DAYLIGHT',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'END:DAYLIGHT',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    'UID:reunion',
    'DTSTART;TZID=Europe/Paris:20270105T190000',
    'DTEND;TZID=Europe/Paris:20270105T210000',
    'RRULE:FREQ=WEEKLY;COUNT=4',
    'EXDATE;TZID=Europe/Paris:20270112T190000',
    'SUMMARY:Réunion\\, bureau',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:reunion',
    'RECURRENCE-ID;TZID=Europe/Paris:20270119T190000',
    'DTSTART;TZID=Europe/Paris:20270120T190000',
    'DTEND;TZID=Europe/Paris:20270120T210000',
    'SUMMARY:Réunion déplacée',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:salon',
    'DTSTART;VALUE=DATE:20270115',
    'DTEND;VALUE=DATE:20270117',
    'SUMMARY:Salon de la plongée',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const events = parseIcs(ics, new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z'));
  assert.deepEqual(
    events.map((e) => [e.title, e.start, e.end]),
    [
      ['Réunion, bureau', '2027-01-05T18:00:00.000Z', '2027-01-05T20:00:00.000Z'],
      ['Salon de la plongée', '2027-01-15', '2027-01-16'],
      ['Réunion déplacée', '2027-01-20T18:00:00.000Z', '2027-01-20T20:00:00.000Z'],
      ['Réunion, bureau', '2027-01-26T18:00:00.000Z', '2027-01-26T20:00:00.000Z'],
    ],
  );
});

test('lecture iCal : un événement quotidien commencé il y a des années apparaît encore', () => {
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:piscine', 'DTSTART:20190107T180000Z', 'DTEND:20190107T190000Z', 'RRULE:FREQ=DAILY', 'SUMMARY:Piscine', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const events = parseIcs(ics, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-08T00:00:00Z'));
  assert.deepEqual(events.map((e) => e.start), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'].map((d) => `${d}T18:00:00.000Z`));
});

test('projets : thème obligatoire, droits du créateur', () => {
  assert.throws(() => groupFields({ name: 'Sans thème' }), InvalidInput);
  assert.throws(() => groupFields({ name: 'Inconnu', themeId: 'peche' }), InvalidInput);
  const { group } = createGroup(null, groupFields({ name: 'Posidonie', themeId: 'sciences' }), ANNE);
  assert.ok(canManage(group, ANNE, false));
  assert.ok(!canManage(group, BOB, false));
  assert.ok(canManage(group, BOB, true));
});

test('fil d\'un projet : borné à 200 messages, suppression par l\'auteur ou un admin', () => {
  let list = postMessage(null, 'Premier', ANNE);
  for (let i = 0; i < 210; i++) list = postMessage(list, `m${i}`, BOB);
  assert.equal(list.length, 200);
  assert.equal(list.at(-1)?.text, 'm209');
  assert.throws(() => postMessage(list, '   ', ANNE), InvalidInput);
  const id = list[0]!.id;
  assert.throws(() => deleteMessage(list, id, ANNE, false), InvalidInput);
  assert.equal(deleteMessage(list, id, ANNE, true).length, 199);
  assert.equal(deleteMessage(list, id, BOB, false).length, 199);
});

test('fil d\'un projet : seul l\'auteur modifie son message, qui garde sa place et porte la marque « modifié »', () => {
  const list = postMessage(postMessage(null, 'Rdv samdi', ANNE, new Date('2026-12-19T10:00:00Z')), 'Ok', BOB);
  const id = list[0]!.id;
  const edited = editMessage(list, id, '  Rdv samedi  ', ANNE);
  assert.deepEqual(edited[0], { id, by: ANNE, at: '2026-12-19T10:00:00.000Z', text: 'Rdv samedi', edited: true });
  assert.equal(edited[1], list[1], 'les autres messages ne bougent pas');
  assert.throws(() => editMessage(list, id, 'Piraté', BOB), Forbidden, 'pas par un autre, même admin');
  assert.throws(() => editMessage(list, id, '   ', ANNE), InvalidInput);
  assert.throws(() => editMessage(list, 'inconnu', 'Texte', ANNE), InvalidInput);
});

test('visuel : data URL d\'image, taille bornée', () => {
  assert.equal(coverImage('data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
  assert.throws(() => coverImage('data:text/html;base64,AAAA'), InvalidInput);
  assert.throws(() => coverImage('https://exemple.fr/a.jpg'), InvalidInput);
  assert.throws(() => coverImage(`data:image/jpeg;base64,${'A'.repeat(400_000)}`), InvalidInput);
});
