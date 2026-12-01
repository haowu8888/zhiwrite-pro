const TERM_SEPARATOR = /[、,，;；\s]+/;

export function parseProtectTerms(protect) {
  const terms = String(protect || '').split(TERM_SEPARATOR).filter(Boolean);
  return [...new Set(terms)];
}

export function findMissingProtectTerms(protect, output) {
  if (typeof output !== 'string' || !output) return [];
  return parseProtectTerms(protect).filter((term) => !output.includes(term));
}
