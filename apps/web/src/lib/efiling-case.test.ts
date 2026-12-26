import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FieldSuggestion, SuggestibleField } from './api';
import { caseReview, clientSuggestions, matchClient, matchSignature, partyTarget } from './efiling-case.ts';

function suggestion(field: SuggestibleField, value: string, sourceExcerpt = 'ข้อความต้นฉบับ'): FieldSuggestion {
  return { field, value, sourceExcerpt, sourceFilename: 'คำฟ้อง.pdf' };
}

const names = [suggestion('plaintiffNames', 'ก\nข'), suggestion('defendantNames', 'ค')];

test('no party names can be used until a supported side is chosen', () => {
  for (const role of ['', 'PETITIONER', 'RESPONDENT']) {
    const review = caseReview([...names, suggestion('opposingParty', 'ง')], {}, role);
    assert.equal(review.rows.length, 3);
    assert.ok(review.rows.every(row => row.blocked && row.target === null));
    assert.deepEqual(review.empty, []);
  }
});

test('either represented side puts clients and opponents into opposite fields', () => {
  assert.equal(partyTarget('plaintiffNames', 'PLAINTIFF'), 'client');
  assert.equal(partyTarget('defendantNames', 'PLAINTIFF'), 'opponent');
  assert.equal(partyTarget('plaintiffNames', 'DEFENDANT'), 'opponent');
  assert.equal(partyTarget('defendantNames', 'DEFENDANT'), 'client');
  assert.deepEqual(caseReview(names, {}, 'DEFENDANT', 'โหลดรายชื่อก่อน').empty, [names[0]]);
  assert.deepEqual(caseReview(names, { defendantNames: 'เดิม' }, 'PLAINTIFF').empty, [names[0]]);
});

test('first unique name is primary, remaining names keep order and match after spacing and case', () => {
  const clients = [{ id: '1', name: ' บริษัท  ก จำกัด ', type: 'COMPANY' }];
  const { primary, extras } = clientSuggestions(' บริษัท ก  จำกัด \r\n\n นาย  ข\nบริษัท ก จำกัด\nค', clients);
  assert.deepEqual(primary, { clientId: '1', clientName: clients[0].name, clientType: 'COMPANY' });
  assert.deepEqual(extras.map(c => [c.clientId, c.clientName]), [['', 'นาย ข'], ['', 'ค']]);
  assert.equal(matchClient('บริษัท ก', clients).clientId, '');
  assert.equal(matchClient('บริษัท ก', clients).clientType, 'COMPANY');
  assert.equal(matchClient('นาย ข', clients).clientType, 'INDIVIDUAL');
  // Case is ignored, as before, so a retyped English name does not become a second client.
  assert.equal(matchClient('ABC', [{ id: '2', name: 'abc' }]).clientId, '2');
});

test('bulk skips filled fields, conflicts, unsupported fields and missing sources', () => {
  const black = suggestion('blackCaseNumber', 'ผบ123/2569');
  const date = suggestion('filedAt', '2026-10-05');
  const { rows, empty } = caseReview([
    black, date, suggestion('claimedAmount', '100'), suggestion('claimedAmount', '200'),
    suggestion('title', 'ชื่อใหม่'), suggestion('estimatedDamage', '200'),
    suggestion('courtName', 'ศาลแพ่ง', ' '), suggestion('origin', 'กรุงเทพ'),
  ], { title: 'เดิม', estimatedDamage: '0', filedAt: '  ' }, '');
  assert.deepEqual(empty, [black, date]);
  assert.deepEqual(rows.find(r => r.field === 'claimedAmount')?.values, ['100', '200']);
  assert.equal(rows.length, 5);
});

test('matching readings keep all excerpts and fill once', () => {
  const red = suggestion('redCaseNumber', 'ผบ4/2569');
  const { rows, empty } = caseReview([red, { ...red, sourceExcerpt: 'อีกหน้า' }], {}, '');
  assert.equal(rows[0].readings.length, 2);
  assert.deepEqual(empty, [red]);
});

test('a second route to the opponents cannot bypass a name conflict', () => {
  const { empty } = caseReview([...names, suggestion('defendantNames', 'ง'), suggestion('opposingParty', 'ค')], {}, 'PLAINTIFF');
  assert.deepEqual(empty, [names[0]]);
});

test('duplicate acknowledgement survives ordering only, never a new match or number', () => {
  const rows = [{ number: 'ผบ1/2569', id: 'a' }, { number: 'ผบ2/2569', id: 'b' }];
  const key = JSON.stringify(rows.map(row => row.number));
  const acknowledged = matchSignature(key, rows);
  assert.equal(matchSignature(key, [...rows].reverse()), acknowledged);
  assert.notEqual(matchSignature(key, [...rows, { ...rows[0], id: 'c' }]), acknowledged);
  assert.notEqual(matchSignature('different', rows), acknowledged);
});
