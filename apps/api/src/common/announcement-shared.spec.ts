import { AnnouncementInput, announcementStatus, FirmRole, isAppPath, meetsMinVersion, validateAnnouncement } from '@lawfirm/shared';

const input = (over: Partial<AnnouncementInput> = {}): AnnouncementInput => ({
  title: 'นำเข้าคดีจาก Excel ได้แล้ว', body: 'ไม่ต้องกรอกทีละคดี', showWeb: true, showMobile: false,
  webPath: '/cases/import', mobilePath: null, minMobileVersion: null, roles: [],
  startsOn: '2026-12-26', endsOn: '2027-01-25', publish: true, ...over,
});

describe('shared announcement rules', () => {
  it.each(['/cases/import', '/team-week', '/', '/cases?tab=1#top'])('accepts the in-app path %s', (path) => expect(isAppPath(path)).toBe(true));
  it.each(['', 'cases', '//evil.com', 'https://evil.com', '/\\evil.com', '/a b', 'javascript:alert(1)'])(
    'rejects the path %p', (path) => expect(isAppPath(path)).toBe(false));

  it.each([
    ['0.1.4', '0.1.4', true], ['0.1.10', '0.1.9', true], ['0.1.3', '0.1.4', false], ['1', '0.9.9', true],
    [undefined, '0.1.0', false], ['dev', '0.1.0', false], [undefined, null, true],
  ])('version %p against minimum %p is %p', (have, need, ok) => expect(meetsMinVersion(have, need)).toBe(ok));

  it('derives the status from inclusive Bangkok days', () => {
    const row = { published: true, startsOn: '2026-12-26', endsOn: '2026-12-28' };
    expect(announcementStatus(row, '2026-12-25')).toBe('SCHEDULED');
    expect(announcementStatus(row, '2026-12-26')).toBe('LIVE');
    expect(announcementStatus(row, '2026-12-28')).toBe('LIVE');
    expect(announcementStatus(row, '2026-12-29')).toBe('ENDED');
    expect(announcementStatus({ ...row, published: false }, '2026-12-26')).toBe('DRAFT');
  });

  it('passes a complete announcement and lets an empty draft through', () => {
    expect(validateAnnouncement(input())).toEqual({});
    expect(validateAnnouncement(input({ title: '', body: '', webPath: null, publish: false }))).toEqual({});
  });
  it('refuses to publish without a title, a platform or a destination', () => {
    expect(validateAnnouncement(input({ title: '  ' })).title).toBe('กรอกชื่อประกาศก่อนเผยแพร่');
    expect(validateAnnouncement(input({ showWeb: false }))).toHaveProperty('showWeb');
    expect(validateAnnouncement(input({ showMobile: true }))).toHaveProperty('mobilePath');
  });
  it('checks what is filled in even on a draft', () => {
    const errors = validateAnnouncement(input({ publish: false, title: 'ก'.repeat(61), webPath: 'https://evil.com',
      minMobileVersion: 'v1', roles: [FirmRole.EXTERNAL], startsOn: '2026-02-30', endsOn: '' }));
    expect(Object.keys(errors).sort()).toEqual(['endsOn', 'minMobileVersion', 'roles', 'startsOn', 'title', 'webPath']);
    expect(validateAnnouncement(input({ endsOn: '2026-12-25' }))).toHaveProperty('endsOn');
  });
});
