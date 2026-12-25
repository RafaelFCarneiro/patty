import { describe, expect, it } from 'vitest';
import { periodErrors } from '../../../src/models/date.js';

describe('periodErrors.partialPeriod', () => {
  it('names both ways out of a half period', () => {
    const [issue] = periodErrors.partialPeriod.issues;
    expect(issue).toContain('month and year together');
    expect(issue).toContain('drop both and use from/to');
  });
});
