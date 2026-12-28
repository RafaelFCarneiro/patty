import { describe, expect, it } from 'vitest';
import {
  identityTextOf,
  keyOf,
  nameOf,
  normalizeMerchant,
  repairedName,
  resolveMerchantCorrection,
  withMerchant,
  withMerchantLearning,
} from '../../../src/logic/merchant.js';
import {
  MERCHANT_CATEGORY_ENTITY_TAG,
  MERCHANT_ENTITY_TAG,
  MERCHANT_LEARNING_WEIGHT_DELTA,
} from '../../../src/models/merchant.js';
import { PersistOp, type Persistable } from '@rfc0/effect-runner';
import { TRANSACTION_ENTITY_TAG } from '../../../src/models/transaction.js';

describe('nameOf', () => {
  const brand = (merchantKey: string) => ({ merchantKey, isBrand: true });
  const generic = { merchantKey: 'padaria', isBrand: false };

  it('is the longest matching brand', () => {
    expect(nameOf('Uber Eats 12', [brand('uber'), brand('uber eats')])).toBe('uber eats');
  });

  it('breaks a tie between brands of one length the same way in any order', () => {
    expect([nameOf('x', [brand('uber'), brand('didi')]), nameOf('x', [brand('didi'), brand('uber')])]).toEqual([
      'didi',
      'didi',
    ]);
  });

  it('is the description own words when only generic words match', () => {
    expect(nameOf('Padaria Sol 3', [generic])).toBe('padaria sol');
  });

  it('is absent when nothing is left to name', () => {
    expect(nameOf('123', [])).toBeUndefined();
  });
});

describe('repairedName', () => {
  const seedKeys = {
    builtInKeys: new Set(['amazon', 'cine', 'padaria', 'uber']),
    brandKeys: new Set(['amazon', 'uber']),
  };

  it.each([
    ['a missing one', null, 'Uber Trip', 'uber'],
    ['the description itself', 'uber trip', 'Uber Trip', 'uber'],
    ['a built-in word found in it', 'padaria', 'Padaria Sol 3', 'padaria sol'],
    ['a built-in key found inside a longer word', 'cine', 'MEDICINE SHOP', 'medicine shop'],
    ['a brand held only inside a longer word', 'amazon', 'Padaria Amazonas', 'padaria amazonas'],
    ['a name cut short inside a longer word', 'ue menos', 'Pague Menos', 'pague menos'],
    ['a name holding an installment mark', 'loja azul parcela', 'Loja Azul Parcela 2/5', 'loja azul'],
    ['a name holding a parcelado mark', 'loja azul parcelado', 'Loja Azul Parcelado 02/10', 'loja azul'],
    ['the new cleaning of the description', 'uber viagem', 'Uber Viagem Parc 2', 'uber'],
  ])('renames %s', (_, stored, description, name) => {
    expect(repairedName(stored, description, seedKeys)).toBe(name);
  });

  it.each([
    ['a name a person gave', 'landlord llc', 'Aluguel'],
    ['a built-in key the description no longer holds', 'uber', 'Padaria Sol'],
    ['a name that would not change', 'uber', 'Uber Trip'],
    ['a description with nothing to name', null, '123'],
    ['a missing name when the description is a bank word alone', null, 'PIX 123'],
    ['a bank word already stored as the name', 'pix', 'PIX 123'],
    ['a bank word already stored for that word alone', 'pix', 'PIX'],
  ])('keeps %s', (_, stored, description) => {
    expect(repairedName(stored, description, seedKeys)).toBeUndefined();
  });
});

describe('keyOf', () => {
  it('is the normalized text, so installments share one merchant', () => {
    expect(keyOf('STORE 01/06')).toBe('store');
    expect(keyOf('STORE 02/06')).toBe('store');
  });

  it('is absent when nothing is left to name', () => {
    expect(keyOf('*** 123')).toBeUndefined();
  });
});

