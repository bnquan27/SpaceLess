import test from 'node:test';
import assert from 'node:assert/strict';
import { pairedScore } from './paired-score.mjs';

test('normalized words keep accents and align the specified occurrence', () => {
  const row = {reference:'Gọi An rồi gọi Ân', target:'Ân'};
  const result = pairedScore(row, 'Mời An, rồi gọi Ân!'.normalize('NFD'));
  assert.equal(result.original.hits, 1);
  assert.equal(result.original.errors, 1);
  assert.equal(pairedScore(row, 'Gọi Ân rồi gọi An').original.hits, 0);
  assert.equal(pairedScore(row, row.reference.normalize('NFD')).original.charErrors, 0);
  assert.equal(pairedScore(row, '').original.charErrors, row.reference.length);
  assert.equal(pairedScore(row, '').original.hits, 0);
});

test('reports harmful edits and recoveries without storing sentences', () => {
  const row = {reference:'Gọi An', target:'An'};
  const result = pairedScore(row, row.reference, 'Gọi Ân');
  assert.equal(result.harmed, 1);
  assert.equal(result.lost, 1);
  assert.equal(result.display.charErrors, 1);
  assert.equal(pairedScore(row, '', row.reference).fixed, 1);
  assert.ok(!JSON.stringify(result).includes('Gọi'));
});

test('brand casing, alternate spellings, repeated names and controls', () => {
  const row = {reference:'Mở LiveKit', target:{start:1,end:2,brand:true,aliases:['Live Kit']}};
  assert.equal(pairedScore(row,'Mở Live Kit').original.hits, 1);
  assert.equal(pairedScore(row,'Mở livekit').original.caseErrors, 1);
  assert.throws(() => pairedScore({reference:'An An',target:'An'}, 'An'));
  assert.equal(pairedScore({reference:'An An',target:{start:1,end:2}}, 'An Ân').original.hits, 0);
  assert.equal(pairedScore({...row,target:null},'').original.targets, 0);
});
