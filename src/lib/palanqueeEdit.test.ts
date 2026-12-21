import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aptitudesFromLabels, depthOf, proposePalanquees, validate, type Diver, type Plan } from './palanquees';
import { NO_TRAINING, PREROGATIVE_OPTIONS, addPalanquee, assignGuide, composePalanquee, buddyPairs, deletePalanquee, moveDiver, refreshDivers, removeGuide, setDiverChoice, planToText, rosterToDivers, setDepth, addExtra, setType, trainingMenuFor } from './palanqueeEdit';
import { guestEntry, newGuest } from './outing';
import type { RosterEntry } from '../services/vpdive';

const entry = (id: string, name: string, levels: string[], comment = '', age: number | null = 30): RosterEntry => ({
  id, name, firstname: name.split(' ')[1] ?? '', lastname: name.split(' ')[0] ?? '', levels, display: levels, training: [], roles: [],
  age, waitingList: false, comment, medical: { until: null, valid: true },
});

const roster = [
  entry('1', 'GUIDE Gaby', ['Niveau 4']),
  entry('2', 'ANNA Lise', ['Niveau 1'], 'Binôme souhaité : Bruno Martn'),
  entry('3', 'MARTIN Bruno', ['Niveau 1']),
  entry('4', 'NOEL Dan', ['Niveau 3']),
  entry('5', 'EVE Line', ['Niveau 3']),
  entry('6', 'SANS Niveau', []),
];

test('inscrits VPDive → plongeurs, avec niveau corrigé à la main', () => {
  const divers = rosterToDivers(roster, { levels: { '6': 'N2' } });
  assert.equal(divers.find((d) => d.id === '1')!.guide, 'GP');
  assert.equal(divers.find((d) => d.id === '6')!.pa, 20);
  assert.deepEqual(divers.find((d) => d.id === '6')!.labels, ['N2']);
});

test('binôme écrit à l’inscription retrouvé parmi les inscrits malgré la faute', () => {
  assert.deepEqual(buddyPairs(roster), [['2', '3']]);
});

test('déplacer, nommer encadrant, basculer en autonome', () => {
  const divers = rosterToDivers(roster.slice(0, 5));
  let plan = proposePalanquees(divers, { maxDepth: 40 });
  const guided = plan.palanquees.find((p) => p.kind === 'guided')!;
  const auto = plan.palanquees.find((p) => p.kind === 'autonomous')!;
  const dan = divers.find((d) => d.id === '4')!;

  plan = moveDiver(plan, dan, guided.id);
  assert.ok(plan.palanquees.find((p) => p.id === guided.id)!.members.includes(dan));
  // L'autre N3 reste seul en autonomie : non conforme, et l'écran le signale.
  assert.ok(validate(plan.palanquees.find((p) => p.id === auto.id)!, 40).length > 0);

  plan = moveDiver(plan, dan, 'unassigned');
  assert.equal(plan.unassigned.at(-1)!.diver, dan);

  plan = moveDiver(plan, divers[0]!, 'new');
  const gp = plan.palanquees.at(-1)!;
  assert.equal(gp.guide?.id, '1');
  const left = plan.palanquees.find((p) => p.id === guided.id)!;
  assert.equal(left.guide, null, 'la palanquée quittée perd son encadrant');
  assert.equal(left.kind, 'autonomous', 'sans encadrant, une exploration est autonome');
  assert.ok(validate(left, 40).some((i) => /pas autonome/.test(i)), 'des N1 ne peuvent pas être autonomes : signalé');
});

test('choisir l’encadrant : il quitte sa place, l’ancien redevient disponible', () => {
  const divers = rosterToDivers([entry('a', 'A A', ['N4']), entry('b', 'B B', ['MF1']), entry('c', 'C C', ['N1'])]);
  let plan = proposePalanquees(divers);
  const p = plan.palanquees.find((x) => x.kind === 'guided')!;
  const before = p.guide!;
  const other = divers.find((d) => d.guide && d.id !== before.id)!;
  plan = assignGuide(plan, p.id, other);
  const after = plan.palanquees.find((x) => x.id === p.id)!;
  assert.equal(after.guide!.id, other.id);
  assert.ok(plan.unassigned.some((u) => u.diver.id === before.id), 'l’ancien encadrant est disponible');
  assert.equal(plan.palanquees.filter((x) => [x.guide, ...x.extras, ...x.members].some((d) => d?.id === other.id)).length, 1, 'une seule place');
});

