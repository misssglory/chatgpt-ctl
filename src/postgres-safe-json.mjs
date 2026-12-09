// PostgreSQL jsonb rejects NUL and unpaired UTF-16 surrogates, including
// those introduced by truncating otherwise valid command output.
export function postgresSafeText(value) {
  return value.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

// Snapshot JSON-compatible data, including object keys. Preserve literal
// backslash escape sequences and valid supplementary Unicode characters.
export function postgresSafeJson(value) {
  const clean = item => {
    if (typeof item === 'string') return postgresSafeText(item);
    if (Array.isArray(item)) return item.map(clean);
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item).map(([key, val]) => [postgresSafeText(key), clean(val)]));
    }
    return item;
  };
  return clean(JSON.parse(JSON.stringify(value)));
}
