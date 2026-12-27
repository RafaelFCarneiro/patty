import { describe, expect, it } from 'vitest';
import { CategoryKind, type Category, type SubCategory } from '../../../src/models/category.js';
import { Locale } from '../../../src/models/locale.js';
import {
  allNames,
  buildSynonyms,
  hasNameCollision,
  hasSubCategoryNameCollision,
  isCategoryUnreferenced,
  localizeCategoryName,
  resolveAndSort,
  resolveDisplayName,
  withKindLabel,
  isKindAllowed,
  resolveSubCategory,
} from '../../../src/logic/category.js';

const seeded: Category = {
  id: 'cat-food',
  name: 'Food',
  kind: CategoryKind.enum.expense,
  names: { pt: 'Alimentação', es: 'Alimentación' },
};

const userCreated: Category = {
  id: 'custom-1',
  name: 'My Custom',
  kind: CategoryKind.enum.expense,
  names: null,
};

describe('resolveDisplayName', () => {
  it('returns locale-specific name when present', () => {
    expect(resolveDisplayName(seeded, 'pt').name).toBe('Alimentação');
  });

  it('falls back to canonical name for missing locale', () => {
    expect(resolveDisplayName(seeded, 'fr').name).toBe('Food');
  });

  it('returns canonical name for user category', () => {
    expect(resolveDisplayName(userCreated, 'pt').name).toBe('My Custom');
  });
});

describe('allNames', () => {
  it('returns canonical + all locale names for seeded category', () => {
    expect(allNames(seeded)).toEqual(['Food', 'Alimentação', 'Alimentación']);
  });

  it('returns only canonical name for user category', () => {
    expect(allNames(userCreated)).toEqual(['My Custom']);
  });
});

describe('hasNameCollision', () => {
  const categories = [seeded, userCreated];

  it('detects exact canonical name collision', () => {
    expect(hasNameCollision(categories, 'Food')).toBe(true);
  });

  it('detects accent-insensitive collision with locale name', () => {
    expect(hasNameCollision(categories, 'Alimentacao')).toBe(true);
  });

  it('detects case-insensitive collision', () => {
    expect(hasNameCollision(categories, 'food')).toBe(true);
  });

  it('returns false for non-colliding name', () => {
    expect(hasNameCollision(categories, 'Travel')).toBe(false);
  });
});

describe('resolveAndSort', () => {
  const transport: Category = {
    id: 'cat-transport',
    name: 'Transport',
    kind: CategoryKind.enum.expense,
    names: { pt: 'Transporte', es: 'Transporte' },
  };
  const health: Category = {
    id: 'cat-health',
    name: 'Health',
    kind: CategoryKind.enum.expense,
    names: { pt: 'Saúde', es: 'Salud' },
  };
  const categories = [transport, seeded, health];

  it('sorts by locale-resolved name in en', () => {
    const result = resolveAndSort(categories, 'en');
    expect(result.map((c) => c.name)).toEqual(['Food', 'Health', 'Transport']);
  });

  it('sorts by locale-resolved name in pt', () => {
    const result = resolveAndSort(categories, 'pt');
    expect(result.map((c) => c.name)).toEqual(['Alimentação', 'Saúde', 'Transporte']);
  });

  it('sorts by locale-resolved name in es', () => {
    const result = resolveAndSort(categories, 'es');
    expect(result.map((c) => c.name)).toEqual(['Alimentación', 'Salud', 'Transporte']);
  });
});

describe('buildSynonyms', () => {
  it('returns canonical name + locale names for resolved category', () => {
    const synonyms = buildSynonyms([seeded]);
    const resolved: Category = { ...seeded, name: 'Alimentação' };
    expect(synonyms(resolved)).toEqual(['Food', 'Alimentação', 'Alimentación']);
  });

  it('returns only canonical name for user category with no locale names', () => {
    const synonyms = buildSynonyms([userCreated]);
    expect(synonyms(userCreated)).toEqual(['My Custom']);
  });
});