test('export texte lisible', () => {
  const plan = proposePalanquees(rosterToDivers(roster.slice(0, 5)), { maxDepth: 40 });
  const text = planToText('Épave du Liban', plan);
  assert.match(text, /^Palanquées — Épave du Liban/);
  assert.match(text, /P1 · Exploration · PE20/);
  assert.match(text, /Encadrant : GUIDE Gaby \(GP\)/);
  assert.match(text, /PA60/, 'prérogative PA60, quelle que soit la profondeur retenue');
});

test('mineurs repérés par l’âge, formation choisie à la main', () => {
  const [kid, adult] = rosterToDivers([entry('k', 'JEUNE Kim', ['P2'], '', 17), entry('a', 'GRAND Al', ['P2'], '', 40)], { training: { a: 'FN3' } });
  assert.equal(kid!.minor, true);
  assert.equal(adult!.minor, false);
  assert.equal(adult!.training, 3);
  assert.deepEqual(adult!.labels, ['P2', 'FN3']);
});

test('profondeur et type changés à la main', () => {
  const divers = rosterToDivers([entry('a', 'A A', ['N3']), entry('b', 'B B', ['N3'])]);
  let plan = proposePalanquees(divers);
  const id = plan.palanquees[0]!.id;
  plan = setDepth(plan, id, 60);
  assert.equal(plan.palanquees[0]!.depth, 60);
  assert.deepEqual(validate(plan.palanquees[0]!), []);
  plan = setType(plan, id, 'teaching');
  assert.ok(validate(plan.palanquees[0]!).length > 0, 'pas d’enseignant parmi deux N3');
});

test('brevet étranger : prérogative retenue à la main, cumulable avec une formation', () => {
  // Cas réel : un Open Water PADI n'a aucune prérogative dans VPDive.
  const padi = entry('p', 'MARCHAIS Q', ['PADI - OWD']);
  assert.equal(rosterToDivers([padi])[0]!.pe, 0, 'sans choix du DP : pas de prérogative');

  let settings = setDiverChoice({}, 'levels', 'p', 'PE20');
  settings = setDiverChoice(settings, 'training', 'p', 'FN2');
  const [d] = rosterToDivers([padi], settings);
  assert.equal(d!.pe, 20, 'PE20 retenu');
  assert.equal(d!.training, 2, 'et en formation N2');
  assert.deepEqual(d!.original, ['PADI - OWD'], 'le brevet d’origine reste en vue');
  // Le choix se retire : retour à ce que dit VPDive (ici rien), la formation reste.
  const cleared = setDiverChoice(settings, 'levels', 'p', '');
  assert.equal(cleared.levels?.p, undefined);
  assert.equal(rosterToDivers([padi], cleared)[0]!.pe, 0);
  assert.equal(cleared.training?.p, 'FN2');

  // En formation, il plonge en palanquée PE40 avec un E3.
  const plan = proposePalanquees([d!, ...rosterToDivers([entry('m', 'MONI M', ['E3'])])]);
  assert.equal(plan.palanquees[0]!.kind, 'teaching');
  assert.equal(depthOf(plan.palanquees[0]!), 40);

  // Effacer la formation garde la prérogative.
  settings = setDiverChoice(settings, 'training', 'p', '');
  assert.deepEqual(settings, { levels: { p: 'PE20' }, training: {} });
});

