import assert from 'node:assert/strict';

export async function checkSwipeKeyboard({ page, origin, synced }) {
  await page.goto(origin + '/folder/f');
  const skip = page.getByRole('button', { name: 'Skip today for Indigo' });
  await skip.waitFor();
  const key = name => page.keyboard.press(name);
  const focused = locator => locator.evaluate(el => document.activeElement === el);
  const card = name => page.locator(`a[href="/dog/${name}"]`);
  const unobscured = locator => locator.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth &&
      el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  for (let i = 0; i < 40 && !await focused(skip); i++) await key('Tab');
  assert(await focused(skip));
  await Promise.all([synced(), key('Enter')]);
  const undo = page.getByRole('button', { name: 'Undo skip for Indigo' });
  assert(await focused(undo));
  assert(await unobscured(undo), 'focused Undo must remain visible');
  assert(await unobscured(card('Indigo').getByText('Indigo', { exact: true })));
  assert(await unobscured(card('Maple')));
  await Promise.all([synced(), key('Space')]);
  assert(await focused(skip) && await unobscured(skip));
  for (const title of ['Rename', 'Move', 'Delete']) {
    await key('Tab');
    const button = page.locator('button:focus');
    assert.equal(await button.getAttribute('title'), title);
    assert(await unobscured(button));
  }
  await key('Tab');
  assert(await focused(card('Indigo')) && await unobscured(card('Indigo')));
  assert(!await unobscured(skip), 'actions should close when focus leaves');
  await key('Tab');
  assert(await focused(page.getByRole('button', { name: 'Skip today for Clover' })));
  assert(await unobscured(card('Indigo')));
  await key('Shift+Tab');
  assert(await focused(card('Indigo')) && await unobscured(card('Indigo')));
  await key('Enter');
  await page.waitForURL(origin + '/dog/Indigo');
  console.log('PASS keyboard skip, visible undo, tab traversal and single Enter');
}