describe('localizeCategoryName', () => {
  it('resolves to locale-specific name', () => {
    expect(localizeCategoryName('Food', { pt: 'Alimentação', es: 'Alimentación' }, 'pt')).toBe('Alimentação');
  });

  it('falls back to canonical name for missing locale', () => {
    expect(localizeCategoryName('Food', { pt: 'Alimentação' }, 'es')).toBe('Food');
  });

  it('returns canonical name when names is null', () => {
    expect(localizeCategoryName('My Custom', null, 'pt')).toBe('My Custom');
  });

  it('returns undefined when name is undefined', () => {
    expect(localizeCategoryName(undefined, { pt: 'Alimentação' }, 'pt')).toBeUndefined();
  });
});

describe('withKindLabel', () => {
  it('adds kindLabel for the given locale (data-first)', () => {
    const labeled = withKindLabel(seeded, Locale.enum.pt);
    expect(labeled.kindLabel).toBe('Despesa');
  });

  it('works as data-last for pipes', () => {
    const labeled = withKindLabel(Locale.enum.es)(seeded);
    expect(labeled.kindLabel).toBe('Gasto');
  });

  it('preserves original kind value', () => {
    const labeled = withKindLabel(seeded, Locale.enum.pt);
    expect(labeled.kind).toBe(CategoryKind.enum.expense);
  });

  it('labels income kind', () => {
    const income: Category = { id: 'cat-inc', name: 'Salary', kind: CategoryKind.enum.income, names: null };
    expect(withKindLabel(income, Locale.enum.en).kindLabel).toBe('Income');
  });
});

describe('hasSubCategoryNameCollision', () => {
  const siblings = [{ name: 'Fast Food' }, { name: 'Delivery' }];

  it('detects case-insensitive collision', () => {
    expect(hasSubCategoryNameCollision(siblings, 'fast food')).toBe(true);
  });

  it('returns false for non-colliding name', () => {
    expect(hasSubCategoryNameCollision(siblings, 'Dine-in')).toBe(false);
  });
});

describe('isCategoryUnreferenced', () => {
  it('returns true when all counts are zero', () => {
    expect(isCategoryUnreferenced({ transactions: 0, recurring: 0, subCategories: 0, budgets: 0 })).toBe(true);
  });

  it('returns false when any count is non-zero', () => {
    expect(isCategoryUnreferenced({ transactions: 1, recurring: 0, subCategories: 0, budgets: 0 })).toBe(false);
    expect(isCategoryUnreferenced({ transactions: 0, recurring: 1, subCategories: 0, budgets: 0 })).toBe(false);
    expect(isCategoryUnreferenced({ transactions: 0, recurring: 0, subCategories: 1, budgets: 0 })).toBe(false);
  });
});

describe('isKindAllowed', () => {
  it('allows both-kind categories for any transaction type', () => {
    expect(isKindAllowed('expense', 'both')).toBe(true);
    expect(isKindAllowed('income', 'both')).toBe(true);
  });

  it('allows matching kind', () => {
    expect(isKindAllowed('expense', 'expense')).toBe(true);
    expect(isKindAllowed('income', 'income')).toBe(true);
  });

  it('rejects expense category for income transaction', () => {
    expect(isKindAllowed('income', 'expense')).toBe(false);
  });

  it('rejects income category for expense transaction', () => {
    expect(isKindAllowed('expense', 'income')).toBe(false);
  });
});