test('supprimer une palanquée libère tout le monde ; en créer une vide, même sans génération', () => {
  const divers = rosterToDivers([entry('g', 'G G', ['N4']), entry('a', 'A A', ['N1']), entry('b', 'B B', ['N1'])]);
  let plan = proposePalanquees(divers);
  const p = plan.palanquees[0]!;
  plan = deletePalanquee(plan, p.id);
  assert.equal(plan.palanquees.length, 0);
  assert.deepEqual(plan.unassigned.map((u) => u.diver.id).sort(), ['a', 'b', 'g']);

  plan = addPalanquee(plan, divers);
  const empty = plan.palanquees[0]!;
  assert.ok(validate(empty).length > 0, 'vide : bloque la validation');
  plan = assignGuide(plan, empty.id, divers[0]!);
  plan = moveDiver(plan, divers[1]!, empty.id);
  plan = moveDiver(plan, divers[2]!, empty.id);
  assert.deepEqual(validate(plan.palanquees[0]!), []);
  assert.equal(plan.unassigned.length, 0);

  // Composition entièrement à la main : tout le monde part des disponibles.
  const scratch = addPalanquee(null, divers, 'autonomous');
  assert.equal(scratch.palanquees.length, 1);
  assert.equal(scratch.unassigned.length, 3);
});

test('Exploration : encadrée dès qu’il y a un encadrant, autonome sinon', () => {
  const divers = rosterToDivers([entry('g', 'GUIDE G', ['P4']), entry('a', 'AOW A', ['PADI - AOW']), entry('b', 'AOW B', ['PADI - AOW'])], {
    levels: { a: 'PE40', b: 'PE40' },
  });
  let plan = addPalanquee(null, divers);
  const id = plan.palanquees[0]!.id;
  plan = moveDiver(plan, divers[1]!, id);
  plan = moveDiver(plan, divers[2]!, id);
  assert.equal(plan.palanquees[0]!.kind, 'autonomous', 'pas d’encadrant : autonome');
  assert.ok(validate(plan.palanquees[0]!).length > 0, 'des PE40 sans PA ne peuvent pas être autonomes');

  plan = assignGuide(plan, id, divers[0]!);
  assert.equal(plan.palanquees[0]!.kind, 'guided', 'un encadrant : encadrée');
  assert.deepEqual(validate(plan.palanquees[0]!), [], 'deux PADI AOW retenus PE40 avec un GP : exploration PE40');

  plan = removeGuide(plan, id);
  assert.equal(plan.palanquees[0]!.kind, 'autonomous');
  assert.ok(plan.unassigned.some((u) => u.diver.id === 'g'), 'l’encadrant retiré est disponible');

  // Formation : le même AOW, PE40 et FN2, avec un enseignant.
  const teacher = rosterToDivers([entry('m', 'MONI M', ['E3'])])[0]!;
  plan = assignGuide(plan, id, teacher);
  plan = setType(plan, id, 'teaching');
  assert.equal(plan.palanquees[0]!.kind, 'teaching');
  plan = setType(plan, id, 'exploration');
  assert.equal(plan.palanquees[0]!.kind, 'guided', 'retour en exploration, toujours encadrée');
});

test('un réglage changé après la génération se voit tout de suite dans la palanquée', () => {
  const roster = [entry('m', 'MONI M', ['E3']), entry('q', 'MARCHAIS Q', ['PADI - OWD'])];
  let settings = setDiverChoice(setDiverChoice({}, 'levels', 'q', 'PE20'), 'training', 'q', 'FN2');
  const plan = proposePalanquees(rosterToDivers(roster, settings));
  assert.equal(plan.palanquees[0]!.members[0]!.training, 2);
  settings = setDiverChoice(settings, 'training', 'q', '');
  const shown = refreshDivers(plan, rosterToDivers(roster, settings));
  assert.equal(shown.palanquees[0]!.members[0]!.training, 0, 'plus en formation');
  assert.ok(validate(shown.palanquees[0]!).length === 0 || shown.palanquees[0]!.kind === 'teaching', 'même place, valeurs à jour');
});

test('« Pas en formation » l’emporte sur une prépa VPDive', () => {
  const r = { ...entry('t', 'CHEVALIER Tom', ['P1']), training: ['Prépa N2'] };
  assert.equal(rosterToDivers([r])[0]!.training, 2, 'prépa N2 : FN2');
  assert.equal(rosterToDivers([r], setDiverChoice({}, 'training', 't', NO_TRAINING))[0]!.training, 0);
});

