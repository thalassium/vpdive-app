import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outingItems } from './clubAgenda';
import type { CalendarEvent } from '../services/vpdive';

const outing = (over: Partial<CalendarEvent>): CalendarEvent => ({
  token: 'abc', title: 'Riou', start: '2027-03-06T09:00:00+01:00', end: '2027-03-06T12:00:00+01:00', allDay: false, location: '',
  domain: null, activity: null, type: null, color: '', textColor: '', registered: true, registrationOpen: true, registeredCount: 1,
  maxParticipants: null, availableSpots: null, hasWaitingList: false, waitingListCount: 0, onWaitingList: false, cancelled: false, ...over,
});

test('flux : une sortie VPDive sans heure de fin finit à son début, sans erreur', () => {
  const [item] = outingItems([outing({ end: '' })]);
  assert.equal(item!.end, '2027-03-06T08:00:00.000Z');
  assert.equal(outingItems([outing({})])[0]!.end, '2027-03-06T11:00:00.000Z');
});