const BANK_WORD_NAMES = [
  ['Pague Menos', 'pague menos'],
  ['PagSeguro Loja', 'pagseguro loja'],
  ['PAG*Loja Azul', 'loja azul'],
  ['PAG LOJA AZUL', 'loja azul'],
  ['PAG-Loja', 'loja'],
  ['PAG-Loja Azul', 'loja azul'],
  ['PAG.Loja Azul', 'loja azul'],
  ['Pixel Loja', 'pixel loja'],
  ['PIX-Maria', 'maria'],
  ['TEF*Loja Azul', 'loja azul'],
  ['*PAG Loja Azul', 'loja azul'],
  ['COMPRA - DEBITO Loja Azul', 'loja azul'],
  ['COMPRA DEBITO PAG*Loja Azul', 'loja azul'],
  ['PAG*PIX ENVIADO Maria', 'maria'],
  ['PIX Maria', 'maria'],
  ['PIX ENVIADOMARIA', 'enviadomaria'],
  ['PIX', ''],
  ['PIX 123', ''],
  ['PAG', ''],
  ['PAG*123', ''],
  ['PAG PAG', ''],
  ['TEF 99', ''],
  ['DBT', ''],
  ['CRD 7', ''],
  ['PIX ENVIADO', ''],
  ['PAG*PIX ENVIADO', ''],
  ['Compra no Debito', ''],
] as const;

const INSTALLMENT_DESCRIPTIONS = [
  'Loja Azul Parcela 2/5',
  'Loja Azul Parcela 2',
  'Loja Azul Parcela 2 de 10',
  'Loja Azul Parc 02 de 10',
  'Loja Azul PARC02/10',
  'Loja Azul PARC. 02/10',
  'PARC 02/10 LOJA AZUL',
  'PARC 02/10 PAG*Loja Azul',
  '(PARC 1/2) PAG*Loja Azul',
  'PAG*Loja Azul Parcela 2/10',
  'PAG*Loja Azul parc 2 / 5',
  'Loja Azul Parcelado 02/10',
  'Loja Azul Parcelada 2 de 10',
  'Loja Azul Parcela 2 de',
];

const KEPT_WORDS = [
  ['Parcela Certa', 'parcela certa'],
  ['Parcelamento 2', 'parcelamento'],
  ['Marc 2', 'marc'],
  ['Parcela 3 de Maio', 'de maio'],
  ['Reparcela 2', 'reparcela'],
  ['Compra Parcelada Loja', 'compra parcelada loja'],
] as const;

describe('normalizeMerchant', () => {
  it('strips bank-statement noise', () => {
    expect(normalizeMerchant('PAG*UberTrip 99-SP')).toBe('ubertrip sp');
    expect(normalizeMerchant('COMPRA DEBITO IFOOD *IFD')).toBe('ifood ifd');
    expect(normalizeMerchant('PIX ENVIADO Padaria São João 123')).toBe('padaria sao joao');
  });

  it.each(BANK_WORD_NAMES)('takes only whole leading bank words off %s', (description, name) => {
    expect(normalizeMerchant(description)).toBe(name);
  });

  it.each(INSTALLMENT_DESCRIPTIONS)('takes the installment mark off %s', (description) => {
    expect(normalizeMerchant(description)).toBe('loja azul');
  });

  it.each(KEPT_WORDS)('keeps the words of %s', (description, name) => {
    expect(normalizeMerchant(description)).toBe(name);
  });

  it.each([...BANK_WORD_NAMES.map(([text]) => text), ...INSTALLMENT_DESCRIPTIONS, ...KEPT_WORDS.map(([text]) => text)])(
    'keeps the merchant name of %s when it is normalized again',
    (description) => {
      const name = normalizeMerchant(description);

      expect(normalizeMerchant(name)).toBe(name);
    },
  );

  it('leaves nothing of an installment mark alone', () => {
    expect(keyOf('Parcela 2/5')).toBeUndefined();
  });

  it('strips accents, digits and symbols', () => {
    expect(normalizeMerchant('Drogaria São Paulo #442')).toBe('drogaria sao paulo');
    expect(normalizeMerchant('NETFLIX.COM')).toBe('netflix com');
  });
});

