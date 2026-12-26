import type { ClientItem, FieldSuggestion, SuggestibleField } from './api';

const caseFields: SuggestibleField[] = [
  'courtName', 'blackCaseNumber', 'redCaseNumber', 'filedAt', 'plaintiffNames',
  'defendantNames', 'opposingParty', 'claimedAmount', 'title', 'incidentDate', 'estimatedDamage',
];

export function partyTarget(field: SuggestibleField, role: string) {
  if (field !== 'plaintiffNames' && field !== 'defendantNames' && field !== 'opposingParty') return undefined;
  if (role !== 'PLAINTIFF' && role !== 'DEFENDANT') return null;
  if (field === 'opposingParty') return 'opponent';
  return (field === 'plaintiffNames') === (role === 'PLAINTIFF') ? 'client' : 'opponent';
}

export function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, ' ');
}

export function partyNames(value: string) {
  return [...new Set(value.split(/\r?\n/).map(normalizeName).filter(Boolean))];
}

type RegistryClient = Pick<ClientItem, 'id' | 'name' | 'type'>;

export function matchClient(name: string, clients: RegistryClient[]) {
  const normalized = normalizeName(name);
  const key = normalized.toLocaleLowerCase();
  const match = clients.find(client => normalizeName(client.name).toLocaleLowerCase() === key);
  return {
    clientId: match?.id ?? '',
    clientName: match?.name ?? normalized,
    clientType: match?.type ?? (/^(บริษัท|บจก|บมจ|ห้างหุ้นส่วน|หจก)/.test(normalized) ? 'COMPANY' : 'INDIVIDUAL'),
  };
}

export function clientSuggestions(value: string, clients: RegistryClient[]) {
  const [primary, ...extras] = partyNames(value).map(name => matchClient(name, clients));
  return { primary, extras };
}

/** Consent applies only to the same numbers and same matching cases, regardless of result order. */
export function matchSignature(key: string, matches: { id: string; number: string }[]) {
  return JSON.stringify([key, matches.map(row => JSON.stringify([row.number, row.id])).sort()]);
}

export type CurrentFields = Partial<Record<SuggestibleField, string>>;

export function caseReview(suggestions: FieldSuggestion[], current: CurrentFields, role: string, clientBlocked = '') {
  const rows = caseFields.flatMap(field => {
    const readings = suggestions.filter(item => item.field === field && item.sourceExcerpt.trim() && item.value.trim());
    if (!readings.length) return [];
    const target = partyTarget(field, role);
    const values = [...new Set(readings.map(item => item.value))];
    const blocked = target === null ? 'เลือกฝ่ายก่อน' : target === 'client' ? clientBlocked : '';
    return [{ field, readings, values, target, blocked, now: current[field]?.trim() ?? '' }];
  });

  const empty = rows.flatMap(row => {
    if (row.blocked || row.now || row.values.length !== 1) return [];
    // A legacy opposingParty and a named side can address the same rows.
    // Never let bulk application resolve competing readings by iteration order.
    if (row.target === 'opponent' && rows.some(other => other !== row && other.target === 'opponent')) return [];
    return [row.readings[0]];
  });
  return { rows, empty };
}
