import { describe, expect, it } from 'vitest';
import {
  containsWords,
  isAutoNamed,
  keyOf,
  nameOf,
  normalizeMerchant,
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

describe('containsWords', () => {
  it('matches whole words only', () => {
    expect(containsWords('cursor ai', 'curso')).toBe(false);
    expect(containsWords('uber eats br', 'uber eats')).toBe(true);
  });
});

describe('isAutoNamed', () => {
  const builtIn = new Set(['cine', 'uber']);

  it('holds for the description itself and for a built-in key found anywhere in it', () => {
    expect(isAutoNamed('padaria sol', 'Padaria Sol 3', builtIn)).toBe(true);
    expect(isAutoNamed('cine', 'MEDICINE SHOP', builtIn)).toBe(true);
  });

  it('does not hold for a name a person gave, or a built-in key the description no longer holds', () => {
    expect(isAutoNamed('padaria', 'Padaria Sol', builtIn)).toBe(false);
    expect(isAutoNamed('uber', 'Padaria Sol', builtIn)).toBe(false);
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

describe('normalizeMerchant', () => {
  it('strips bank-statement noise', () => {
    expect(normalizeMerchant('PAG*UberTrip 99-SP')).toBe('ubertrip sp');
    expect(normalizeMerchant('COMPRA DEBITO IFOOD *IFD')).toBe('ifood ifd');
    expect(normalizeMerchant('PIX ENVIADO Padaria São João 123')).toBe('padaria sao joao');
  });

  it('strips accents, digits and symbols', () => {
    expect(normalizeMerchant('Drogaria São Paulo #442')).toBe('drogaria sao paulo');
    expect(normalizeMerchant('NETFLIX.COM')).toBe('netflix com');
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