const diverOf = (name: string, ...labels: string[]): Diver => ({ id: name, name, labels, ...aptitudesFromLabels(labels) });

test('un élève FN# fait passer la palanquée en formation ; un moniteur qui enseigne remplace le GP', () => {
  const gp = diverOf('GP', 'N4');
  const mf1 = diverOf('MF1', 'MF1');
  const student = diverOf('Élève', 'P1', 'FN2');
  const plan: Plan = { palanquees: [{ id: 'p', kind: 'guided', guide: gp, extras: [], members: [diverOf('N2', 'P2'), mf1] }], unassigned: [{ diver: student, reason: '' }] };
  const p = moveDiver(plan, student, 'p').palanquees[0]!;
  assert.equal(p.kind, 'teaching');
  assert.equal(p.guide?.id, mf1.id, 'le MF1 enseigne');
  assert.ok(p.members.some((m) => m.id === gp.id), 'le GP plonge comme moniteur');
  assert.equal(setType({ ...plan, palanquees: [p] }, 'p', 'exploration').palanquees[0]!.kind, 'teaching', 'pas d’exploration avec un élève');
});

test('export texte : mêmes étiquettes que la fiche (E2 enseignant, moniteurs à la prérogative de la palanquée)', () => {
  const e2 = diverOf('E2', 'Initiateur', 'N4');
  const plan: Plan = {
    palanquees: [
      { id: 't', kind: 'teaching', guide: e2, extras: [diverOf('Sup', 'N4'), diverOf('Sup2', 'MF1')], members: [diverOf('F1', 'FN1')] },
      { id: 'a', kind: 'autonomous', guide: null, extras: [], members: [diverOf('N2', 'P2'), diverOf('M1', 'MF2'), diverOf('M2', 'MF2')] },
    ],
    unassigned: [],
  };
  const text = planToText('Test', plan);
  assert.match(text, /P1 · Formation FN1 · PE20/, 'l’objectif de la formation en tête');
  assert.match(text, /Enseignant : E2 \(E2\)/);
  assert.match(text, /\+ Sup \(Encadrant suppl\., GP\)\n {2}\+ Sup2 \(Encadrant suppl\., E3\)/, 'une ligne par encadrant supplémentaire, chacun à sa prérogative d’encadrant (pas PE20)');
  assert.match(text, /- M1 \(PA20\)/);
  assert.match(text, /- N2 \(PA20\)/);
});

