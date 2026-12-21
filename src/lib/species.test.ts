import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupOf, photoUrl, searchSpecies, type SpeciesData } from './species';

test('une espèce de chaque groupe, d’après sa classification OBIS', () => {
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Chordata', class: 'Teleostei' }), 'Poissons'); // girelle
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Chordata', class: 'Elasmobranchii' }), 'Poissons'); // raie
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Chordata', class: 'Ascidiacea' }), 'Ascidies');
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Chordata', class: 'Mammalia' }), 'Autres'); // grand dauphin
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Chordata', class: 'Aves' }), null); // goéland
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Mollusca' }), 'Mollusques'); // poulpe
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Cnidaria' }), 'Cnidaires'); // gorgone
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Porifera' }), 'Éponges');
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Arthropoda' }), 'Crustacés');
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Echinodermata' }), 'Échinodermes'); // oursin
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Annelida' }), 'Vers'); // spirographe
  assert.equal(groupOf({ kingdom: 'Plantae', phylum: 'Tracheophyta' }), 'Algues et plantes'); // posidonie
  assert.equal(groupOf({ kingdom: 'Chromista', phylum: 'Ochrophyta' }), 'Algues et plantes'); // cystoseire
  assert.equal(groupOf({ kingdom: 'Animalia', phylum: 'Bryozoa' }), 'Autres'); // dentelle de Neptune
  assert.equal(groupOf({ kingdom: 'Fungi' }), null); // lichen
});

test('adresse de la photo à la taille voulue', () => {
  assert.equal(photoUrl('429699.jpg', 'medium'), 'https://inaturalist-open-data.s3.amazonaws.com/photos/429699/medium.jpg');
});

test('recherche par nom français, scientifique ou famille, sans accents ni casse', () => {
  const data: SpeciesData = {
    families: { '1': { name: 'Labridae', fr: 'Labres et poissons-perroquets' } },
    species: [{ id: 2, name: 'Coris julis', fr: 'Girelle commune', fam: 1, group: 'Poissons', obs: 10, photo: '1.jpg', credit: '' }],
  };
  for (const q of ['girelle', 'CORIS', 'labr', 'Labres']) assert.equal(searchSpecies(q, data).length, 1, q);
  assert.equal(searchSpecies('mérou', data).length, 0);
  assert.equal(searchSpecies('  ', data).length, 0);
});
