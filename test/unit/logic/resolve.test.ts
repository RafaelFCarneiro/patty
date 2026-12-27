import { describe, expect, it } from 'vitest';
import { fold, resolveByName, resolveByNames } from '../../../src/logic/resolve.js';

const accounts = [
  { id: '1', name: 'Nubank' },
  { id: '2', name: 'Itaú Corrente' },
  { id: '3', name: 'Itaú Poupança' },
  { id: '4', name: 'Carteira' },
];

describe('resolveByName', () => {
  it('finds exact match, case/accent-insensitive', () => {
    const r = resolveByName(accounts, 'nubank');
    expect(r).toMatchObject({ kind: 'found', entity: { id: '1' } });
    expect(resolveByName(accounts, 'itau corrente')).toMatchObject({ kind: 'found', entity: { id: '2' } });
  });

  it('finds single partial match', () => {
    expect(resolveByName(accounts, 'carteir')).toMatchObject({ kind: 'found', entity: { id: '4' } });
  });

  it('reports ambiguity with candidates', () => {
    const r = resolveByName(accounts, 'itau');
    expect(r.kind).toBe('ambiguous');
    if (r.kind === 'ambiguous') expect(r.candidates).toEqual(['Itaú Corrente', 'Itaú Poupança']);
  });

  it('reports none with all candidates', () => {
    const r = resolveByName(accounts, 'bradesco');
    expect(r.kind).toBe('none');
    if (r.kind === 'none') expect(r.candidates).toHaveLength(4);
  });
});

describe('fold', () => {
  it('strips diacritics and lowercases', () => {
    expect(fold('Saúde')).toBe('saude');
    expect(fold('Alimentação')).toBe('alimentacao');
    expect(fold('  Café  ')).toBe('cafe');
  });
});

describe('resolveByNames (synonym resolution)', () => {
  const categories = [
    { id: 'cat-food', name: 'Alimentação' },
    { id: 'cat-health', name: 'Saúde' },
  ];
  const synonyms = (cat: { id: string }) => {
    const map: Record<string, string[]> = {
      'cat-food': ['Food', 'Alimentación'],
      'cat-health': ['Health', 'Salud'],
    };
    return map[cat.id] ?? [];
  };

  it('resolves via synonym when primary name does not match', () => {
    const r = resolveByNames(categories, 'Food', synonyms);
    expect(r).toMatchObject({ kind: 'found', entity: { id: 'cat-food' } });
  });

  it('resolves accent-insensitive synonym match', () => {
    const r = resolveByNames(categories, 'Alimentacion', synonyms);
    expect(r).toMatchObject({ kind: 'found', entity: { id: 'cat-food' } });
  });

  it('resolves primary name with diacritics stripped', () => {
    const r = resolveByNames(categories, 'saude', synonyms);
    expect(r).toMatchObject({ kind: 'found', entity: { id: 'cat-health' } });
  });

  it('returns ambiguous primary without falling through to synonyms', () => {
    const entities = [
      { id: 'a', name: 'Itaú Corrente' },
      { id: 'b', name: 'Itaú Poupança' },
    ];
    const onlyMatchA = (e: { id: string }) => (e.id === 'a' ? ['Itaú'] : []);
    const r = resolveByNames(entities, 'itau', onlyMatchA);
    expect(r.kind).toBe('ambiguous');
    if (r.kind === 'ambiguous') expect(r.candidates).toEqual(['Itaú Corrente', 'Itaú Poupança']);
  });

  it('takes the exact translated name over another that only holds it', () => {
    const entities = [
      { id: 'a', name: 'Health' },
      { id: 'b', name: 'Pets' },
    ];
    const translated = (e: { id: string }) => (e.id === 'a' ? ['Saúde'] : ['Saúde animal']);
    expect(resolveByNames(entities, 'saude', translated)).toMatchObject({ kind: 'found', entity: { id: 'a' } });
  });

  it('falls through to synonyms only when primary is none', () => {
    const r = resolveByNames(categories, 'Health', synonyms);
    expect(r).toMatchObject({ kind: 'found', entity: { id: 'cat-health' } });
  });
});

describe('resolveByName by id', () => {
  const UUID = '0f8b2c6e-1d2a-4f3b-9c6a-7e5d4c3b2a19';
  const owned = [
    { id: UUID, name: 'Savings' },
    { id: 'cat-extra-income', name: 'Extra Income' },
    { id: 'x', name: 'C6' },
  ];

  it('finds the entity whose id is the query, built-in ids included', () => {
    expect(resolveByName(owned, UUID)).toMatchObject({ kind: 'found', entity: { name: 'Savings' } });
    expect(resolveByName(owned, `  ${UUID}  `)).toMatchObject({ kind: 'found', entity: { name: 'Savings' } });
    expect(resolveByName(owned, 'cat-extra-income')).toMatchObject({ kind: 'found', entity: { name: 'Extra Income' } });
  });

  it.each([
    ['unknown', '9f8b2c6e-1d2a-4f3b-9c6a-7e5d4c3b2ac6'],
    ['in capitals', '9F8B2C6E-1D2A-4F3B-9C6A-7E5D4C3B2AC6'],
    ['with spaces around it', '  9f8b2c6e-1d2a-4f3b-9c6a-7e5d4c3b2ac6 '],
    ['of another version', '9f8b2c6e-1d2a-7f3b-1c6a-7e5d4c3b2ac6'],
  ])('refuses a UUID %s rather than finding the name that sits inside it', (_case, query) => {
    expect(resolveByName(owned, query)).toMatchObject({ kind: 'none', candidates: ['Savings', 'Extra Income', 'C6'] });
    expect(resolveByNames(owned, query, () => ['c6', 'e'])).toMatchObject({ kind: 'none' });
  });

  it('still matches by name a query that only holds a UUID among other words', () => {
    expect(resolveByName(owned, `c6 ${UUID}`)).toMatchObject({ kind: 'found', entity: { id: 'x' } });
  });
});
