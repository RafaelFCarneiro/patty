const PLACEHOLDER = /\{(\w+)\}/g;

/** `{name}` placeholders filled from `values`; an unknown one stays as written. */
export const fillText = (text: string, values: Readonly<Record<string, string | number>>): string =>
  text.replace(PLACEHOLDER, (placeholder, name: string) => (name in values ? String(values[name]) : placeholder));
