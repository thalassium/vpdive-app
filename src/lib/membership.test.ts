import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  caseKey,
  isFfessmLicence,
  checkFor,
  linkFor,
  adhesionView,
  brevetsView,
  buildPeople,
  licenceView,
  viewOf,
  automaticLevels,
  brevetsByLicence,
  hasBrevet,
  brevetCodes,
  sameLevel,
  sameLevelCode,
  parseFfessmBrevets,
  restoreAccents,
  quickFixes,
  arbitrageCases,
  familyCandidates,
  isAdult,
  matchPerson,
  parseFfessmCsv,
  decodeExport,
  seasonOf,
  seasonsCovered,
  tierKind,
  vpdiveInsurance,
  insuranceView,
  haInsurance,
  gapsOf,
  accountView,
  brevetOptions,
  unpaidMembers,
  acceptanceOf,
  strongCandidates,
  type Gap,
  type Match,
  type Person,
  type HaItem,
  type VpMember,
  type VpRecord,
} from './membership';

const item = (over: Partial<HaItem>): HaItem => ({
  id: 1,
  formSeason: 2027,
  tier: 'Adhésion à l\'association ',
  type: 'Membership',
  amount: 2000,
  state: 'Processed',
  date: '2026-09-15T10:00:00+02:00',
  firstName: 'Léa',
  lastName: 'Martin',
  birthDate: '1990-04-02',
  email: 'lea@example.org',
  payerEmail: 'parent@example.org',
  payerName: 'Paul Martin',
  ...over,
});

test('saisons : septembre ouvre la saison suivante ; payée en août, l’adhésion couvre aussi la suivante', () => {
  assert.equal(seasonOf('2026-09-01'), 2027);
  assert.equal(seasonOf('2026-08-31'), 2026);
  assert.deepEqual(seasonsCovered(2026, '2026-08-15'), [2026, 2027]);
  assert.deepEqual(seasonsCovered(2026, '2026-07-31'), [2026]);
  assert.deepEqual(seasonsCovered(2027, '2026-09-02'), [2027]);
});

test('tarifs HelloAsso', () => {
  assert.equal(tierKind('Adhésion à l\'association ', 'Membership'), 'adhesion');
  assert.equal(tierKind('Licence FFESSM ADULTE (+ de 16ans)', 'Membership'), 'licence');
  assert.equal(tierKind('Pass Plongée', 'Membership'), 'pass');
  assert.equal(tierKind('Assurance Individuelle Accidents et Assistance Formule 2', 'Membership'), 'assurance');
  assert.equal(tierKind('', 'Donation'), 'don');
  assert.equal(vpdiveInsurance('Loisir 3 Top'), 'Assurance Loisir 3 TOP');
  assert.equal(vpdiveInsurance('Loisir 1 2026'), 'Assurance Loisir 1');
  assert.equal(vpdiveInsurance('Aucune'), null);
  assert.equal(vpdiveInsurance('Loisir Base'), 'Assurance Loisir 1');
  assert.equal(vpdiveInsurance('Loisir 1 base'), 'Assurance Loisir 1');
});

test('export FFESSM : valeurs lues derrière leurs libellés, accents perdus tolérés', () => {
  const csv = [
    'textBox34,textBox35,textBox3,textBox16,textBox8,textBox17,textBox9,textBox22,textBox10,textBox23,textBox11,textBox24,textBox15,textBox25,textBox1,textBox14',
    'Liste des licences,Du 08/10/2025 au 08/10/2026,Saison,2026/2027,Licence,A-16-733717,Nom,MARTIN Léa,Date de naissance,02/04/1990,Assurance,Loisir 1,Tarification,R�duction Pass Plong�e,Souscription,03/10/2026',
    'Liste des licences,Du 08/10/2025 au 08/10/2026,Saison,2025/2026,Licence,A-27-4336564,Nom,DUPONT Jean,Date de naissance,01/01/1980,Assurance,Aucune,Tarification,Normal,Souscription,03/10/2025',
  ].join('\n');
  const { rows, period } = parseFfessmCsv(csv);
  assert.equal(period, 'Du 08/10/2025 au 08/10/2026');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '2026-10-03', insurance: 'Loisir 1', category: '', pricing: 'Réduction Pass Plongée' });
});

test('export FFESSM en windows-1252 : accents lus (François, Loïc, Benoît…), saison « AAAA-AAAA » acceptée', () => {
  const line = 'Liste des licences,Du 08/10/2025 au 08/10/2026,Saison,2026-2027,Licence,A-16-111111,Nom,FRAN\xc7OIS Lo\xefc,Date de naissance,02/04/1990,Assurance,Loisir 1,Tarification,R\xe9duction Pass Plong\xe9e';
  const cp1252 = Uint8Array.from([...line].map((c) => c.charCodeAt(0)));
  const { rows } = parseFfessmCsv(decodeExport(cp1252));
  assert.equal(rows[0]!.name, 'FRANÇOIS Loïc');
  assert.equal(rows[0]!.pricing, 'Réduction Pass Plongée');
  assert.equal(rows[0]!.season, 2027);
  // Déjà en UTF-8 (réenregistré dans un tableur) : lu tel quel.
  const utf8 = new TextEncoder().encode('Nom,Gaël Benoît Anaïs Jérôme');
  assert.equal(decodeExport(utf8), 'Nom,Gaël Benoît Anaïs Jérôme');
  // Accents déjà perdus dans le fichier : le nom passe aussi par restoreAccents.
  const lost = parseFfessmCsv('Saison,2026/2027,Licence,A-16-222222,Nom,MARTIN L�a');
  assert.equal(lost.rows[0]!.name, 'MARTIN Léa');
});