test('encadrant supplémentaire à la main : vers une formation seulement, hors effectif, d’où qu’il vienne', () => {
  const g = diverOf('G', 'N4');
  const gp2 = diverOf('GP2', 'N4');
  const mf1 = diverOf('MF1', 'MF1');
  const students = [1, 2, 3, 4].map((i) => diverOf(`F${i}`, 'FN1'));
  const start: Plan = {
    palanquees: [
      { id: 'p', kind: 'guided', guide: g, extras: [], members: [diverOf('N1', 'P1'), mf1] },
      { id: 't', kind: 'teaching', guide: diverOf('E2', 'Initiateur', 'N4'), extras: [], members: students },
    ],
    unassigned: [{ diver: gp2, reason: '' }],
  };
  // Un encadrant disponible rejoint la formation de 4 élèves : 6 personnes, rien à signaler.
  let plan = addExtra(start, 't', gp2);
  const t = () => plan.palanquees.find((p) => p.id === 't')!;
  assert.deepEqual(t().extras.map((x) => x.id), [gp2.id]);
  assert.equal(t().members.length, 4);
  assert.equal(plan.unassigned.length, 0);
  assert.deepEqual(validate(t()), []);
  // Un encadrant déjà placé ailleurs s’ajoute : il quitte sa palanquée, le premier reste (personne n’est remplacé).
  plan = addExtra(plan, 't', mf1);
  assert.deepEqual(t().extras.map((x) => x.id), [gp2.id, mf1.id]);
  assert.ok(!plan.palanquees.find((p) => p.id === 'p')!.members.some((m) => m.id === mf1.id));
  assert.equal(plan.unassigned.length, 0);
  assert.equal(t().members.length, 4, 'toujours 4 élèves, 7 personnes');
  assert.deepEqual(validate(t()), []);
  // Déjà encadrant supplémentaire ici : rien ne change.
  assert.equal(addExtra(plan, 't', mf1), plan);
  // Jamais en exploration, jamais un simple plongeur.
  assert.equal(addExtra(start, 'p', gp2), start);
  assert.equal(addExtra(start, 't', diverOf('N3', 'P3')), start);
  // Retiré comme les autres, par « Déplacer » : l’autre reste.
  plan = moveDiver(plan, mf1, 'unassigned');
  assert.deepEqual(t().extras.map((x) => x.id), [gp2.id]);
  assert.deepEqual(plan.unassigned.map((u) => u.diver.id), [mf1.id]);
  assert.equal(t().kind, 'teaching');
  // Les réglages du jour suivent chacun d’eux ; supprimer la palanquée les libère tous.
  plan = addExtra(plan, 't', mf1);
  const renamed = refreshDivers(plan, [{ ...mf1, name: 'MF1 bis' }]);
  assert.deepEqual(renamed.palanquees.find((p) => p.id === 't')!.extras.map((x) => x.name), ['GP2', 'MF1 bis']);
  const freed = deletePalanquee(plan, 't').unassigned.map((u) => u.diver.id);
  assert.ok([gp2.id, mf1.id].every((id) => freed.includes(id)));
  assert.equal(freed.length, 7);
  // En exploration, ils n’existent pas : tous deux plongent dans l’effectif.
  const noStudent: Plan = { palanquees: [{ id: 'n', kind: 'teaching', guide: diverOf('E3', 'MF1'), extras: [gp2, mf1], members: [diverOf('N2', 'P2')] }], unassigned: [] };
  const explo = setType(noStudent, 'n', 'exploration').palanquees[0]!;
  assert.deepEqual(explo.extras, []);
  assert.deepEqual(explo.members.map((m) => m.id), ['N2', gp2.id, mf1.id]);
});

test('changer de type : l’encadrant supplémentaire reste en formation, redevient plongeur en exploration', () => {
  const e3 = diverOf('E3', 'MF1');
  const sup = diverOf('Sup', 'N4');
  const n1 = diverOf('N1', 'P1');
  // Une formation sans élève FN# (le DP peut la repasser en exploration).
  const plan: Plan = { palanquees: [{ id: 't', kind: 'teaching', guide: e3, extras: [sup], members: [n1] }], unassigned: [] };
  const explo = setType(plan, 't', 'exploration').palanquees[0]!;
  assert.equal(explo.kind, 'guided');
  assert.deepEqual(explo.extras, []);
  assert.deepEqual(explo.members.map((m) => m.id), [n1.id, sup.id], 'il plonge dans l’effectif');
  assert.deepEqual(validate(explo), []);
  // Avec un autonome à la place du N1, l'encadrant plonge en autonome avec eux : palanquée autonome.
  const autos = setType({ palanquees: [{ id: 'a', kind: 'teaching', guide: e3, extras: [sup], members: [diverOf('N2', 'P2')] }], unassigned: [] }, 'a', 'exploration').palanquees[0]!;
  assert.equal(autos.kind, 'autonomous');
  assert.equal(autos.members.length, 3);
  // Une ancienne exploration avec un plongeur supplémentaire, passée en formation : il reste à sa place.
  const old: Plan = { palanquees: [{ id: 'o', kind: 'guided', guide: e3, extras: [sup], members: [n1] }], unassigned: [] };
  const teaching = setType(old, 'o', 'teaching').palanquees[0]!;
  assert.equal(teaching.kind, 'teaching');
  assert.equal(teaching.guide?.id, e3.id);
  assert.deepEqual(teaching.extras.map((x) => x.id), [sup.id]);
  assert.deepEqual(teaching.members.map((m) => m.id), [n1.id]);
  // Avec un élève FN#, pas d’exploration : la formation et son encadrant supplémentaire restent tels quels.
  const withStudent: Plan = { palanquees: [{ id: 's', kind: 'teaching', guide: e3, extras: [sup], members: [diverOf('F', 'P1', 'FN2')] }], unassigned: [] };
  const kept = setType(withStudent, 's', 'exploration').palanquees[0]!;
  assert.equal(kept.kind, 'teaching');
  assert.deepEqual(kept.extras.map((x) => x.id), [sup.id]);
});

