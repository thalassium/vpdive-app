import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pdfText } from './pdfText';

test('PDF : lettres hors latin-1 ramenées à leur lettre de base, le latin-1 et la typographie WinAnsi gardés', () => {
  assert.equal(pdfText('Łukasz Kowalczyk, Ștefan Ćosić, Đorđe'), 'Lukasz Kowalczyk, Stefan Cosic, Dorde');
  assert.equal(pdfText('Hélène Cœur, 12 €, ça'), 'Hélène Cœur, 12 €, ça');
  assert.equal(pdfText('≤ 6 m'), '? 6 m');
});
