import assert from 'node:assert/strict';

// Reuse the retirement fixture's synthetic D1 accounts and folder navigation.
export async function checkDogNotice({ page, context, indigo, tap, synced, read, origin, folder }) {
  const cdp = await context.newCDPSession(page);
  let writes = 0;
  const count = req => { if (req.method() === 'PUT') writes++; };
  page.on('request', count);
  const before = (await read()).blob;
  async function swipe(cancel) {
    await indigo.scrollIntoViewIfNeeded();
    const box = await indigo.boundingBox();
    const send = (type, offset) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: offset === undefined ? [] : [{
        x: box.x + box.width - 18 - offset, y: box.y + box.height / 2,
      }],
    });
    await send('touchStart', 0);
    for (const offset of [25, 75, 125, 165]) {
      await send('touchMove', offset);
      await page.waitForTimeout(35);
    }
    await send(cancel ? 'touchCancel' : 'touchEnd');
    await page.waitForTimeout(300);
    const moved = box.x - (await indigo.boundingBox()).x;
    console.log('Swipe displacement', cancel, moved);
    assert(cancel ? Math.abs(moved) < 1 : moved > 150);
  }

  await swipe(true);
  await swipe(false);
  assert.equal(writes, 0);
  await Promise.all([synced(), tap('Skip today for Indigo')]);
  await indigo.getByText('Skipped today').waitFor();
  assert.equal((await read()).blob.dogs[1].skippedDate, '2026-12-28');
  await page.reload();
  await indigo.getByText('Skipped today').waitFor();
  await indigo.tap();
  await Promise.all([synced(), tap('Undo skip for Indigo')]);
  assert.equal((await read()).blob.dogs[1].skippedDate, null);
  await Promise.all([synced(), tap('Skip today for Indigo')]);
  await page.goto(origin + '/');
  const attention = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Needs Attention' }) });
  await page.getByText('Skipped today').first().waitFor();
  assert.equal(await attention.getByText('Indigo').count(), 0);
  await page.clock.fastForward(31 * 60 * 1000);
  await attention.getByText('Indigo').waitFor();
  assert.equal(await page.getByText('Skipped today').count(), 0);
  assert.equal(writes, 3);

  await folder();
  await indigo.tap();
  const input = page.getByRole('textbox', { name: 'Profile warning' });
  await tap('Add warning');
  await input.fill('Unsaved');
  await tap('Cancel');
  assert.equal(writes, 3);
  await tap('Add warning');
  await input.fill('Fixture warning');
  await Promise.all([synced(), tap('Save warning')]);
  await page.reload();
  await page.getByRole('note').getByText('Fixture warning').waitFor();
  await tap('Edit warning');
  await input.fill('Updated fixture');
  await Promise.all([synced(), tap('Save warning')]);
  const after = (await read()).blob;
  assert.equal(after.dogs[1].warning, 'Updated fixture');
  assert.equal(after.dogs[0].warning, undefined);
  assert.deepEqual(after.reports, before.reports);
  await tap('Edit warning');
  page.once('dialog', dialog => dialog.accept());
  await Promise.all([synced(), tap('Clear warning')]);
  await page.reload();
  await page.getByRole('button', { name: 'Add warning' }).waitFor();
  assert.equal((await read()).blob.dogs[1].warning, null);
  assert.equal(writes, 6);
  page.off('request', count);
  await cdp.detach();
  console.log('PASS swipe, cancel, undo, midnight, warning and unchanged reports', writes);
}