test('un E1 seul ouvre une palanquée comme plongeur', () => {
  const ini = diverOf('Ini', 'Initiateur', 'N2');
  const fresh = moveDiver({ palanquees: [], unassigned: [{ diver: ini, reason: '' }] }, ini, 'new').palanquees[0]!;
  assert.equal(fresh.guide, null, 'un E1 seul n’encadre pas en exploration');
  assert.deepEqual(fresh.members.map((m) => m.id), [ini.id]);
});

test('changer d’encadrant : l’ancien prend la place laissée quand il le peut, sinon il redevient disponible', () => {
  const a = diverOf('E3a', 'MF1');
  const b = diverOf('E3b', 'MF1');
  const n1 = (k: string) => diverOf(k, 'P1');
  const base: Plan = {
    palanquees: [
      { id: 'p1', kind: 'guided', guide: a, extras: [], members: [n1('x1'), n1('x2')] },
      { id: 'p2', kind: 'guided', guide: b, extras: [], members: [n1('y1'), n1('y2')] },
    ],
    unassigned: [],
  };
  // Deux E3 échangent leurs palanquées en un seul déplacement.
  const swapped = assignGuide(base, 'p2', a);
  assert.equal(swapped.palanquees.find((p) => p.id === 'p2')!.guide?.id, a.id);
  assert.equal(swapped.palanquees.find((p) => p.id === 'p1')!.guide?.id, b.id);
  assert.equal(swapped.unassigned.length, 0);

  // Un E3 qui forme des FN3 va remplacer un E2 : l’E2 ne peut pas reprendre des FN3, il devient disponible.
  const e2 = diverOf('E2', 'Initiateur', 'N4');
  const fn3 = [diverOf('F3a', 'N2', 'FN3'), diverOf('F3b', 'N2', 'FN3')];
  const fn1 = [diverOf('F1a', 'FN1'), diverOf('F1b', 'FN1')];
  const teaching: Plan = {
    palanquees: [
      { id: 't1', kind: 'teaching', guide: a, extras: [], members: fn3 },
      { id: 't2', kind: 'teaching', guide: e2, extras: [], members: fn1 },
    ],
    unassigned: [],
  };
  const moved = assignGuide(teaching, 't2', a);
  assert.equal(moved.palanquees.find((p) => p.id === 't2')!.guide?.id, a.id);
  assert.equal(moved.palanquees.find((p) => p.id === 't1')!.guide, null, 'les FN3 attendent un enseignant');
  assert.deepEqual(moved.unassigned.map((u) => u.diver.id), [e2.id]);
});

test('F# : seulement les formations au-dessus du niveau du plongeur', () => {
  const menu = (...labels: string[]) => trainingMenuFor(aptitudesFromLabels(labels)).flatMap((g) => g.options.map((o) => o.value));
  assert.deepEqual(menu(), ['FN1', 'FN2', 'FPA20', 'FPE40', 'FN3', 'FPA40', 'FPE60', 'FPA60', 'FN4'], 'sans niveau : tout');
  assert.deepEqual(menu('P1'), ['FN2', 'FPA20', 'FPE40', 'FN3', 'FPA40', 'FPE60', 'FPA60', 'FN4']);
  assert.deepEqual(menu('PA20'), ['FN2', 'FPE40', 'FN3', 'FPA40', 'FPE60', 'FPA60', 'FN4'], 'un PA20 ne voit jamais le Niveau 1');
  assert.deepEqual(menu('PE40'), ['FN2', 'FPA20', 'FN3', 'FPA40', 'FPE60', 'FPA60', 'FN4']);
  assert.deepEqual(menu('P2'), ['FN3', 'FPA40', 'FPE60', 'FPA60', 'FN4']);
  assert.deepEqual(menu('P2', 'PA40'), ['FN3', 'FPE60', 'FPA60', 'FN4']);
  assert.deepEqual(menu('P3'), ['FN4']);
});

