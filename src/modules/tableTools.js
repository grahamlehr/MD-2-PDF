/* --- Table Tools: pure text operations on GFM (pipe) tables --- */
// No DOM or CodeMirror imports, so these can be tested with plain node.
// Table rows are numbered from the top of the table: 0 is the header, 1 the
// delimiter and 2 onwards the body. Cells are kept as raw Markdown.

// What ends a table body, mirroring markdown-it (and this app's page break tokens).
const BLOCK_START = new RegExp([
  '^#{1,6}(?:\\s|$)',
  '^>',
  '^(?:[-*+]|\\d{1,9}[.)])(?:\\s|$)',
  '^(?:`{3,}[^`]*$|~{3,})',
  '^([-*_])(?:\\s*\\1){2,}\\s*$',
  '^<(?:!|\\?|(?:script|pre|style|textarea)(?:\\s|>|$))',
  '^</?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\\s|/?>|$)',
  '^(?:\\[\\[page-?break\\]\\]|\\[page-?break\\]|\\\\pagebreak)',
].join('|'), 'i');

const indentOf = (line) => /^[ \t]*/.exec(line)[0];
const width = (indent) => indent.replace(/\t/g, '    ').length;

// Cell positions within a row. GFM splits on any pipe not preceded by a
// backslash, even inside a code span.
const segments = (line) => {
  const found = [];
  let from = 0;
  for (let i = 0; i <= line.length; i++) {
    if (i === line.length || (line[i] === '|' && line[i - 1] !== '\\')) {
      found.push({ from, to: i });
      from = i + 1;
    }
  }
  // The outer pipes are optional, so the blank pieces outside them are not cells.
  const blank = (s) => !line.slice(s.from, s.to).trim();
  if (found.length > 1 && blank(found[0])) found.shift();
  if (found.length && blank(found[found.length - 1])) found.pop();
  return found;
};

export const splitRow = (line) => segments(line).map((s) => line.slice(s.from, s.to).trim());

export function parseDelimiter(line) {
  const text = line.trim();
  // Without a pipe or colon, "---" is a divider or heading underline, not a table.
  if (!/^[-:|][-:| \t]*$/.test(text) || /^-[ \t]/.test(text) || !/[|:]/.test(text)) return null;
  const cells = splitRow(text);
  if (!cells.length || !cells.every((c) => /^:?-+:?$/.test(c))) return null;
  return cells.map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    return left && right ? 'center' : right ? 'right' : left ? 'left' : 'none';
  });
}

// Four spaces means a code block, unless the line belongs to a list item.
const isCode = (lines, i) => {
  if (width(indentOf(lines[i])) < 4) return false;
  for (let n = i - 1; n >= 0; n--) {
    if (lines[n].trim() && !/^[ \t]/.test(lines[n])) return !/^(?:[-*+]|\d{1,9}[.)])\s/.test(lines[n]);
  }
  return true;
};

const fit = (cells, count) => Array.from({ length: count }, (_, i) => cells[i] || '');

const tableAt = (lines, i) => {
  if (i + 1 >= lines.length || !lines[i].includes('|') || isCode(lines, i) || isCode(lines, i + 1)) return null;
  const aligns = parseDelimiter(lines[i + 1]);
  const header = splitRow(lines[i].trim());
  if (!aligns || header.length !== aligns.length) return null;
  const indent = indentOf(lines[i]);
  const rows = [];
  let end = i + 1;
  while (end + 1 < lines.length) {
    const next = lines[end + 1];
    const text = next.trim();
    if (!text || BLOCK_START.test(text) || width(indentOf(next)) - width(indent) >= 4) break;
    rows.push(fit(splitRow(text), header.length));
    end++;
  }
  return { start: i, end, indent, header, aligns, rows };
};