test('personnes : bénéficiaire et non payeur, adhésion d’août, réunion avec la FFESSM par naissance', () => {
  const items = [
    item({ id: 1 }),
    item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' }),
    item({ id: 3, formSeason: 2026, date: '2026-08-15T10:00:00Z', firstName: 'Tom', lastName: 'Petit', birthDate: '2010-05-05' }),
    item({ id: 4, formSeason: 2026, date: '2026-07-15T10:00:00Z', firstName: 'Old', lastName: 'Member', birthDate: '1970-01-01' }),
    item({ id: 5, state: 'Canceled', firstName: 'Ann', lastName: 'Ulé', birthDate: '1999-09-09' }),
  ];
  const rows = [{ licence: 'A-16-733717', name: 'MARTIN Lea', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' }];
  const people = buildPeople(items, rows, 2027);
  assert.deepEqual(people.map((p) => p.name), ['Léa Martin', 'Tom Petit']);
  const lea = people[0]!;
  assert.equal(lea.key, 'lic:A-16-733717');
  assert.equal(lea.ffessm?.licence, 'A-16-733717');
  assert.ok(lea.ha?.adhesion && lea.ha.licence);
  assert.equal(lea.email, 'lea@example.org', 'l’e-mail de l’adhérent, pas celui du payeur');
  assert.equal(people[1]!.ha?.bonus, true, 'août : adhésion de la saison suivante');
});

test('personnes : des jumeaux (même naissance, même nom) sont réunis chacun à sa licence par le prénom', () => {
  const items = [item({ id: 1, firstName: 'Paul', lastName: 'Durand', birthDate: '2001-06-06' }), item({ id: 2, firstName: 'Pauline', lastName: 'Durand', birthDate: '2001-06-06' })];
  const row = (licence: string, name: string) => ({ licence, name, birthDate: '2001-06-06', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' });
  const people = buildPeople(items, [row('A-1-1', 'DURAND Paul'), row('A-1-2', 'DURAND Pauline')], 2027);
  assert.deepEqual(people.map((p) => [p.name, p.ffessm?.licence, p.joinedByNameOnly]), [['Paul Durand', 'A-1-1', false], ['Pauline Durand', 'A-1-2', false]]);
});

test('rapprochement VPDive : sûr par licence, naissance ou e-mail ; sinon à confirmer ; choix mémorisé', () => {
  const dir: VpMember[] = [
    { id: 'u1', name: 'MARTIN Léa', picture: '' },
    { id: 'u2', name: 'MARTIN Lea', picture: '' },
  ];
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  const [lea] = buildPeople([item({})], [], 2027);
  assert.equal(matchPerson(lea!, dir, {}).status, 'confirm', 'deux homonymes, rien pour trancher');
  const byBirth = matchPerson(lea!, dir, { u2: rec({ birthday: '1990-04-02' }), u1: rec({}) });
  assert.equal(byBirth.status, 'sure');
  assert.equal(byBirth.member?.id, 'u2');
  assert.equal(matchPerson(lea!, dir, { u1: rec({ email: 'PARENT@example.org' }) }).member?.id, 'u1', 'e-mail du parent (mineur)');
  assert.equal(matchPerson(lea!, dir, {}, { uct: 'u1', by: 'Lucas', at: '' }).why, 'choisi par Lucas');
  assert.equal(matchPerson(lea!, dir, {}, { uct: 'none', by: 'Lucas', at: '' }).status, 'missing');
  assert.equal(matchPerson(lea!, [], {}).status, 'missing');
});

test('licence : HelloAsso fait foi ; FFESSM non prise ❌ ; VPDive absente ❌, ancienne date ⚠️, à jour ✅', () => {
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Loisir 2', category: '', pricing: 'Normal' };
  const [lea] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [row], 2027);
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  const marks = (v: ReturnType<typeof licenceView>) => [v.helloasso.mark, v.ffessm.mark, v.vpdive.mark].join(' ');
  assert.equal(marks(licenceView(lea!, rec({}), 2027)), 'ok ok missing');
  assert.equal(licenceView(lea!, rec({}), 2027).helloasso.text, 'Adulte');
  const old = rec({ licences: [{ number: 'A-16-733717', organization: 'F.F.E.S.S.M.', expires: '2026-12-31' }] });
  assert.equal(marks(licenceView(lea!, old, 2027)), 'ok ok diff');
  const fine = rec({ licences: [{ number: 'A16733717', organization: 'F.F.E.S.S.M.', expires: '2027-12-31' }] });
  assert.equal(marks(licenceView(lea!, fine, 2027)), 'ok ok ok');
  const [forgot] = buildPeople([item({ tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [], 2027);
  const v = licenceView(forgot!, null, 2027);
  assert.equal(v.ffessm.mark, 'missing');
});

test('adhésion : saison absente ❌, statut Invité ⚠️, à jour ✅ ; brevets FFESSM comparés aux niveaux VPDive', () => {
  const [lea] = buildPeople([item({})], [{ licence: 'A-1-12345', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' }], 2027);
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  assert.equal(adhesionView(lea!, rec({}), 2027).vpdive.mark, 'missing');
  assert.equal(adhesionView(lea!, rec({ seasons: ['2027'], member: false }), 2027).vpdive.mark, 'diff');
  assert.equal(adhesionView(lea!, rec({ seasons: ['2027'] }), 2027).vpdive.mark, 'ok');
  const brevets = { 'A-1-12345': ['Niveau 2', 'Plongeur Nitrox'] };
  assert.equal(brevetsView(lea!, rec({ levels: ['P - Plongeur(se) Niveau 2 (P2-N2) (P2) F.F.E.S.S.M.', 'P - Plongeur Nitrox (base) (PN) F.F.E.S.S.M.'] }), brevets).vpdive.mark, 'ok');
  assert.equal(brevetsView(lea!, rec({ levels: ['P - Plongeur(se) Niveau 2 (P2-N2)'] }), brevets).vpdive.text, 'manque Plongeur Nitrox');
  assert.equal(brevetsView(lea!, rec({}), brevets).vpdive.mark, 'missing');
  assert.equal(brevetsView(lea!, rec({}), null).ffessm.text, 'export à déposer');
  // Rien dans l'export pour elle (brevet ancien, autre club, ANMP…) : les niveaux de la fiche, sans juger.
  const anmp = brevetsView(lea!, rec({ levels: ['P - Plongeur(se) Niveau 4 (P4-N4) A.N.M.P.', 'P - Plongeur Nitrox (base) (PN) F.F.E.S.S.M.'] }), {});
  assert.deepEqual([anmp.vpdive, anmp.ffessm], [{ mark: 'info', text: 'PN, P4-N4' }, { mark: 'info', text: 'hors export' }]);
  assert.equal(brevetsView(lea!, rec({}), {}).vpdive.mark, 'na', 'fiche sans niveau');
  // Case étroite : les codes courts d'abord, les noms longs se coupent en dernier.
  assert.equal(brevetsView(lea!, rec({ levels: ['EB - Formateur Biologie niveau 1', 'Plongeur Niveau 5 - Directeur de plongée', 'P - Plongeur(se) Niveau 3 (P3-N3)'] }), {}).vpdive.text, 'P5, P3-N3, EB - Formateur Biologie niveau 1');
  // Deux niveaux différents n'ont jamais le même code : la profondeur des aptitudes, la discipline du RIFA, le code entier.
  const distinct = ['P - Plongeur autonome à 40m', 'P-Plongeur autonome à 20m', 'Plongeur Autonome 40m', 'P - Plongeur encadré à 40m', 'P - Réaction et intervention face à un accident - Plongée', 'A - Réaction et intervention face à un accident - Apnée', 'Plongeur Nitrox Confirmé (PN-C-ANMP) A.N.M.P.', 'P - Plongeur Nitrox (base) (PN) F.F.E.S.S.M.'];
  assert.equal(brevetsView(lea!, rec({ levels: distinct }), {}).vpdive.text, 'PN, PA40, PA20, PE40, RIFA-P, RIFA-A, PN-C-ANMP');
  // « (E1 + formation) » est un prérequis : l'enseignant handisub n'est pas un initiateur (E1).
  const teachers = ['P - Initiateur (E1) F.F.E.S.S.M.', 'PSH - Enseignant pour plongeur en situation de handicap modéré (E1 + formation) (EH1 - Technique) F.F.E.S.S.M.', 'PSH - Enseignant handicap (E1 + formation)'];
  assert.equal(brevetsView(lea!, rec({ levels: teachers }), {}).vpdive.text, 'E1, EH1, PSH - Enseignant handicap (E1 + formation)');
  const v = viewOf(lea!, rec({ seasons: ['2027'] }), 2027, null);
  assert.equal(v.licence.vpdive.mark, 'missing');
});

test('export des brevets : plongeur, brevet, date ; comparaison par code avec les niveaux VPDive', () => {
  const csv = [
    'textBox34,textBox35,textBox1,textBox13,textBox4,textBox16,textBox7,textBox9,textBox12,textBox22,textBox11,textBox19,textBox24',
    'Liste des brevets,Du 08/10/2025 au 08/10/2026,Date Obtention,12/05/2026,Niveau,Plongeur Nitrox confirm\ufffd,Plongeur,A-21-942895,Mme,DI SANTO Carla,Moniteur,A-03-000864,MONITEUR Jean',
  ].join('\n');
  const { rows, period } = parseFfessmBrevets(csv);
  assert.equal(period, 'Du 08/10/2025 au 08/10/2026');
  assert.deepEqual(rows, [{ licence: 'A-21-942895', name: 'DI SANTO Carla', brevet: 'Plongeur Nitrox confirmé', obtainedAt: '2026-05-12' }]);
  assert.deepEqual(brevetsByLicence([...rows, ...rows]), { 'A-21-942895': ['Plongeur Nitrox confirmé'] });
  assert.ok(hasBrevet(['P - Plongeur Nitrox Confirmé (PNC) F.F.E.S.S.M.'], 'Plongeur Nitrox confirmé'));
  assert.equal(restoreAccents('Plongeur en autonomie 40 m�tres'), 'Plongeur en autonomie 40 mètres');
  assert.ok(!hasBrevet(['P - Plongeur Nitrox (base) (PN) F.F.E.S.S.M.'], 'Plongeur Nitrox confirme'));
  assert.ok(hasBrevet(['P - Réaction et intervention face à un accident - Plongée (RIFA-P) F.F.E.S.S.M.'], 'RIFA Plongee'));
  assert.ok(hasBrevet(['P - Plongeur(se) Niveau 1 (P1-N1) (P1) F.F.E.S.S.M.'], 'Niveau 1'));
  assert.ok(!hasBrevet(['TSC - Tir sur cible - Tireur Niveau 1 (T1) F.F.E.S.S.M.'], 'Niveau 1'));
  assert.ok(hasBrevet(['P - Plongeur Autonome 40 mètres (PA40)'], 'Plongeur en autonomie 40 metres'));
});

test('table des brevets : le choix des admins prime sur la règle automatique', () => {
  const names = ['P - Plongeur(se) Niveau 1 (P1-N1) (P1) F.F.E.S.S.M.', 'P-Plongeur Niveau 1 (P1-N1) (P1-ANMP) A.N.M.P.', 'TSC - Tir sur cible - Tireur Niveau 1 (T1) F.F.E.S.S.M.'];
  assert.deepEqual(automaticLevels('Niveau 1', names), names.slice(0, 2));
  const map = { 'Plongeur Or': ['EB - Jeune plongeur bio (PBJ) F.F.E.S.S.M.'] };
  assert.ok(hasBrevet(['EB - Jeune plongeur bio (PBJ)'], 'Plongeur Or', map), 'nom sans la fédération en fin');
  assert.ok(!hasBrevet(['P - Plongeur Or (POR) F.F.E.S.S.M.'], 'Plongeur Or', map), 'la table remplace la règle');
  assert.ok(hasBrevet(['P - Plongeur Or (POR) F.F.E.S.S.M.'], 'Plongeur Or'), 'sans table : règle automatique');
});

test('niveaux : nom tronqué de la fiche = nom du référentiel ; « Niveau n » de plongée seulement', () => {
  const ref = 'P-Plongeur Niveau 4 (P4-N4) (P4-ANMP) A.N.M.P.';
  assert.ok(sameLevel('P-Plongeur Niveau 4 (P4-N4)', ref));
  assert.ok(!sameLevel('Plongeur Nitrox', 'Plongeur Nitrox confirmé (PNC)'), 'le nom court doit finir sur un code');
  assert.ok(!sameLevel('P-Plongeur Niveau 1 (P1-N1)', 'P-Plongeur Niveau 1 (P1-N10) A.N.M.P.'));
  // La table des admins (noms du référentiel) reconnaît le nom tronqué de la fiche.
  assert.ok(hasBrevet(['P-Plongeur Niveau 4 (P4-N4)'], 'Niveau 4', { 'Niveau 4': [ref] }));
  assert.ok(sameLevelCode('P - Plongeur(se) Niveau 2 (P2-N2) (P2)', 'Niveau 2 (P2-N2)'), '« (se) » n’est pas un code');
  // Apnée, hockey, nage, tir… : jamais P2/N2.
  for (const b of ['Apnéiste Niveau 2', 'Hockey subaquatique Niveau 2', 'Nage avec palmes Niveau 2', 'Tireur Niveau 2', 'Handisub Niveau 2', 'Photographe Niveau 2', 'Pêcheur Niveau 2', 'Initiateur Niveau 2'])
    assert.deepEqual(brevetCodes(b), [], b);
  assert.deepEqual(brevetCodes('Niveau 2'), ['P2', 'N2']);
  assert.deepEqual(brevetCodes('Plongeur Niveau 3'), ['P3', 'N3']);
  assert.ok(!hasBrevet(['P - Plongeur(se) Niveau 2 (P2-N2) (P2) F.F.E.S.S.M.'], 'Apnéiste Niveau 2'));
});

test('rapprochement : toujours vers un compte Membre ; un invité homonyme n’est pas proposé', () => {
  const dir: VpMember[] = [
    { id: 'guest', name: 'Stephane SARTORETTO', picture: '' },
    { id: 'member', name: 'Stéphane SARTORETTO', picture: '' },
  ];
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  const [st] = buildPeople([item({ firstName: 'Stéphane', lastName: 'SARTORETTO', birthDate: '1967-12-07' })], [], 2027);
  // Le nom seul propose sans relier (ADR 0001) : le compte Membre seul, pas l'invité.
  const m = matchPerson(st!, dir, { guest: rec({ member: false }), member: rec({}) });
  assert.equal(m.status, 'confirm');
  assert.deepEqual(m.candidates.map((c) => c.id), ['member']);
  // La preuve sur l'invité ne l'emporte pas sur le compte Membre.
  assert.deepEqual(matchPerson(st!, dir, { guest: rec({ member: false, birthday: '1967-12-07' }), member: rec({}) }).candidates.map((c) => c.id), ['member']);
  // Deux comptes Membre homonymes, rien pour trancher : à confirmer, sans l'invité.
  const two = matchPerson(st!, [...dir, { id: 'm2', name: 'SARTORETTO Stéphane', picture: '' }], { guest: rec({ member: false }), member: rec({}), m2: rec({}) });
  assert.equal(two.status, 'confirm');
  assert.deepEqual(two.candidates.map((c) => c.id).sort(), ['m2', 'member']);
});

test('corrections rapides : saison, licence (date ou ajout), assurance, brevets ; jamais sans rapprochement sûr', () => {
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Loisir 2', category: '', pricing: 'Normal' };
  const [lea] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [row], 2027);
  const member = { id: 'u1', name: 'MARTIN Léa', picture: '' };
  const sure = { status: 'sure' as const, member, why: 'même date de naissance', candidates: [] };
  const rec: VpRecord = { email: '', birthday: '', seasons: ['2026'], licences: [{ number: 'A-16-733717', organization: 'F.F.E.S.S.M.', expires: '2026-12-31', id: 7, verified: true }], insurance: '', insuranceYear: null, member: true, levels: [] };
  const fixes = quickFixes(lea!, sure, rec, 2027, ['Niveau 2']);
  assert.deepEqual(fixes.map((f) => [f.kind, f.after]), [['season', '2026/2027'], ['licence', 'jusqu’au 31/12/2027'], ['insurance', 'Assurance Loisir 2 (2026/2027)'], ['brevets', 'Niveau 2']]);
  assert.equal(fixes[1]!.refresh, true);
  assert.equal(fixes[2]!.insurance, 'Assurance Loisir 2');
  // Assurance : l'année seule ancienne suffit ; « Autre » texte libre FFESSM remplacé ; DAN et autres gardées.
  // Année : la saison par son année de début (2026 = 2026/2027).
  assert.equal(fixes[2]!.insuranceYear, 2026);
  const ins = (insurance: string, insuranceYear: number | null) => quickFixes(lea!, sure, { ...rec, insurance, insuranceYear }, 2027).find((f) => f.kind === 'insurance')?.before ?? null;
  assert.equal(ins('Assurance Loisir 2', 2025), 'Assurance Loisir 2 (2025/2026)');
  assert.equal(ins('Assurance Loisir 2', 2026), null);
  assert.equal(ins('Loisir 1 base', 2026), 'Loisir 1 base (2026/2027)');
  assert.equal(ins('DAN SILVER', 2025), null);
  // Licence non vérifiée : c'est quand même une correction rapide, la date se saisit.
  const manual = { ...rec, licences: [{ ...rec.licences[0]!, verified: false }] };
  assert.equal(quickFixes(lea!, sure, manual, 2027).find((f) => f.kind === 'licence')?.refresh, false);
  // Aucune licence FFESSM sur la fiche : à ajouter.
  assert.deepEqual(quickFixes(lea!, sure, { ...rec, licences: [] }, 2027).filter((f) => f.kind === 'licence-add').map((f) => f.after), ['A-16-733717, jusqu’au 31/12/2027']);
  assert.deepEqual(quickFixes(lea!, { ...sure, status: 'confirm', member: null }, rec, 2027), [], 'pas de correction tant que le membre est à confirmer');
});

test('arbitrage : homonymes, parents, absent, invité, licence non prise, autre numéro de licence', () => {
  const [lea] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [], 2027);
  const rec: VpRecord = { email: '', birthday: '', seasons: ['2027'], licences: [], insurance: '', insuranceYear: null, member: false, levels: [] };
  const v = viewOf(lea!, rec, 2027, null);
  const sure = { status: 'sure' as const, member: { id: 'u1', name: 'MARTIN Léa', picture: '' }, why: 'x', candidates: [] };
  assert.deepEqual(arbitrageCases(lea!, sure, rec, v, 2027).map((c) => c.kind), ['not-taken']);
  const nobody = { status: 'missing' as const, member: null, why: '', candidates: [] };
  assert.deepEqual(arbitrageCases(lea!, nobody, null, viewOf(lea!, null, 2027, null), 2027).map((c) => c.kind), ['absent', 'not-taken']);
  const parent = { id: 'p1', name: 'MARTIN Paul', picture: '' };
  assert.deepEqual(arbitrageCases(lea!, nobody, null, viewOf(lea!, null, 2027, null), 2027, [parent]).map((c) => c.kind), ['family', 'not-taken']);
  const decided = { status: 'missing' as const, member: null, why: 'pas dans VPDive, selon Lucas', candidates: [] };
  assert.ok(!arbitrageCases(lea!, decided, null, viewOf(lea!, null, 2027, null), 2027).some((c) => c.kind === 'absent'), 'déjà tranché');
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' };
  const [withLic] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [row], 2027);
  const other = { ...rec, member: true, licences: [{ number: 'A-99-000001', organization: 'F.F.E.S.S.M.', expires: '2027-12-31' }] };
  assert.deepEqual(arbitrageCases(withLic!, sure, other, viewOf(withLic!, other, 2027, null), 2027).map((c) => c.kind), ['licence-other']);
});

test('rapprochement : une naissance différente sur la fiche interdit « sûr » (Jean/Jeanne, Léa/Léa-Marie, père/fils)', () => {
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  // Jean n'est pas Jeanne : pas même un homonyme à départager.
  const [jean] = buildPeople([item({ firstName: 'Jean', lastName: 'Dupont', birthDate: '1980-03-03', email: 'jean@ex.org' })], [], 2027);
  assert.equal(matchPerson(jean!, [{ id: 'j', name: 'DUPONT Jeanne', picture: '' }], { j: rec({}) }).status, 'missing');
  // Seul compte Membre au même nom, mais né en 2010.
  const homonyme = [{ id: 'j', name: 'DUPONT Jean', picture: '' }];
  assert.equal(matchPerson(jean!, homonyme, { j: rec({ birthday: '2010-06-06' }) }).status, 'confirm');
  assert.equal(matchPerson(jean!, homonyme, { j: rec({}) }).status, 'confirm', 'naissance vide sur la fiche : le nom seul ne fait que proposer');
  // Même e-mail, mais pas la même personne (le parent qui a donné son e-mail).
  assert.equal(matchPerson(jean!, homonyme, { j: rec({ birthday: '2010-06-06', email: 'jean@ex.org' }) }).status, 'confirm');
  // Un autre e-mail propre, sans naissance : le nom seul ne suffit plus.
  assert.equal(matchPerson(jean!, homonyme, { j: rec({ email: 'autre@ex.org' }) }).status, 'confirm');
  assert.equal(matchPerson(jean!, homonyme, { j: rec({ email: 'jean@ex.org' }) }).why, 'même e-mail');
  // Léa / Léa-Marie.
  const [lea] = buildPeople([item({})], [], 2027);
  const leaMarie = [{ id: 'lm', name: 'MARTIN Léa-Marie', picture: '' }];
  assert.equal(matchPerson(lea!, leaMarie, { lm: rec({ birthday: '2015-01-01' }) }).status, 'confirm');
  // Père et fils homonymes : un seul compte Membre (le père), même nom exact.
  const [fils] = buildPeople([item({ firstName: 'Jean', lastName: 'Dupont', birthDate: '2008-02-02' })], [], 2027);
  const dir: VpMember[] = [
    { id: 'pere', name: 'DUPONT Jean', picture: '' },
    { id: 'fils', name: 'Jean DUPONT', picture: '' },
  ];
  const m = matchPerson(fils!, dir, { pere: rec({ birthday: '1975-05-05' }), fils: rec({ member: false }) });
  assert.equal(m.status, 'confirm');
  assert.equal(matchPerson(fils!, dir.slice(0, 1), { pere: rec({ birthday: '1975-05-05' }) }).status, 'confirm', 'même nom (accents près) : pas sûr non plus');
  // Même licence, mais naissance différente : à confirmer aussi (erreur de saisie à regarder).
  const row = { licence: 'A-16-1', name: 'DUPONT Jean', birthDate: '2008-02-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' };
  const [lic] = buildPeople([], [row], 2027);
  const withLic = rec({ birthday: '1975-05-05', licences: [{ number: 'A-16-1', organization: 'F.F.E.S.S.M.', expires: '' }] });
  assert.equal(matchPerson(lic!, dir.slice(0, 1), { pere: withLic }).status, 'confirm');
  assert.equal(matchPerson(lic!, dir.slice(0, 1), { pere: { ...withLic, birthday: '2008-02-02' } }).why, 'même n° de licence');
});

test('rapprochement : choix mémorisé vers un membre sorti de l’annuaire = « choix obsolète », jamais sûr', () => {
  const [lea] = buildPeople([item({})], [], 2027);
  const dir: VpMember[] = [{ id: 'u1', name: 'MARTIN Léa', picture: '' }];
  const rec: VpRecord = { email: '', birthday: '1990-04-02', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [] };
  const m = matchPerson(lea!, dir, { u1: rec }, { uct: 'parti', by: 'Lucas', at: '' });
  assert.equal(m.status, 'confirm');
  assert.deepEqual(m.candidates.map((c) => c.id), ['u1']);
  assert.match(m.obsolete ?? '', /choix obsolète/);
  assert.equal(matchPerson(lea!, [], {}, { uct: 'parti', by: 'Lucas', at: '' }).status, 'missing');
});

test('licence VPDive sans ligne FFESSM : la plus récente, « expirée le … », jamais « autre n° »', () => {
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: ['2027'], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  const [lea] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [], 2027);
  const old = rec({
    licences: [
      { number: 'A-16-733717', organization: 'F.F.E.S.S.M.', expires: '2024-12-31' },
      { number: 'A-16-733717', organization: 'F.F.E.S.S.M.', expires: '2025-12-31' },
    ],
  });
  const v = licenceView(lea!, old, 2027);
  assert.deepEqual([v.vpdive.mark, v.vpdive.text], ['diff', 'expirée le 31/12/2025']);
  assert.equal(licenceView(lea!, rec({ licences: [{ number: 'A-16-733717', organization: 'F.F.E.S.S.M.', expires: '2026-12-31' }] }), 2027).vpdive.text, 'jusqu’au 31/12/2026');
  const sure = { status: 'sure' as const, member: { id: 'u1', name: 'MARTIN Léa', picture: '' }, why: 'x', candidates: [] };
  assert.ok(!arbitrageCases(lea!, sure, old, viewOf(lea!, old, 2027, null), 2027).some((c) => c.kind === 'licence-other'));
});

test('même numéro de licence deux fois sur la fiche : celle qui finit le plus tard', () => {
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' };
  const [lea] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [row], 2027);
  const r: VpRecord = {
    email: '', birthday: '', seasons: ['2027'], insurance: '', insuranceYear: null, member: true, levels: [],
    licences: [
      { number: 'A-16-733717', organization: 'F.F.E.S.S.M.', expires: '2025-12-31', id: 1 },
      { number: 'A16733717', organization: 'F.F.E.S.S.M.', expires: '2027-12-31', id: 2 },
    ],
  };
  assert.equal(licenceView(lea!, r, 2027).vpdive.mark, 'ok');
  const sure = { status: 'sure' as const, member: { id: 'u1', name: 'MARTIN Léa', picture: '' }, why: 'x', candidates: [] };
  assert.ok(!quickFixes(lea!, sure, r, 2027).some((f) => f.kind === 'licence'), 'la plus récente est à jour : rien à corriger');
});

test('clés : la clé HelloAsso reste connue quand la licence apparaît ; choix et validations retrouvés sous lic: puis ha:', () => {
  const [before] = buildPeople([item({})], [], 2027);
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' };
  const [after] = buildPeople([item({})], [row], 2027);
  assert.equal(after!.key, 'lic:A-16-733717');
  assert.equal(after!.haKey, before!.key);
  const chosen = { uct: 'u1', by: 'Lucas', at: '2026-09-20T10:00:00Z' };
  assert.deepEqual(linkFor(after!, { [before!.key]: chosen }, 2027), { key: before!.key, link: chosen });
  const newer = { uct: 'u2', by: 'Marie', at: '2026-10-01T10:00:00Z' };
  assert.equal(linkFor(after!, { [before!.key]: chosen, [after!.key]: newer }, 2027)?.link.uct, 'u2', 'lic: d’abord');
  // « Pas dans VPDive » d'une saison passée ne vaut plus ; d'un admin de cette saison, si.
  assert.equal(linkFor(after!, { [after!.key]: { uct: 'none', by: 'Lucas', at: '2025-10-01T10:00:00Z' } }, 2027), null);
  assert.equal(linkFor(after!, { [after!.key]: { uct: 'none', by: 'Lucas', at: '2026-10-01T10:00:00Z' } }, 2027)?.link.uct, 'none');
  assert.equal(linkFor(after!, { [after!.key]: { uct: 'u1', by: 'Lucas', at: '2024-10-01T10:00:00Z' } }, 2027)?.link.uct, 'u1', 'un membre choisi reste choisi');
  // Validations : par saison.
  const check = (at: string) => ({ by: 'Lucas', at, comment: '' });
  assert.equal(caseKey(after!, 'unpaid', 2027), 'lic:A-16-733717|2027|unpaid');
  assert.equal(checkFor(after!, 'unpaid', 2027, { 'lic:A-16-733717|2026|unpaid': check('2025-10-01T10:00:00Z') }).check, undefined, 'autre saison');
  assert.equal(checkFor(after!, 'unpaid', 2027, { [`${before!.key}|2027|unpaid`]: check('2026-09-20T10:00:00Z') }).key, `${before!.key}|2027|unpaid`, 'sous la clé HelloAsso');
  // Ancienne clé sans saison : comptée si elle a été posée pendant la saison.
  assert.ok(checkFor(after!, 'unpaid', 2027, { 'lic:A-16-733717|unpaid': check('2026-10-01T10:00:00Z') }).check);
  assert.equal(checkFor(after!, 'unpaid', 2027, { 'lic:A-16-733717|unpaid': check('2026-03-01T10:00:00Z') }).check, undefined);
  assert.equal(checkFor(after!, 'unpaid', 2027, {}).key, 'lic:A-16-733717|2027|unpaid');
});

test('validations par saison : la clé passe le contrôle du serveur (server/handler.ts, lu tel quel)', () => {
  const src = readFileSync(new URL('../../server/handler.ts', import.meta.url), 'utf8');
  const m = /action === 'arbitrage_checks'[\s\S]*?if \(!\/(.+?)\/\.test\(key\)\)/.exec(src);
  assert.ok(m, 'contrôle de la clé introuvable dans handler.ts');
  const re = new RegExp(m[1]!);
  const [lea] = buildPeople([item({})], [], 2027);
  assert.ok(re.test(caseKey({ key: 'lic:A-16-733717' }, 'unpaid', 2027)));
  assert.ok(re.test(caseKey(lea!, 'insurance-missing', 2027)), lea!.key);
  assert.ok(re.test(caseKey({ key: 'lic:A-16-1' }, 'licence-other', 2027)));
});

test('assurance payée sur HelloAsso ⇒ dans VPDive : correction rapide si sûre, sinon arbitrage ; DAN jamais remplacée', () => {
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: ['2027'], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  const sure = { status: 'sure' as const, member: { id: 'u1', name: 'MARTIN Léa', picture: '' }, why: 'x', candidates: [] };
  const paid = item({ id: 3, tier: 'Assurance Individuelle Accidents et Assistance Formule 2' });
  const [lea] = buildPeople([item({}), paid], [], 2027);
  const kinds = (r: VpRecord, m: Match = sure) => arbitrageCases(lea!, m, r, viewOf(lea!, r, 2027, null), 2027).map((c) => c.kind);
  // Pas d'assurance sur la fiche : diagnostic ❌, correction rapide (année = début de saison), pas d'arbitrage.
  const none = rec({});
  assert.deepEqual([insuranceView(lea!, none, 2027).helloasso.text, insuranceView(lea!, none, 2027).vpdive.mark], ['Loisir 2', 'missing']);
  const fix = quickFixes(lea!, sure, none, 2027).find((f) => f.kind === 'insurance');
  assert.deepEqual([fix?.insurance, fix?.insuranceYear], ['Assurance Loisir 2', 2026]);
  assert.ok(!kinds(none).includes('insurance-missing'));
  // DAN : signalée, jamais remplacée, à arbitrer.
  const dan = rec({ insurance: 'DAN SILVER', insuranceYear: 2026 });
  assert.equal(insuranceView(lea!, dan, 2027).vpdive.mark, 'diff');
  assert.ok(!quickFixes(lea!, sure, dan, 2027).some((f) => f.kind === 'insurance'));
  assert.ok(kinds(dan).includes('insurance-missing'));
  // Une autre assurance FFESSM de la saison : présente.
  assert.ok(!kinds(rec({ insurance: 'Assurance Loisir 1', insuranceYear: 2026 })).includes('insurance-missing'));
  assert.equal(insuranceView(lea!, rec({ insurance: 'Assurance Loisir 2', insuranceYear: 2026 }), 2027).vpdive.mark, 'ok');
  // Formule illisible : pas de correction rapide, arbitrage.
  const [odd] = buildPeople([item({}), item({ id: 3, tier: 'Assurance complémentaire' })], [], 2027);
  assert.ok(!quickFixes(odd!, sure, none, 2027).some((f) => f.kind === 'insurance'));
  assert.deepEqual(arbitrageCases(odd!, sure, none, viewOf(odd!, none, 2027, null), 2027).map((c) => c.kind), ['insurance-missing']);
  // Ligne FFESSM « Aucune » : la FFESSM fait foi, pas d'écriture ; arbitrage (à prendre sur Mon Club).
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' };
  const [taken] = buildPeople([item({}), paid], [row], 2027);
  assert.equal(insuranceView(taken!, none, 2027).ffessm.mark, 'diff');
  assert.ok(!quickFixes(taken!, sure, none, 2027).some((f) => f.kind === 'insurance'));
  // Rien à corriger dans VPDive tant qu'elle n'est pas prise : à régler sur Mon Club seulement.
  assert.deepEqual(arbitrageCases(taken!, sure, none, viewOf(taken!, none, 2027, null), 2027).map((c) => c.kind).filter((k) => k.startsWith('insurance')), ['insurance-fed']);
  assert.equal(haInsurance('Assurance Formule 3 Top'), 'Loisir 3 Top');
});

test('parents : même nom de famille ou payeur HelloAsso ; un seul compte au même nom (accents près) est sûr', () => {
  const [tom] = buildPeople([item({ firstName: 'Tom', lastName: 'Petit', birthDate: '2012-05-05', payerName: 'Claire Durand' })], [], 2027);
  const dir: VpMember[] = [
    { id: 'a', name: 'PETIT Marc', picture: '' },
    { id: 'b', name: 'DURAND Claire', picture: '' },
    { id: 'c', name: 'MARTIN Léa', picture: '' },
  ];
  const now = new Date(2026, 11, 22);
  assert.deepEqual(familyCandidates(tom!, dir, {}, now).map((m) => m.id), ['b', 'a'], 'le payeur d’abord, puis le même nom');
  assert.deepEqual(familyCandidates({ ...tom!, birthDate: '1980-05-05' }, dir, {}, now), [], 'un adulte n’est pas rattaché à un parent');
  assert.equal(familyCandidates({ ...tom!, birthDate: '' }, dir, {}, now).length, 2, 'naissance inconnue : proposé');
  assert.deepEqual(['2008-12-22', '2008-12-23', ''].map((d) => isAdult(d, now)), [true, false, false], 'le jour des 18 ans, la veille, inconnu');
  const linked = matchPerson(tom!, dir, {}, { uct: 'b', by: 'Lucas', at: '', relation: 'parent' });
  assert.equal(linked.status, 'missing');
  assert.equal(linked.parent?.id, 'b');
  const [adrien] = buildPeople([item({ firstName: 'Adrien', lastName: 'Cheminee', birthDate: '1985-01-01' })], [], 2027);
  const one = [{ id: 'x', name: 'CHEMINÉE Adrien', picture: '' }];
  const rec: VpRecord = { email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: false, levels: [] };
  assert.equal(matchPerson(adrien!, one, { x: rec }).status, 'confirm', 'même nom, accents près : proposé, pas relié');
});

test('licence FFESSM : même règle que le suivi des documents (numéro sous toutes ses formes, organisation qui fait foi)', () => {
  for (const number of ['A 26 123456', 'A-26-1234567', 'a261045719']) assert.equal(isFfessmLicence({ organization: '', number }), true, number);
  assert.equal(isFfessmLicence({ organization: 'A.N.M.P.', number: 'A-26-123456' }), false);
});

test('rapprochement V2 : chaque information en écart porte une action (correction, cas ou signalement), une information conforme aucune', () => {
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Loisir 2', category: '', pricing: 'Normal' };
  const [lea] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [row], 2027);
  const sure = { status: 'sure' as const, member: { id: 'u1', name: 'MARTIN Léa', picture: '' }, why: 'même n° de licence', candidates: [] };
  const upToDate: VpRecord = { email: '', birthday: '', seasons: ['2027'], licences: [{ number: 'A-16-733717', organization: 'FFESSM', expires: '2027-12-31', id: 7 }], insurance: 'Assurance Loisir 2', insuranceYear: 2026, member: true, levels: [] };
  const gaps = (r: VpRecord | null, m: Match = sure) => {
    const view = viewOf(lea!, r, 2027, null);
    return gapsOf({ match: m, view, fixes: quickFixes(lea!, m, r, 2027), cases: arbitrageCases(lea!, m, r, view, 2027) });
  };
  assert.deepEqual(gaps(upToDate), []);
  // Saison absente, licence ancienne, assurance d'une autre saison : une correction chacune, dans sa colonne.
  const old: VpRecord = { ...upToDate, seasons: ['2026'], licences: [{ ...upToDate.licences[0]!, expires: '2026-12-31' }], insuranceYear: 2025 };
  assert.deepEqual(gaps(old).map((g) => [g.field, g.kind]), [['licence', 'fix-licence'], ['adhesion', 'fix-season'], ['insurance', 'fix-insurance']]);
  // Statut Invité : à passer en Membre, sous la clé d'avant (un écart déjà ignoré le reste).
  assert.deepEqual(gaps({ ...upToDate, member: false }).map((g) => [g.field, g.kind]), [['adhesion', 'guest']]);
  // Assurance prise à la FFESSM, une autre (DAN) dans VPDive : l'appli ne la remplace pas, aucun cas ne la couvre : l'écart est signalé.
  const dan: VpRecord = { ...upToDate, insurance: 'DAN SILVER' };
  assert.deepEqual(gaps(dan).map((g) => [g.field, g.kind]), [['insurance', 'gap-insurance']]);
  // Homonymes : à relier.
  const confirm = { status: 'confirm' as const, member: null, why: '', candidates: [sure.member] };
  assert.deepEqual(gaps(null, confirm).map((g) => g.field), ['link']);
});

test('rapprochement : un écart ignoré revient si les valeurs changent', () => {
  const p = { key: 'lic:A-1' };
  const g = (sig: string): Gap => ({ field: 'licence', kind: 'fix-licence', sig });
  const checks = { 'lic:A-1|2027|fix-licence': { by: 'Lucas', at: '2026-10-01T10:00:00Z', comment: '', sig: 'a' } };
  assert.ok(acceptanceOf(p, g('a'), 2027, checks).check);
  assert.equal(acceptanceOf(p, g('b'), 2027, checks).check, undefined);
});

test('noté sur la saison dans VPDive sans rien payer : dans la liste, saison à retirer ; pas les comptes déjà reconnus', () => {
  const e = (uct: string, name: string, seasons: string[]) => ({ uct, name, lastName: '', picture: '', licence: '', email: '', birthday: '', seasons });
  const index = [e('u1', 'MARTIN Léa', ['2027']), e('u2', 'DURAND Paul', ['2027', '2026']), e('u3', 'PETIT Marc', ['2026'])];
  const extra = unpaidMembers(index, new Set(['u1']), [], 2027);
  assert.deepEqual(extra.map((p) => p.uct), ['u2']);
  assert.deepEqual(unpaidMembers(index, new Set(['u1']), extra, 2027), [], 'jamais deux lignes sous la même clé');
  const paul = extra[0]!;
  const sure: Match = { status: 'sure', member: { id: 'u2', name: 'DURAND Paul', picture: '' }, why: '', candidates: [] };
  const r: VpRecord = { email: '', birthday: '', seasons: ['2027', '2026'], licences: [], insurance: '', insuranceYear: null, member: true, levels: [] };
  const view = viewOf(paul, r, 2027, null);
  const gaps = gapsOf({ match: sure, view, fixes: quickFixes(paul, sure, r, 2027), cases: arbitrageCases(paul, sure, r, view, 2027) });
  assert.deepEqual(gaps.map((g) => [g.kind, g.fix?.before]), [['season-unpaid', '2026/2027, Membre']]);
  assert.deepEqual([view.licence.helloasso.mark, view.licence.vpdive.mark], ['na', 'na'], 'rien à dire de sa licence');
});

test('compte : le sien, à relier, à rattacher, celui d’un parent (nommé), ou aucun', () => {
  const [lea] = buildPeople([item({})], [], 2027);
  const paul = { id: 'p', name: 'MARTIN Paul', picture: '' };
  const none: Match = { status: 'missing', member: null, why: '', candidates: [] };
  const vp = (m: Match, family: VpMember[] = []) => accountView(lea!, m, family).vpdive;
  assert.deepEqual(vp({ ...none, status: 'sure', member: paul }), { mark: 'ok', text: 'MARTIN Paul' });
  assert.deepEqual(vp({ ...none, status: 'confirm', candidates: [paul] }), { mark: 'diff', text: 'À relier' });
  assert.deepEqual(vp(none, [paul]), { mark: 'diff', text: 'À rattacher' });
  assert.deepEqual(vp({ ...none, parent: paul }), { mark: 'na', text: 'Compte de MARTIN Paul' }, 'rattaché : plus rien à faire');
  assert.deepEqual(vp(none), { mark: 'missing', text: 'Aucun' });
  assert.deepEqual([accountView(lea!, none, []).helloasso.mark, accountView(lea!, none, []).ffessm.mark], ['ok', 'na']);
});

test('assurance : HelloAsso et la FFESSM se contredisent, la case FFESSM le montre et VPDive suit la FFESSM', () => {
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Loisir 1', category: '', pricing: 'Normal' };
  const [lea] = buildPeople([item({}), item({ id: 3, tier: 'Assurance Formule 2' })], [row], 2027);
  const r: VpRecord = { email: '', birthday: '', seasons: ['2027'], licences: [], insurance: 'Assurance Loisir 1', insuranceYear: 2026, member: true, levels: [] };
  const v = insuranceView(lea!, r, 2027);
  assert.deepEqual([v.helloasso.mark, v.ffessm.mark, v.vpdive.mark], ['ok', 'diff', 'ok']);
});

test('brevets : plusieurs niveaux VPDive possibles sont proposés au choix', () => {
  const cap = (id: string, name: string) => ({ id, name, group: 'F.F.E.S.S.M.' });
  const catalog = [cap('l_1', 'P - Plongeur(se) Niveau 2 (P2-N2)'), cap('l_2', 'Plongeur Niveau 2 bis (P2-N2)'), cap('l_3', 'P - Plongeur(se) Niveau 3 (P3-N3)')];
  assert.deepEqual(brevetOptions('Niveau 2', {}, catalog).map((c) => c.id), ['l_1', 'l_2']);
  assert.deepEqual(brevetOptions('Niveau 2', { 'Niveau 2': [catalog[2]!.name] }, catalog).map((c) => c.id), ['l_3']);
});

test('rapprochement V2 : le compte VPDive trouvé par la licence, puis l’e-mail, puis la naissance avec un nom proche, même sous un autre nom', () => {
  const row = { licence: 'A-16-733717', name: 'MARTIN Léa', birthDate: '1990-04-02', season: 2027, subscribedAt: '', insurance: 'Aucune', category: '', pricing: 'Normal' };
  const [lea] = buildPeople([item({})], [row], 2027);
  const e = (uct: string, over: object) => ({ uct, name: 'X', picture: '', licence: '', email: '', birthday: '', seasons: [], ...over });
  const index = [
    e('lic', { name: 'DURAND Léa', licence: 'A16-733717' }),
    e('mail', { name: 'Léa Durand-Martin', email: 'LEA@example.org' }),
    e('birth', { name: 'Léa MARTINS', birthday: '1990-04-02' }),
    e('twin', { name: 'Paul MARTIN', birthday: '1990-04-02' }),
  ];
  assert.deepEqual(strongCandidates(lea!, index).map((m) => m.id), ['lic']);
  assert.deepEqual(strongCandidates(lea!, index.slice(1)).map((m) => m.id), ['mail']);
  assert.deepEqual(strongCandidates(lea!, index.slice(2)).map((m) => m.id), ['birth']);
  assert.deepEqual(strongCandidates(lea!, index.slice(3)), []);
  // Le même e-mail sur deux comptes (un parent et son enfant) : pas une preuve.
  assert.deepEqual(strongCandidates(lea!, [index[1]!, e('kid', { email: 'lea@example.org' })]), []);
});

test('rapprochement V2 : nom et naissance différents dans VPDive sont signalés, pas l’e-mail ; un lien accepté revient si les candidats changent', () => {
  const [lea] = buildPeople([item({})], [], 2027);
  const member = { id: 'u1', name: 'DURAND Léa', picture: '' };
  const chosen = { status: 'sure' as const, member, why: 'choisi par Lucas', candidates: [] };
  const r: VpRecord = { email: 'lea.durand@example.org', birthday: '1990-04-03', seasons: ['2027'], licences: [], insurance: '', insuranceYear: null, member: true, levels: [] };
  const identity = arbitrageCases(lea!, chosen, r, viewOf(lea!, r, 2027, null), 2027).filter((c) => c.kind === 'identity');
  assert.equal(identity.length, 1);
  assert.match(identity[0]!.text, /DURAND Léa/);
  assert.match(identity[0]!.text, /03\/04\/1990/);
  assert.doesNotMatch(identity[0]!.text, /@/);
  const same = { ...r, email: 'lea@example.org', birthday: '1990-04-02' };
  assert.deepEqual(arbitrageCases(lea!, { ...chosen, member: { ...member, name: 'MARTIN Léa' } }, same, viewOf(lea!, same, 2027, null), 2027).filter((c) => c.kind === 'identity'), []);
  const sig = (candidates: VpMember[]) => {
    const m = { status: 'confirm' as const, member: null, why: '', candidates };
    const view = viewOf(lea!, null, 2027, null);
    return gapsOf({ match: m, view, fixes: [], cases: arbitrageCases(lea!, m, null, view, 2027) }).find((g) => g.field === 'link')!.sig;
  };
  assert.notEqual(sig([member]), sig([member, { id: 'u2', name: 'MARTIN Léa', picture: '' }]));
  // Un enfant à rattacher, ignoré : il revient si un autre parent possible apparaît.
  const parentSig = (family: VpMember[]) => {
    const m = { status: 'missing' as const, member: null, why: '', candidates: [] };
    const view = viewOf(lea!, null, 2027, null);
    return gapsOf({ match: m, family, view, fixes: [], cases: arbitrageCases(lea!, m, null, view, 2027, family) }).find((g) => g.field === 'link')!.sig;
  };
  assert.notEqual(parentSig([member]), parentSig([member, { id: 'u2', name: 'MARTIN Paul', picture: '' }]));
  assert.equal(parentSig([]), gapsOf({ match: { member: null, candidates: [] }, view: viewOf(lea!, null, 2027, null), fixes: [], cases: [{ kind: 'absent', text: '' }] })[0]!.sig, 'sans parent proposé : la même empreinte qu’avant');
});

test('rapprochement : son propre e-mail prouve le compte même sous un autre nom ; l’e-mail du parent qui paie, non', () => {
  const rec = (over: Partial<VpRecord>): VpRecord => ({ email: '', birthday: '', seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [], ...over });
  // Léa Martin (payée par Paul Martin, e-mail à elle) : compte « DURAND Léa » au même e-mail.
  const [lea] = buildPeople([item({})], [], 2027);
  const durand = [{ id: 'd', name: 'DURAND Léa', picture: '' }];
  assert.equal(matchPerson(lea!, durand, { d: rec({ email: 'lea@example.org' }) }, undefined, durand).why, 'même e-mail');
  // Adulte qui paie pour lui-même : même e-mail que le payeur, mais c'est le sien.
  const [self] = buildPeople([item({ payerEmail: 'lea@example.org', payerName: 'Léa Martin' })], [], 2027);
  assert.equal(matchPerson(self!, durand, { d: rec({ email: 'lea@example.org' }) }, undefined, durand).why, 'même e-mail');
  // Tom, inscrit avec l'e-mail de sa mère qui paie : le compte de la mère n'est pas le sien.
  const [tom] = buildPeople([item({ firstName: 'Tom', lastName: 'Petit', email: 'claire@example.org', payerEmail: 'claire@example.org', payerName: 'Claire Durand' })], [], 2027);
  const claire = [{ id: 'c', name: 'DURAND Claire', picture: '' }];
  assert.equal(matchPerson(tom!, claire, { c: rec({ email: 'claire@example.org' }) }, undefined, claire).status, 'confirm');
});

test('rapprochement : licence prise ailleurs, licence payée introuvable, e-mail différent, brevets de la fiche', () => {
  const sure: Match = { status: 'sure', member: { id: 'u1', name: 'MARTIN Léa', picture: '' }, why: '', candidates: [] };
  const fiche: VpRecord = { email: '', birthday: '1990-04-02', seasons: ['2027'], licences: [], insurance: '', insuranceYear: null, member: true, levels: ['P - Plongeur(se) Niveau 3 (P3-N3)', 'P - Réaction et intervention face à un accident - Plongée'] };
  const held = { ...fiche, licences: [{ number: 'A-20-1', organization: 'FFESSM', expires: '2027-12-31' }] };
  const licence = (p: Person, r: VpRecord | null) => viewOf(p, r, 2027, {}).licence;
  const kinds = (p: Person, r: VpRecord | null, m = sure) => arbitrageCases(p, m, r, viewOf(p, r, 2027, {}), 2027).map((c) => c.kind);
  // Adhésion seule : licencié dans un autre club, rien à signaler, avec ou sans licence sur la fiche.
  const [elsewhere] = buildPeople([item({})], [], 2027);
  for (const r of [fiche, held]) {
    assert.deepEqual(kinds(elsewhere!, r), []);
    assert.equal(licence(elsewhere!, r).helloasso.text, 'autre club');
  }
  // Un deuxième prénom n'est pas un autre nom.
  assert.deepEqual(kinds(elsewhere!, fiche, { ...sure, member: { ...sure.member!, name: 'MARTIN Léa Aline Rose' } }), []);
  assert.deepEqual(kinds(elsewhere!, fiche, { ...sure, member: { ...sure.member!, name: 'MARTIN Paul' } }), ['identity']);
  // Licence payée, absente de l'export : signalée sauf si la fiche en porte une de la saison.
  const [paid] = buildPeople([item({}), item({ id: 2, tier: 'Licence FFESSM ADULTE (+ de 16ans)' })], [], 2027);
  assert.deepEqual(kinds(paid!, fiche), ['not-taken']);
  assert.equal(licence(paid!, fiche).ffessm.mark, 'missing');
  assert.deepEqual(kinds(paid!, held), []);
  assert.deepEqual([licence(paid!, held).ffessm.mark, licence(paid!, held).vpdive.mark], ['na', 'ok']);
  assert.deepEqual(kinds(paid!, null), [], 'fiche pas encore lue');
  // E-mail différent, même nom et même naissance : pas un écart.
  assert.deepEqual(kinds(elsewhere!, { ...fiche, email: 'autre@example.org' }), []);
});

test('à relier : la famille se cherche sur le nom de famille VPDive, pas sur un prénom ; un autre nom né un autre jour n’est pas proposé', () => {
  const [olivier] = buildPeople([item({ firstName: 'Paul', lastName: 'CLAUDE', birthDate: '2015-01-01' })], [], 2027);
  const dir: VpMember[] = [
    { id: 'v', name: 'Claude Roche', picture: '' },
    { id: 's', name: 'Anne Claude', picture: '' },
  ];
  assert.deepEqual(familyCandidates(olivier!, dir, { v: 'Roche', s: 'Claude' }, new Date(2026, 11, 22)).map((m) => m.id), ['s']);
  assert.deepEqual(familyCandidates(olivier!, dir, {}, new Date(2026, 11, 22)).map((m) => m.id), ['s', 'v'], 'nom de famille inconnu : tout mot du nom');
  // Même e-mail (foyer), autre nom, autre naissance : le compte d'un proche, pas le sien.
  const rec = (birthday: string): VpRecord => ({ email: 'lea@example.org', birthday, seasons: [], licences: [], insurance: '', insuranceYear: null, member: true, levels: [] });
  const [yann] = buildPeople([item({ firstName: 'Yann', lastName: 'Moreau', birthDate: '1975-02-03', payerName: 'Julie Moreau' })], [], 2027);
  const julie = { id: 'n', name: 'ROUX Julie', picture: '' };
  assert.deepEqual(matchPerson(yann!, [julie], { n: rec('1981-06-07') }, undefined, [julie]), { status: 'missing', member: null, why: '', candidates: [] });
  // Même nom, naissance mal saisie d'un côté : toujours proposé.
  const [lea] = buildPeople([item({ birthDate: '2203-04-02', payerName: 'Marc Martin' })], [], 2027);
  const account = { id: 'l', name: 'MARTIN Léa', picture: '' };
  assert.equal(matchPerson(lea!, [account], { l: rec('2003-04-02') }, undefined, [account]).status, 'confirm');
});
