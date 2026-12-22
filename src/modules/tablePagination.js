/* --- Table Pagination: repeated headers and tidy table breaks for Paged.js --- */

const elementAtStart = (range) => {
  const { startContainer, startOffset } = range;
  if (startContainer.nodeType !== Node.ELEMENT_NODE) return startContainer.parentElement;
  const child = startContainer.childNodes[startOffset];
  return child?.nodeType === Node.ELEMENT_NODE ? child : startContainer;
};

const repeatedHeaderOf = (table) => table?.querySelector(':scope > thead[data-repeated-header]');

const isFirstOnPage = (el, rendered) => {
  for (let curr = el; curr && curr !== rendered; curr = curr.parentElement) {
    if (curr.previousElementSibling) return false;
  }
  return true;
};

// Browsers size columns from the rows present, so each page's share of a table would get different
// columns. Carry the widths over from the previous page instead.
const copyColumnWidths = (table) => {
  const cells = table.rows[0]?.cells || [];
  const parts = document.querySelectorAll(`.pagedjs_page table[data-ref="${table.dataset.ref}"]`);
  const previous = [...parts].filter((part) => part !== table).pop();
  const row = previous?.rows[0];
  if (!row || row.cells.length !== cells.length) return;
  const total = previous.offsetWidth;
  if (!total) return;
  [...row.cells].forEach((cell, i) => { cells[i].style.width = `${(cell.offsetWidth / total) * 100}%`; });
};

export function registerTableHooks(previewer, { repeatHeader }) {
  const hooks = previewer?.chunker?.hooks;
  if (!hooks?.renderNode || !hooks?.onOverflow) return;

  // Paged.js continues a split table without its header. Adding it as soon as the first row arrives
  // means its height is counted when the page is measured.
  hooks.renderNode.register((clone, node) => {
    const el = clone.nodeType === Node.ELEMENT_NODE ? clone : clone.parentElement;
    const table = el?.closest('table[data-split-from]');
    if (!table || table.dataset.continued) return;
    const row = el.closest('tr');
    if (!row || row.closest('table') !== table) return;
    table.dataset.continued = 'true';

    const source = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('table');
    const head = source?.querySelector(':scope > thead');
    if (!repeatHeader || !head || table.querySelector(':scope > thead')) return;
    const header = head.cloneNode(true);
    header.dataset.repeatedHeader = 'true';
    // Paged.js looks elements up by data-ref, so a copy must not answer for the original.
    [header, ...header.querySelectorAll('*')].forEach((item) => {
      item.removeAttribute('data-ref');
      item.removeAttribute('id');
    });
    table.prepend(header);
  });

  // Runs just before each measurement, once the cells exist.
  hooks.layout.register((wrapper) => {
    wrapper.querySelectorAll('table[data-split-from]').forEach(copyColumnWidths);
  });

  hooks.onOverflow.register((overflow, rendered, bounds, layout) => {
    if (!overflow) return;
    const start = elementAtStart(overflow);
    const table = start?.closest('table');
    if (!table || !rendered.contains(table)) return;

    const body = table.tBodies[0];
    const startsBody = start === body || (start.tagName === 'TR' && start === body?.rows[0]);
    const header = repeatedHeaderOf(table);

    // A row too tall to fit beneath the repeated header would be pushed on for ever, so give it the whole page.
    if (header) {
      if (!startsBody && !header.contains(start)) return;
      header.remove();
      return layout.findOverflow(rendered, bounds) || null;
    }

    // Never leave a header stranded at the foot of a page: move the whole table on, with any heading above it.
    if (!startsBody || !table.tHead || isFirstOnPage(table, rendered)) return;
    let from = table;
    while (from.dataset.previousBreakAfter === 'avoid' && from.previousElementSibling) from = from.previousElementSibling;
    if (isFirstOnPage(from, rendered)) from = table;
    const range = document.createRange();
    range.selectNode(from);
    range.setEndAfter(rendered.lastChild);
    return range;
  });
}
