// GB/T 7714-2015 著录格式（顺序编码制）。
const TYPE_CODES = Object.freeze({
  article: 'J',
  review: 'J',
  book: 'M',
  'book-chapter': 'M',
  dissertation: 'D',
  'proceedings-article': 'C'
});
const MAX_AUTHORS = 3;
const HAN = /[一-鿿]/;

export function formatReference(reference, number) {
  const chinese = HAN.test(reference.title) || reference.authors.some((name) => HAN.test(name));
  const code = TYPE_CODES[reference.workType] || 'Z';
  const parts = [`[${number}] ${formatAuthors(reference.authors, chinese)}. ${reference.title}[${code}]`];
  const where = [reference.venue, reference.year].filter(Boolean).join(', ');
  const volume = reference.volume ? `${reference.volume}${reference.issue ? `(${reference.issue})` : ''}` : '';
  const location = [where, volume].filter(Boolean).join(', ');
  if (location) parts.push(`${location}${reference.pages ? `: ${reference.pages}` : ''}`);
  if (reference.doi) parts.push(`DOI: ${reference.doi}`);
  return `${parts.join('. ')}.`;
}

function formatAuthors(authors, chinese) {
  if (authors.length === 0) return chinese ? '佚名' : 'Anon';
  const listed = authors.slice(0, MAX_AUTHORS).map((name) => (HAN.test(name) ? name : westernName(name)));
  const more = authors.length > MAX_AUTHORS ? (chinese ? ', 等' : ', et al') : '';
  return `${listed.join(', ')}${more}`;
}

// “Wei Zhang” → “ZHANG W”（姓大写在前，名取首字母）。
function westernName(name) {
  const tokens = name.replace(/\./g, ' ').trim().split(/\s+/);
  if (tokens.length < 2) return name.toUpperCase();
  const surname = tokens.at(-1).toUpperCase();
  const initials = tokens.slice(0, -1).map((token) => token[0].toUpperCase()).join(' ');
  return `${surname} ${initials}`;
}
