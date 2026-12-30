import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { claimPrompt, promptCount, releasePrompt } from './prompt-slot.ts';

test('the holder can claim again and a single release frees the slot', () => {
  assert.equal(claimPrompt('announcement'), true);
  assert.equal(claimPrompt('announcement'), true);
  assert.equal(claimPrompt('feedback'), false);
  releasePrompt('announcement');
  assert.equal(claimPrompt('feedback'), true);
  releasePrompt('feedback');
});

test('an unrelated or late release cannot dismiss another prompt', () => {
  assert.equal(claimPrompt('feedback'), true);
  releasePrompt('announcement');
  assert.equal(claimPrompt('announcement'), false);
  releasePrompt('feedback');
  assert.equal(claimPrompt('announcement'), true);
  releasePrompt('feedback');
  assert.equal(claimPrompt('feedback'), false);
  releasePrompt('announcement');
});

test('feedback can detect an announcement dismissed before its timer fires', () => {
  const before = promptCount();
  claimPrompt('announcement');
  claimPrompt('announcement');
  assert.equal(claimPrompt('feedback'), false);
  releasePrompt('announcement');
  assert.equal(promptCount(), before + 1);
});
