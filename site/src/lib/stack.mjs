// A filter that stacks: a group of boxes (components/StackBoxes.astro) where any number can be
// checked, and only what has all of them shows. No imports, so it runs in the browser and at build.

// Whether something with these tags has every one picked.
export const hasAll = (tags, picked) => picked.every((p) => tags.includes(p));

// The tags that at least one of these has. Of what's showing, that's every tag that can be added
// and still leave something, since what's showing already has every one picked.
export const tagsOf = (lists) => new Set(lists.flat());

const boxes = (form, name) => [...form.querySelectorAll(`input[name="${name}"]`)];
export const offered = (form, name) => boxes(form, name).map((b) => b.value);
export const picked = (form, name) => boxes(form, name).filter((b) => b.checked).map((b) => b.value);

export function setPicked(form, name, values) {
  for (const b of boxes(form, name)) b.checked = values.includes(b.value);
}

// Turns off the boxes that would leave nothing. A checked one always stays on, so it can be undone.
export function limitTo(form, name, tags) {
  for (const b of boxes(form, name)) b.disabled = !b.checked && !tags.has(b.value);
}