describe('identityTextOf', () => {
  it.each([
    ['Pague Menos', 'ue menos'],
    ['Loja Azul Parcela 2/5', 'loja azul parcela'],
    ['PARC02/10 LOJA AZUL', 'parc loja azul'],
    ['Parcela Certa', 'parcela certa'],
    ['Loja Azul Parcelado 02/10', 'loja azul parcelado'],
    ['PAG*Loja Azul', 'loja azul'],
    ['PAG LOJA AZUL', 'loja azul'],
    ['PagSeguro Loja', 'seguro loja'],
    ['PIX ENVIADO Padaria São João 123', 'padaria sao joao'],
    ['Pix Recebido Maria', 'maria'],
    ['PIX Mercado', 'mercado'],
    ['COMPRA DEBITO IFOOD *IFD', 'ifood ifd'],
    ['Compra no Debito Farmacia', 'farmacia'],
    ['Compra no Credito Posto 3', 'posto'],
    ['compra credito Livraria', 'livraria'],
    ['DBT Netflix.com', 'netflix com'],
    ['CRD Uber-Trip', 'uber trip'],
    ['TEF Drogaria_Sol #442', 'drogaria sol'],
    ['Açaí & Café (Ltda.) - 50%', 'acai cafe ltda'],
    ['*** 123', ''],
  ])('never changes for %s, or importing an old statement again duplicates it', (description, text) => {
    expect(identityTextOf(description)).toBe(text);
  });
});

describe('resolveMerchantCorrection', () => {
  it('resolves the edge to strengthen when the category actually changed and a merchant is classified', () => {
    const existing = { merchant: 'uber', categoryId: 'cat-old' };
    expect(resolveMerchantCorrection(existing, 'cat-new')).toEqual({
      merchantKey: 'uber',
      categoryId: 'cat-new',
      weightDelta: MERCHANT_LEARNING_WEIGHT_DELTA,
      origin: 'history',
    });
  });

  it('resolves to null when the resolved category matches what the transaction already had', () => {
    const existing = { merchant: 'uber', categoryId: 'cat-old' };
    expect(resolveMerchantCorrection(existing, 'cat-old')).toBeNull();
  });

  it('resolves to null when the transaction has no classified merchant at all', () => {
    expect(resolveMerchantCorrection({ categoryId: 'cat-old' }, 'cat-new')).toBeNull();
  });

  it('resolves the edge even when the transaction previously had no category, as long as it has a merchant', () => {
    expect(resolveMerchantCorrection({ merchant: 'uber' }, 'cat-new')).toEqual({
      merchantKey: 'uber',
      categoryId: 'cat-new',
      weightDelta: MERCHANT_LEARNING_WEIGHT_DELTA,
      origin: 'history',
    });
  });

  it('resolves to null when no category was actually given (null or undefined)', () => {
    const existing = { merchant: 'uber', categoryId: 'cat-old' };
    expect(resolveMerchantCorrection(existing, null)).toBeNull();
    expect(resolveMerchantCorrection(existing, undefined)).toBeNull();
  });
});

describe('withMerchant — prepends the merchant Persistable a transaction insert/update implies (ADR-023)', () => {
  const txInsert: Persistable = { op: PersistOp.enum.insert, entity: TRANSACTION_ENTITY_TAG, model: {} };

  it('prepends a merchant insert when a merchant key is present', () => {
    expect(withMerchant([txInsert], 'uber')).toEqual([
      { op: PersistOp.enum.insert, entity: MERCHANT_ENTITY_TAG, model: { key: 'uber' } },
      txInsert,
    ]);
  });

  it('returns the batch unchanged when no merchant key is present', () => {
    expect(withMerchant([txInsert], undefined)).toEqual([txInsert]);
  });
});

describe('withMerchantLearning — appends the merchant + learning-edge Persistables a correction implies', () => {
  const txUpdate: Persistable = { op: PersistOp.enum.update, entity: TRANSACTION_ENTITY_TAG, model: { version: 0 } };
  const correction = {
    merchantKey: 'uber',
    categoryId: 'cat-new',
    weightDelta: MERCHANT_LEARNING_WEIGHT_DELTA,
    origin: 'history' as const,
  };

  it('appends a merchant insert, then the learning-edge insert, ordered before the edge (FK)', () => {
    expect(withMerchantLearning([txUpdate], correction)).toEqual([
      txUpdate,
      { op: PersistOp.enum.insert, entity: MERCHANT_ENTITY_TAG, model: { key: 'uber' } },
      { op: PersistOp.enum.insert, entity: MERCHANT_CATEGORY_ENTITY_TAG, model: correction },
    ]);
  });

  it('returns the batch unchanged when there is no correction to learn from', () => {
    expect(withMerchantLearning([txUpdate], null)).toEqual([txUpdate]);
  });
});