describe('resolveSubCategory', () => {
  const category = (id: string, name: string, names: Record<string, string> | null = null): Category => ({
    id,
    name,
    kind: 'expense',
    names,
  });
  const categories = [
    category('food', 'Food', { pt: 'Alimentação', es: 'Alimentación' }),
    category('home', 'Home'),
    category('beach', 'Casa (praia)'),
    category('praia', 'praia'),
  ];
  const sub = (id: string, name: string, parentId: string): SubCategory => ({
    id,
    name,
    parentId,
    parentName: categories.find((c) => c.id === parentId)?.name ?? '',
    kind: 'expense',
  });
  const subs = [
    sub('g-food', 'Groceries', 'food'),
    sub('g-home', 'Groceries', 'home'),
    sub('g-beach', 'Groceries', 'beach'),
    sub('gym', 'Gym (monthly)', 'home'),
    sub('bakery', 'Bakery', 'food'),
    sub('fresh', 'Groceries Fresh', 'food'),
    sub('c6', 'C6', 'home'),
  ];
  const resolve = (query: string, locale: 'en' | 'pt' = 'en') => resolveSubCategory(subs, categories, query, locale);
  const foundId = (query: string, locale: 'en' | 'pt' = 'en') => {
    const result = resolve(query, locale);
    return result.kind === 'found' ? result.entity.id : result.kind;
  };
  const ALL = [
    'Groceries (Food)',
    'Groceries (Home)',
    'Groceries (Casa (praia))',
    'Gym (monthly) (Home)',
    'Bakery (Food)',
    'Groceries Fresh (Food)',
    'C6 (Home)',
  ];

  it.each([
    ['Bakery', 'bakery'],
    ['Groceries (Food)', 'g-food'],
    ['Groceries (Home)', 'g-home'],
    ['groceries (FOOD)', 'g-food'],
    ['Groceries (Alimentação)', 'g-food'],
    ['groceries (alimentacao)', 'g-food'],
    ['Groceries(Home)', 'g-home'],
    ['Groceries (Casa (praia))', 'g-beach'],
    ['Gym (monthly)', 'gym'],
    ['Gym (monthly) (Home)', 'gym'],
    ['  GYM (Mônthly)  ', 'gym'],
    ['Fresh (Food)', 'fresh'],
    ['Bake', 'bakery'],
    ['g-home', 'g-home'],
  ])('finds %s', (query, id) => {
    expect(foundId(query)).toBe(id);
  });

  it('takes a name that is the whole query before reading a parent in it', () => {
    const literal = sub('literal', 'Groceries (Food)', 'home');
    const result = resolveSubCategory([...subs, literal], categories, 'Groceries (Food)', 'en');
    expect(result).toEqual({ kind: 'found', entity: literal });
  });

  it('reads the longest parent written at the end of the query, across categories', () => {
    const nested = [category('beach', 'Casa (praia)'), category('praia', 'praia)'), category('food', 'Food')];
    const owned = [sub('n-praia', 'Groceries', 'praia'), sub('n-food', 'Groceries', 'food')];
    const kindOf = (query: string) => resolveSubCategory(owned, nested, query, 'en');
    expect(kindOf('Groceries (Casa (praia))')).toMatchObject({ kind: 'none' });
    expect(kindOf('Groceries (praia))')).toEqual({ kind: 'found', entity: owned[0] });
  });

  it('does not pick a name that only holds the unknown parent in its middle', () => {
    const owned = [sub('plain', 'Groceries', 'food'), sub('long', 'Groceries (Home) deliveries', 'food')];
    const result = resolveSubCategory(owned, [category('food', 'Food')], 'Groceries (Home)', 'en');
    expect(result).toMatchObject({ kind: 'none' });
  });

  describe('a full name whose parent does not exist', () => {
    const food = [category('food', 'Food')];
    const weekly = sub('weekly', 'Weekly Groceries (Home)', 'food');
    const both = [sub('plain', 'Groceries', 'food'), weekly];
    const kindOf = (owned: SubCategory[], query: string) => resolveSubCategory(owned, food, query, 'en').kind;

    it.each(['Groceries (Home)', '  GRÓCERIES (hóme) ', 'Groceries(Home)', 'ly Groceries (Home)'])(
      'refuses %s, never a longer name ending in it',
      (query) => {
        expect(kindOf(both, query)).toBe('none');
        expect(kindOf([weekly], query)).toBe('none');
      },
    );

    it.each(['Weekly Groceries (Home)', ' weekly grocéries (HOME) ', 'weekly'])('still finds it by %s', (query) => {
      expect(resolveSubCategory(both, food, query, 'en')).toEqual({ kind: 'found', entity: weekly });
    });

    describe('when the name itself starts with parentheses', () => {
      const bulk = sub('bulk', '(Bulk) Groceries', 'food');
      const long = sub('long', 'Weekly (Bulk) Groceries (Cabin)', 'food');

      it.each([
        ['(Bulk) Groceries (Cabin)', long],
        ['(A) (Cabin)', sub('pair', 'Weekly (A) (Cabin)', 'food')],
        ['((Bulk)) (Cabin)', sub('doubled', 'Weekly ((Bulk)) (Cabin)', 'food')],
        ['(Bulk) Groceries (Cabin (old))', sub('old', 'Weekly (Bulk) Groceries (Cabin (old))', 'food')],
        ['Groceries (Cabin (old))', sub('plain-old', 'Weekly Groceries (Cabin (old))', 'food')],
      ])('refuses %s, never a longer name ending in it', (query, longer) => {
        expect(kindOf([bulk, longer], query)).toBe('none');
        expect(kindOf([longer], query)).toBe('none');
      });

      it.each([
        ['(Bulk) Groceries', bulk],
        ['Weekly (Bulk) Groceries (Cabin)', long],
        ['(Bulk) Groceries (Food)', bulk],
      ])('still finds %s', (query, entity) => {
        expect(resolveSubCategory([bulk, long], food, query, 'en')).toEqual({ kind: 'found', entity });
      });
    });

    it('refuses it when the parentheses hold a line break', () => {
      const broken = sub('broken', 'Weekly Groceries (Summer\nCabin)', 'food');
      expect(kindOf([both[0]!, broken], 'Groceries (Summer\nCabin)')).toBe('none');
      expect(kindOf([broken], 'Groceries (Summer\nCabin)')).toBe('none');
    });
  });

  describe('a fragment ending in a parenthesis', () => {
    const monthly = sub('monthly', 'Gym (monthly)', 'home');
    const promo = sub('promo', 'Gym (promo (Q1))', 'home');

    it.each([
      ['(monthly)', monthly],
      ['monthly)', monthly],
      ['(promo (Q1))', promo],
    ])('refuses %s, though a name ends in it', (query, entity) => {
      expect(resolveSubCategory([entity], categories, query, 'en')).toMatchObject({ kind: 'none' });
    });

    it.each([monthly, promo])('still finds $name by its full name', (entity) => {
      expect(resolveSubCategory([entity], categories, entity.name, 'en')).toEqual({ kind: 'found', entity });
    });
  });

  it('lists a label without stray spaces, which is accepted back', () => {
    const trail = [category('trail', 'Trail '), category('home', 'Home')];
    const twins = [sub('t-trail', 'Twin ', 'trail'), sub('t-home', 'Twin', 'home')];
    const padded = [{ ...twins[0]!, parentName: 'Trail ' }, twins[1]!];
    const result = resolveSubCategory(padded, trail, 'Twin', 'en');
    expect(result).toMatchObject({ kind: 'ambiguous', candidates: ['Twin (Trail)', 'Twin (Home)'] });
    expect(resolveSubCategory(padded, trail, 'Twin (Trail)', 'en')).toEqual({ kind: 'found', entity: padded[0] });
  });

  it('lists an ambiguous name with each parent', () => {
    expect(resolve('Groceries')).toEqual({ kind: 'ambiguous', query: 'Groceries', candidates: ALL.slice(0, 3) });
  });

  it.each(['en', 'pt'] as const)('lists candidates in %s that are each accepted back as their own', (locale) => {
    const result = resolve('nothing', locale);
    const candidates = result.kind === 'none' ? result.candidates : [];
    expect(candidates.map((candidate) => foundId(candidate, locale))).toEqual(subs.map((s) => s.id));
  });

  it.each([
    ['a parent that does not have it', 'Bakery (Home)'],
    ['a parent that does not exist', 'Groceries (Hoem)'],
    ['a parent with no sub-categories', 'Bakery (praia)'],
    ['no name before the parent', '(Food)'],
    ['an unknown UUID that a name sits inside', '9f8b2c6e-1d2a-4f3b-9c6a-7e5d4c3b2ac6'],
  ])('refuses %s as unknown, listing every sub-category', (_case, query) => {
    expect(resolve(query)).toEqual({ kind: 'none', query, candidates: ALL });
  });
});
