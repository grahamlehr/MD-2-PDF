/* --- Formatting Toolbar: Markdown formatting for the CodeMirror editor --- */
import { undo, redo } from '@codemirror/commands';

export function mountToolbar(toolbar, editor) {
  const view = editor.editorView;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

  // A line is: quote markers, indent, block marker, text. Pasted "•" bullets count as markers.
  const LINE = /^((?:>[ \t]?)*)([ \t]*)(#{1,6}(?:[ \t]+|$)|[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)|[-*+](?:[ \t]+|$)|\d{1,9}[.)](?:[ \t]+|$)|[•◦▪●][ \t]*)?(.*)$/;
  const parse = (text) => {
    const [, quote, indent, marker = '', body] = LINE.exec(text);
    let type = 'p';
    if (/^#/.test(marker)) type = 'h' + marker.trim().length;
    else if (/\[/.test(marker)) type = 'task';
    else if (/^\d/.test(marker)) type = 'ol';
    else if (/^[-*+]/.test(marker)) type = 'ul';
    return { quote, indent, marker, body, type };
  };
  const isList = (type) => type === 'ul' || type === 'ol' || type === 'task';

  const dispatch = (spec) => view.dispatch({ scrollIntoView: true, userEvent: 'format', ...spec });

  // The settings block (YAML front matter) must stay intact, so formatting starts below it.
  const getRange = () => {
    const text = view.state.doc.toString();
    const front = /^---\n[\s\S]*?\n---[^\n]*/.exec(text);
    let start = 0;
    if (front) {
      start = front[0].length + 1;
      if (start > text.length) dispatch({ changes: { from: text.length, insert: '\n' } });
    }
    const { from, to } = view.state.selection.main;
    return { from: Math.max(from, start), to: Math.max(to, start) };
  };

  const getLines = ({ from, to }) => {
    const { doc } = view.state;
    const lines = [];
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) lines.push(doc.line(n));
    // A selection ending at the very start of a line does not include that line.
    if (lines.length > 1 && lines[lines.length - 1].from === to) lines.pop();
    return lines;
  };

  const replaceLines = (lines, texts, before = '', after = '') => {
    const from = lines[0].from;
    const insert = texts.join('\n');
    const start = from + before.length;
    const { empty } = view.state.selection.main;
    const last = lines[lines.length - 1];
    dispatch({
      changes: { from, to: last.to, insert: before + insert + after },
      selection: empty && lines.length === 1
        ? { anchor: start + Math.max(0, insert.length - Math.max(0, last.to - Math.max(from, view.state.selection.main.head))) }
        : { anchor: start, head: start + insert.length },
    });
  };

  const neighbour = (line, offset) => {
    const { doc } = view.state;
    const n = line.number + offset;
    return n >= 1 && n <= doc.lines ? doc.line(n).text : '';
  };

  // Headings, lists and normal text: swap the marker at the start of each line.
  const setBlock = (type) => {
    const lines = getLines(getRange());
    const filled = lines.filter((l) => l.text.trim());
    const targets = filled.length ? filled : [lines[0]];
    const allSet = targets.every((l) => parse(l.text).type === type);
    const next = allSet ? 'p' : type;

    const above = parse(neighbour(lines[0], -1));
    let number = above.type === 'ol' && next === 'ol' ? parseInt(above.marker, 10) : 0;
    const texts = lines.map((line) => {
      if (!targets.includes(line)) return line.text;
      const p = parse(line.text);
      const indent = isList(next) && isList(p.type) ? p.indent : '';
      const quote = type === 'p' ? '' : p.quote;
      let marker = '';
      if (next[0] === 'h') marker = '#'.repeat(+next[1]) + ' ';
      else if (next === 'ul') marker = '- ';
      else if (next === 'task') marker = p.type === 'task' ? p.marker : '- [ ] ';
      else if (next === 'ol') marker = ++number + '. ';
      return quote + indent + marker + p.body;
    });

    // Markdown folds a plain line into the list item above it unless a blank line separates them.
    const below = neighbour(lines[lines.length - 1], 1);
    const aboveIsBlock = isList(above.type) || (above.quote && !parse(texts[0]).quote);
    const before = next === 'p' && aboveIsBlock ? '\n' : '';
    const after = isList(next) && below.trim() && parse(below).type === 'p' ? '\n' : '';
    replaceLines(lines, texts, before, after);
  };

  const toggleQuote = () => {
    const lines = getLines(getRange());
    const quoted = lines.every((l) => l.text.startsWith('>'));
    const texts = lines.map((l) => (quoted ? l.text.replace(/^>[ \t]?/, '') : '> ' + l.text));
    const above = neighbour(lines[0], -1);
    const below = neighbour(lines[lines.length - 1], 1);
    replaceLines(lines, texts,
      quoted && above.startsWith('>') ? '\n' : '',
      !quoted && below.trim() && !below.startsWith('>') ? '\n' : '');
  };

  // Bold, italic, strikethrough and inline code.
  const INLINE = {
    bold: { mark: '**', find: /(?<!\*)(\*{2,3})(?!\*)(?=\S)(.+?)(?<![\s*])\1(?!\*)/g },
    italic: { mark: '*', find: /(?<!\*)(\*{3}|\*)(?!\*)(?=\S)(.+?)(?<![\s*])\1(?!\*)/g },
    strike: { mark: '~~', find: /(?<!~)(~~)(?!~)(?=\S)(.+?)(?<![\s~])\1(?!~)/g },
    code: { mark: '`', find: /(?<!`)(`)(?!`)(.+?)(?<!`)\1(?!`)/g },
  };
  const spansIn = (line, kind) => {
    const { body } = parse(line.text);
    const base = line.to - body.length;
    return [...body.matchAll(INLINE[kind].find)].map((m) => ({ from: base + m.index, to: base + m.index + m[0].length }));
  };

  const toggleInline = (kind) => {
    const { mark } = INLINE[kind];
    const size = mark.length;
    const range = getRange();
    const { state } = view;
    const empty = range.from === range.to;

    const segments = getLines(range).map((line) => {
      const bodyFrom = line.to - parse(line.text).body.length;
      let from = Math.max(range.from, bodyFrom);
      let to = Math.max(from, Math.min(range.to, line.to));
      const text = state.sliceDoc(from, to);
      if (text.trim()) {
        from += text.length - text.trimStart().length;
        to -= text.length - text.trimEnd().length;
      } else if (!empty) return null;
      return { line, from, to, spans: spansIn(line, kind) };
    }).filter(Boolean);
    if (!segments.length) return;

    const enclosing = (s) => s.spans.find((x) => x.from <= s.from && x.to >= s.to && (!empty || (x.from < s.from && x.to > s.to)));
    const strip = (x) => [{ from: x.from, to: x.from + size }, { from: x.to - size, to: x.to }];

    if (empty && !enclosing(segments[0])) {
      const s = segments[0];
      const pos = s.from;
      if (state.sliceDoc(pos - size, pos) === mark && state.sliceDoc(pos, pos + size) === mark) {
        dispatch({ changes: { from: pos - size, to: pos + size } });
        return;
      }
      const word = state.wordAt(pos);
      if (!word || word.from >= pos || word.to <= pos) {
        dispatch({ changes: { from: pos, insert: mark + mark }, selection: { anchor: pos + size } });
        return;
      }
      s.from = word.from;
      s.to = word.to;
    }

    const changes = [];
    if (segments.every(enclosing)) {
      segments.forEach((s) => changes.push(...strip(enclosing(s))));
    } else {
      segments.filter((s) => !enclosing(s)).forEach((s) => {
        // Absorb existing spans that overlap, so markers never end up nested.
        const overlaps = s.spans.filter((x) => x.from < s.to && x.to > s.from);
        const from = Math.min(s.from, ...overlaps.map((x) => x.from));
        const to = Math.max(s.to, ...overlaps.map((x) => x.to));
        changes.push({ from, insert: mark }, ...overlaps.flatMap(strip), { from: to, insert: mark });
      });
    }
    const set = state.changes(changes);
    const { from, to } = state.selection.main;
    dispatch({
      changes: set,
      selection: empty
        ? { anchor: set.mapPos(range.from, 1) }
        : { anchor: set.mapPos(Math.max(from, range.from), 1), head: set.mapPos(to, -1) },
    });
  };

  const toggleCode = () => {
    const range = getRange();
    const lines = getLines(range);
    const first = lines[0];
    const last = lines[lines.length - 1];
    const { doc } = view.state;
    const fenced = /^```/.test(neighbour(first, -1)) && /^```\s*$/.test(neighbour(last, 1));
    if (fenced) {
      dispatch({ changes: [
        { from: doc.line(first.number - 1).from, to: first.from },
        { from: last.to, to: doc.line(last.number + 1).to },
      ] });
    } else if (lines.length > 1) {
      replaceLines(lines, lines.map((l) => l.text), '```\n', '\n```');
    } else toggleInline('code');
  };

  const insertLink = () => {
    const { from, to } = getRange();
    const text = view.state.sliceDoc(from, to);
    const isUrl = /^(https?:\/\/|mailto:|www\.)\S+$/i.test(text.trim());
    const label = isUrl || !text ? 'link text' : text.replace(/\s*\n\s*/g, ' ');
    const url = isUrl ? text.trim().replace(/^www\./i, 'https://www.') : 'https://';
    const urlFrom = from + label.length + 3;
    dispatch({
      changes: { from, to, insert: `[${label}](${url})` },
      selection: text && !isUrl
        ? { anchor: urlFrom, head: urlFrom + url.length }
        : { anchor: from + 1, head: from + 1 + label.length },
    });
  };

  // Dividers, page breaks and tables sit on their own lines with blank lines around them.
  const insertBlock = (text, select) => {
    const line = view.state.doc.lineAt(getRange().to);
    const blank = !line.text.trim();
    const from = blank ? line.from : line.to;
    const before = !blank ? '\n\n' : neighbour(line, -1).trim() ? '\n' : '';
    const after = neighbour(line, 1).trim() || line.number === view.state.doc.lines ? '\n\n' : '\n';
    const start = from + before.length;
    dispatch({
      changes: { from, to: line.to, insert: before + text + after },
      selection: select
        ? { anchor: start + text.indexOf(select), head: start + text.indexOf(select) + select.length }
        : { anchor: start + text.length + after.length },
    });
  };

  const TABLE = '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Text | Text | Text |\n| Text | Text | Text |';
  const actions = {
    undo: () => undo(view),
    redo: () => redo(view),
    quote: toggleQuote,
    code: toggleCode,
    link: insertLink,
    table: () => insertBlock(TABLE, 'Column 1'),
    hr: () => insertBlock('---'),
    pagebreak: () => insertBlock('[[pagebreak]]'),
  };
  ['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'task'].forEach((t) => { actions[t] = () => setBlock(t); });
  ['bold', 'italic', 'strike'].forEach((k) => { actions[k] = () => toggleInline(k); });

  const buttons = [...toolbar.querySelectorAll('[data-format]')];
  const refresh = () => {
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    const { type, quote } = parse(line.text);
    buttons.forEach((b) => {
      const f = b.dataset.format;
      let on;
      if (/^(p|h\d|ul|ol|task)$/.test(f)) on = f === type;
      else if (f === 'quote') on = !!quote;
      else if (INLINE[f]) on = spansIn(line, f).some((x) => x.from <= from && x.to >= to && (from !== to || (x.from < from && x.to > to)));
      else return;
      b.setAttribute('aria-pressed', on);
    });
  };

  const run = (name) => {
    actions[name]();
    view.focus();
  };

  const shortcuts = {};
  buttons.forEach((b) => {
    const { shortcut, format } = b.dataset;
    if (!shortcut) return;
    const parts = shortcut.split('+');
    const key = parts.pop().toUpperCase();
    // CodeMirror already handles undo and redo keys.
    if (key !== 'Z') shortcuts[shortcut] = format;
    const names = isMac ? { alt: '⌥', shift: '⇧' } : { alt: 'Alt+', shift: 'Shift+' };
    b.title += ` (${isMac ? '' : 'Ctrl+'}${parts.map((p) => names[p]).join('')}${isMac ? '⌘' : ''}${key})`;
  });

  toolbar.addEventListener('mousedown', (e) => e.preventDefault()); // keep the editor's selection
  toolbar.addEventListener('click', (e) => {
    const button = e.target.closest('[data-format]');
    if (button) run(button.dataset.format);
  });
  editor.containerEl.addEventListener('keydown', (e) => {
    if (!(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
    if (!isMac && e.getModifierState('AltGraph')) return; // AltGr types characters on many keyboards
    // Digits use the physical key, because Shift and Option change what they type.
    const key = /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.key.toLowerCase();
    const name = shortcuts[(e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') + key];
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    run(name);
  }, true);

  const notify = editor.onSelectionChange;
  editor.onSelectionChange = (info) => { notify(info); refresh(); };
  refresh();
}
