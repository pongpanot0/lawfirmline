import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { announcementSaveSteps, canShowAnnouncement, isAnnouncementHome } from './announcement-logic.ts';

test('only the two exact home routes qualify', () => {
  for (const path of ['/dashboard', '/my-day']) assert.equal(isAnnouncementHome(path), true);
  for (const path of ['/', '/dashboard/', '/my-day/1', '/court-day/1', '/cases', '/superadmin']) {
    assert.equal(isAnnouncementHome(path), false, path);
  }
});

test('each interruption can veto a popup, including after the request starts', () => {
  const ready = { onHome: true, feedbackVisible: false, dialogOpen: false, editing: false };
  assert.equal(canShowAnnouncement(ready), true);
  for (const key of Object.keys(ready) as (keyof typeof ready)[]) {
    assert.equal(canShowAnnouncement({ ...ready, [key]: !ready[key] }), false, key);
  }
});

test('a draft is saved before its picture and published last', () => {
  assert.deepEqual(announcementSaveSteps(false, true, true), ['draft', 'image', 'publish']);
  assert.deepEqual(announcementSaveSteps(false, false, true), ['draft', 'image']);
  assert.deepEqual(announcementSaveSteps(false, true, false), ['draft', 'publish']);
});

test('published edits keep the announcement up throughout an image change', () => {
  assert.deepEqual(announcementSaveSteps(true, true, true), ['image', 'publish']);
  assert.deepEqual(announcementSaveSteps(true, true, false), ['publish']);
  assert.deepEqual(announcementSaveSteps(true, false, false), ['draft']);
});
