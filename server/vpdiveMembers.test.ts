import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { excelDay, exportRows, joinTokens, readXlsx } from './vpdiveMembers.js';

/** Un zip minimal (fichiers compressés, répertoire central), comme le classeur de VPDive. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text, 'utf8'));
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('export des membres VPDive : classeur lu (textes partagés, nombres, cellules vides), en-têtes cherchés, naissance en date', () => {
  const s = ['Liste des membres', 'Licence', 'Nom', 'Prénom', 'Date de naissance', 'Email', 'A-26-1234567', 'MARTIN', 'Léa', 'lea@example.org', 'DUPONT', 'Jean', 'Jean &amp; Co'];
  const shared = `<sst>${s.map((x) => `<si><t>${x}</t></si>`).join('')}</sst>`;
  const c = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
  const sheet = `<worksheet><sheetData>
    <row r="1">${c('A1', 0)}</row>
    <row r="2">${c('C2', 1)}${c('F2', 2)}${c('G2', 3)}${c('I2', 4)}${c('J2', 5)}</row>
    <row r="3">${c('C3', 6)}${c('F3', 7)}${c('G3', 8)}<c r="I3"><v>32965.0</v></c>${c('J3', 9)}</row>
    <row r="4"><c r="C4"/>${c('F4', 10)}${c('G4', 11)}<c r="I4"/>${c('J4', 12)}</row>
  </sheetData></worksheet>`;
  const rows = readXlsx(zip({ 'xl/sharedStrings.xml': shared, 'xl/worksheets/sheet1.xml': sheet }));
  assert.equal(rows[2]![2], 'A-26-1234567');
  assert.deepEqual(exportRows(rows), [
    { name: 'Léa MARTIN', lastName: 'MARTIN', licence: 'A-26-1234567', email: 'lea@example.org', birthday: '1990-04-02', seasons: [] },
    { name: 'Jean DUPONT', lastName: 'DUPONT', licence: '', email: 'jean & co', birthday: '', seasons: [] },
  ]);
  // Saisons : par leur année de fin ; colonne absente ou vide, aucune.
  const head = ['Licence', 'Nom', 'Prénom', 'Date de naissance', 'Email', 'Année(s)'];
  assert.deepEqual(exportRows([head, ['', 'MARTIN', 'Léa', '', '', '2026/2027, 2024/2025'], ['', 'DUPONT', 'Jean', '', '', '']]).map((r) => r.seasons), [['2027', '2025'], []]);
  assert.equal(excelDay('02/04/1990'), '1990-04-02');
  assert.throws(() => exportRows([['n°', 'Nom']]), /introuvables/);
});

test('export des membres VPDive : jeton retrouvé par le nom unique, ou par l’e-mail affiché à la place du nom ; homonymes laissés', () => {
  const rows = [
    { name: 'Léa MARTIN', lastName: 'MARTIN', licence: 'A-26-1', email: 'lea@example.org', birthday: '1990-04-02', seasons: [] },
    { name: 'Alex LEROUX', lastName: 'LEROUX', licence: '', email: 'a1@example.org', birthday: '', seasons: [] },
    { name: 'Alex LEROUX', lastName: 'LEROUX', licence: '', email: 'a2@example.org', birthday: '', seasons: [] },
    { name: 'Sans Nom', lastName: 'Nom', licence: 'A-26-2', email: 'x@example.org', birthday: '', seasons: [] },
  ];
  const list = [
    { uct: 'u1', name: 'MARTIN Lea', picture: '' },
    { uct: 'u2', name: 'LEROUX Alex', picture: '' },
    { uct: 'u3', name: 'Leroux Alex', picture: '' },
    { uct: 'u4', name: 'X@example.org', picture: '' },
  ];
  assert.deepEqual(joinTokens(rows, list).map((x) => [x.uct, x.name, x.licence]), [['u1', 'MARTIN Lea', 'A-26-1'], ['u4', 'Sans Nom', 'A-26-2']]);
});
