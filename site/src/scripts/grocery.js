// The Grocery List page's Add box and staples. Items added here, or staples tapped when running
// low, stay on this phone (localStorage), so the list works when Claude isn't around and in a
// store with no signal; "Copy for Claude" hands them over to go into the note. Each change rereads
// what's saved first, so a page restored from the back-forward cache or a second tab can't write
// an old list over a newer one. Without JavaScript the page is the plain note.
import { empty, add, remove, setDone, has, copyText, parse } from '../lib/phone-list.mjs';

const KEY = `grocery-phone:${location.pathname}`;
const prose = document.querySelector('.prose');
const toBuy = prose?.querySelector('#to-buy');
const staplesHeading = prose?.querySelector('#staples');

let memory = empty();
let undo = null;

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) memory = parse(raw);
  } catch {}
  return memory;
}
function save(state) {
  memory = state;
  try {
    if (state.items.length) localStorage.setItem(KEY, JSON.stringify(state));
    else localStorage.removeItem(KEY);
  } catch {}
}
// Reads, applies one change, saves, and redraws. undoTo is what Undo brings back, if anything.
function change(fn, undoTo = null) {
  const next = fn(read());
  save(next);
  undo = undoTo;
  render();
}

function make(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const list = make('ul', { className: 'phone-items' });
const input = make('input', { type: 'text', placeholder: 'Add an item', autocomplete: 'off', enterKeyHint: 'done' });
input.setAttribute('aria-label', 'Add an item');
const form = make('form', { className: 'phone-add' }, [input, make('button', { type: 'submit', textContent: 'Add' })]);
const copyButton = make('button', { type: 'button', textContent: 'Copy for Claude' });
const clearButton = make('button', { type: 'button', textContent: 'Clear added' });
const undoButton = make('button', { type: 'button', textContent: 'Undo', hidden: true });
const status = make('p', { className: 'meta phone-status' });
status.setAttribute('role', 'status');
const tools = make('p', { className: 'phone-tools' }, [copyButton, ' ', clearButton, ' ', undoButton]);
const box = make('div', { className: 'phone' }, [list, form, tools, status]);
const chips = make('div', { className: 'chips' });

function render() {
  const state = memory;
  const focusedText = document.activeElement?.closest?.('.phone-items li')?.dataset.text;
  list.replaceChildren(...state.items.map((item) => {
    const check = make('input', { type: 'checkbox', checked: item.done });
    check.addEventListener('change', () => change((s) => setDone(s, item.text, check.checked)));
    const label = make('label', {}, [check, item.text]);
    const x = make('button', { type: 'button', className: 'phone-remove', textContent: '×' });
    x.setAttribute('aria-label', `Remove ${item.text}`);
    x.addEventListener('click', () => {
      change((s) => remove(s, item.text), structuredClone(read()));
      // The button is gone with its row, so focus goes to the Add box rather than the page.
      input.focus();
    });
    const li = make('li', { className: item.done ? 'done' : '' }, [label, x]);
    li.dataset.text = item.text;
    return li;
  }));
  if (focusedText) list.querySelector(`li[data-text="${CSS.escape(focusedText)}"] input`)?.focus();
  copyButton.hidden = clearButton.hidden = !state.items.length;
  undoButton.hidden = !undo;
  for (const chip of chips.children) chip.setAttribute('aria-pressed', String(has(state, chip.dataset.text)));
}

if (toBuy) {
  toBuy.after(box);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value;
    input.value = '';
    change((s) => add(s, text));
    input.focus();
  });
  clearButton.addEventListener('click', () => change(() => empty(), structuredClone(read())));
  undoButton.addEventListener('click', () => { const back = undo; if (back) change(() => back); });
  copyButton.addEventListener('click', async () => {
    const text = copyText(read());
    if (!text) { status.textContent = 'Everything added here is ticked; nothing to copy.'; return; }
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copied. Paste it to Claude; once the items are in the note, tap Clear added.';
    } catch {
      status.textContent = text;
    }
  });

  // Staples: the note's list becomes buttons that add a staple here when running low.
  const staples = staplesHeading?.nextElementSibling?.tagName === 'UL' ? staplesHeading.nextElementSibling
    : staplesHeading?.nextElementSibling?.nextElementSibling?.tagName === 'UL' ? staplesHeading.nextElementSibling.nextElementSibling : null;
  if (staples) {
    for (const li of staples.querySelectorAll(':scope > li')) {
      // The staple's own words, not a list nested under it.
      const own = li.cloneNode(true);
      own.querySelectorAll('ul, ol').forEach((n) => n.remove());
      const text = own.textContent.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const chip = make('button', { type: 'button', className: 'chip', textContent: text });
      chip.dataset.text = text;
      chip.addEventListener('click', () => change((s) => (has(s, text) ? remove(s, text) : add(s, text))));
      chips.append(chip);
    }
    staples.replaceWith(chips, make('p', { className: 'meta', textContent: 'Tap a staple when you’re low; it’s added under To buy on this phone.' }));
  }

  read();
  render();
  // Back through the back-forward cache, or another tab saved: redraw from what's saved now.
  const refresh = () => { undo = null; read(); render(); };
  addEventListener('pageshow', (e) => { if (e.persisted) refresh(); });
  addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) refresh(); });
}
