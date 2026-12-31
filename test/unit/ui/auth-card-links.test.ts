import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('a link on a sign-in card', () => {
  it('has the accent color wherever it stands, not the browser’s own, unreadable on the dark card', () => {
    expect(readFileSync('ui/app.css', 'utf-8')).toMatch(/^\.auth-card a \{\s*color: var\(--accent-primary\);/m);
  });
});
