import { HearingNoticeExtractionService } from './hearing-notice-extraction.service';

describe('HearingNoticeExtractionService', () => {
  const service = new HearingNoticeExtractionService({ get: (key: string) => key === 'OPENAI_API_KEY' ? 'test' : undefined } as any);
  const image = { buffer: Buffer.from('notice'), contentType: 'image/jpeg' };
  const row = { dateText: '๑๙ มกราคม ๒๕๗๐', timeText: null, title: 'สืบพยาน', excerpt: 'สืบพยาน ๑๙ มกราคม ๒๕๗๐' };
  function respond(content: string) {
    return jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ choices: [{ message: { content } }] }),
    } as Response);
  }
  afterEach(() => { jest.restoreAllMocks(); });

  it('keeps source dates, missing times and separate excerpts in one vision request', async () => {
    const notice = { courtName: 'ศาลแพ่ง', blackCaseNumber: 'ผบ 1/2569', redCaseNumber: null,
      hearings: [row, { ...row, dateText: '2/2/2570', timeText: '09.00 น.' }] };
    const api = respond(JSON.stringify(notice));
    expect(await service.extract(image)).toEqual(notice);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][1]?.body).toContain('data:image/jpeg;base64,');
  });

  it.each(['{}', 'not json', '{"hearings":[]}', '{"hearings":[{"title":"a"}]}'])('rejects unusable output %s', async content => {
    respond(content);
    expect(await service.extract(image)).toBeNull();
  });

  it('does not call the API without a key', async () => {
    const api = respond('');
    expect(await new HearingNoticeExtractionService({ get: jest.fn() } as any).extract(image)).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});