/** The table containing lines[index], or null. */
export function findTable(lines, index) {
  if (!lines[index] || !lines[index].trim()) return null;

  // Front matter is settings, never a table.
  let i = 0;
  if (lines[0] === '---') {
    const close = lines.findIndex((l, n) => n > 1 && l.startsWith('---'));
    if (close > 0) i = close + 1;
  }

  // Scan from the top, so fences and earlier tables decide what each line is.
  let fence = null;
  for (; i <= index; i++) {
    if (fence) {
      const close = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/.exec(lines[i]);
    if (open) {
      fence = open[1];
      continue;
    }
    const table = tableAt(lines, i);
    if (!table) continue;
    if (index <= table.end) return index >= table.start ? table : null;
    i = table.end;
  }
  return null;
}

/** Which column a character offset within a row falls in. */
export function columnAt(line, offset, count = Infinity) {
  const cells = segments(line);
  const found = cells.findIndex((s) => offset <= s.to);
  const column = found < 0 ? cells.length - 1 : found;
  return Math.max(0, Math.min(column, count - 1));
}

/** Offsets of a cell's text within a row, for placing the cursor. */
export function cellRange(line, column) {
  const cell = segments(line)[column];
  if (!cell) return { from: line.length, to: line.length };
  const raw = line.slice(cell.from, cell.to);
  const text = raw.trim();
  const from = cell.from + (text ? raw.indexOf(text) : Math.min(1, raw.length));
  return { from, to: from + text.length };
}

const COLONS = { none: 0, left: 1, right: 1, center: 2 };
const size = (text) => [...text].length;

/** Tidy Markdown lines for a table, with the pipes lined up. */
export function serialiseTable({ indent = '', header, aligns, rows }) {
  const widths = header.map((_, c) =>
    Math.max(3 + COLONS[aligns[c]], ...[header, ...rows].map((r) => size(r[c]))));
  const pad = (text, c) => {
    const space = widths[c] - size(text);
    const left = aligns[c] === 'right' ? space : aligns[c] === 'center' ? Math.floor(space / 2) : 0;
    return ' '.repeat(left) + text + ' '.repeat(space - left);
  };
  const rule = (align, c) => {
    const start = align === 'left' || align === 'center' ? ':' : '';
    const finish = align === 'right' || align === 'center' ? ':' : '';
    return start + '-'.repeat(widths[c] - COLONS[align]) + finish;
  };
  const join = (cells) => `${indent}| ${cells.join(' | ')} |`;
  return [join(header.map(pad)), join(aligns.map(rule)), ...rows.map((r) => join(r.map(pad)))];
}

// Each operation returns { lines, row, column }, or null when it would do nothing.
const result = (table, row, column) => ({ lines: serialiseTable(table), row, column });

export const tidy = (table, row, column) => result(table, row, column);

export function addRow(table, row) {
  const at = Math.max(0, row - 1); // from the header or delimiter, this is the first body row
  const rows = [...table.rows];
  rows.splice(at, 0, table.header.map(() => ''));
  return result({ ...table, rows }, at + 2, 0);
}

export function deleteRow(table, row, column) {
  if (row < 2) return null;
  const rows = table.rows.filter((_, i) => i !== row - 2);
  return result({ ...table, rows }, rows.length ? Math.min(row, rows.length + 1) : 0, column);
}

export function addColumn(table, row, column) {
  const insert = (cells, value) => [...cells.slice(0, column + 1), value, ...cells.slice(column + 1)];
  return result({
    ...table,
    header: insert(table.header, 'Column'),
    aligns: insert(table.aligns, 'none'),
    rows: table.rows.map((r) => insert(r, '')),
  }, 0, column + 1); // the header, ready to be named
}

export function deleteColumn(table, row, column) {
  if (table.header.length < 2) return null;
  const drop = (cells) => cells.filter((_, i) => i !== column);
  return result({
    ...table,
    header: drop(table.header),
    aligns: drop(table.aligns),
    rows: table.rows.map(drop),
  }, row, Math.min(column, table.header.length - 2));
}

export function setAlignment(table, row, column, align) {
  const aligns = table.aligns.map((a, i) => (i !== column ? a : a === align ? 'none' : align));
  return result({ ...table, aligns }, row, column);
}

// One delimited line into fields, allowing "quoted, fields" with doubled quotes.
const parseFields = (line, separator) => {
  const fields = [];
  let i = 0;
  for (;;) {
    let end = line.indexOf(separator, i);
    const quoted = /^ *"((?:[^"]|"")*)" */.exec(line.slice(i));
    const after = quoted ? i + quoted[0].length : -1;
    if (quoted && (after === line.length || line[after] === separator)) {
      fields.push(quoted[1].replace(/""/g, '"').trim());
      end = after === line.length ? -1 : after;
    } else {
      // An unclosed quote in CSV means this is prose, not data.
      if (separator === ',' && /^ *"/.test(line.slice(i))) return null;
      fields.push(line.slice(i, end < 0 ? line.length : end).trim());
    }
    if (end < 0) return fields;
    i = end + 1;
  }
};

/** Tab or comma separated lines as a table's lines, or null if not tabular. */
export function linesToTable(lines) {
  const filled = lines.filter((l) => l.trim());
  if (!filled.length) return null;
  let records;
  if (filled.every((l) => l.includes('\t'))) {
    records = filled.map((l) => parseFields(l, '\t'));
  } else {
    // Commas are common in prose, so CSV must be at least two lines that all agree.
    const first = lines.findIndex((l) => l.trim());
    const last = lines.length - 1 - [...lines].reverse().findIndex((l) => l.trim());
    records = lines.slice(first, last + 1).map((l) => parseFields(l, ','));
    const count = records[0]?.length;
    if (records.length < 2 || !records.every((r) => r && r.length === count && count > 1)) return null;
  }
  const count = Math.max(...records.map((r) => r.length));
  const [header, ...rows] = records.map((r) => fit(r, count).map((c) => c.replace(/(?<!\\)\|/g, '\\|')));
  return serialiseTable({ header, aligns: header.map(() => 'none'), rows });
}