test('encadrant : jamais en formation, ni F# choisi, ni prépa VPDive', () => {
  const r = { ...entry('e', 'Encadrant', ['P4']), training: ['Prépa N4'] };
  const [d] = rosterToDivers([r], { training: { e: 'FN4' } });
  assert.equal(d!.training, 0);
  assert.deepEqual(d!.labels, ['P4']);
});

test('aptitudes forçables : PA12 et PE60 · PA40 se lisent comme elles s’écrivent', () => {
  assert.ok(PREROGATIVE_OPTIONS.divers.includes('PA12'));
  assert.ok(PREROGATIVE_OPTIONS.divers.includes('PE60 · PA40'));
  const [pa12, pe60] = rosterToDivers([entry('a', 'A A', ['P1']), entry('b', 'B B', ['P2'])], { levels: { a: 'PA12', b: 'PE60 · PA40' } });
  assert.deepEqual([pa12!.pe, pa12!.pa], [12, 12]);
  assert.deepEqual([pe60!.pe, pe60!.pa], [60, 40]);
});

test('nouvelle palanquée composée d’un coup : encadrant et plongeurs pris où qu’ils soient', () => {
  const divers = rosterToDivers(roster.slice(0, 5));
  const plan = proposePalanquees(divers);
  const [gaby, anna, bruno] = [divers[0]!, divers[1]!, divers[2]!];
  const next = composePalanquee(plan, divers, { type: 'exploration', guide: gaby, members: [anna, bruno] });
  const fresh = next.palanquees.at(-1)!;
  assert.equal(fresh.guide?.id, gaby.id);
  assert.deepEqual(fresh.members.map((d) => d.id).sort(), [anna.id, bruno.id].sort());
  assert.equal(fresh.kind, 'guided');
  // Chacun à une seule place : retiré de sa palanquée d'avant.
  for (const d of [gaby, anna, bruno]) {
    assert.equal(next.palanquees.filter((x) => [x.guide, ...x.extras, ...x.members].some((m) => m?.id === d.id)).length, 1, d.name);
  }
  // Sans composition encore : les autres restent disponibles.
  const first = composePalanquee(null, divers, { type: 'exploration', guide: null, members: [divers[3]!, divers[4]!] });
  assert.equal(first.palanquees.length, 1);
  assert.equal(first.palanquees[0]!.kind, 'autonomous');
  assert.deepEqual(first.unassigned.map((u) => u.diver.id).sort(), ['1', '2', '3']);
});

test('une prépa VPDive ne compte que pour le niveau visé, jamais comme un brevet d’encadrant', () => {
  const [gp, n2] = rosterToDivers([
    { ...entry('a', 'PREPA Gp', ['Niveau 3']), training: ['Prépa GP'] },
    { ...entry('b', 'FORM Deux', ['Niveau 1']), training: ['FORMATION N2'] },
  ]);
  assert.equal(gp!.guide, null);
  assert.equal(gp!.teach, 0);
  assert.equal(gp!.pe, 60);
  assert.equal(gp!.training, 0);
  assert.equal(n2!.training, 2);
});

test('un enfant reste un enfant : brevet enfant (même avec une prérogative choisie), moins de 14 ans, ou coché hors VPDive', () => {
  const [bronze, twelve, fourteen, guest] = rosterToDivers(
    [
      entry('a', 'BRONZE Bea', ['PBR']),
      entry('b', 'JEUNE Jo', ['Niveau 1'], '', 12),
      entry('c', 'ADO Al', ['Niveau 1'], '', 14),
      guestEntry(newGuest({ firstname: 'Pia', lastname: 'Papier', baptism: false, child: true, comment: '' })!),
    ],
    { levels: { a: 'PE12' } },
  );
  assert.equal(bronze!.child, true);
  assert.equal(bronze!.pe, 12);
  assert.equal(twelve!.child, true);
  assert.equal(fourteen!.child, false);
  assert.equal(guest!.child, true);
});
