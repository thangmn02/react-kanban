import { expect, test, type Page } from '@playwright/test';

/**
 * The Beat Grid keeps four rows until the Companion hears a lead, then a fifth row follows it: a note strikes one
 * pad, which stays softly lit while the note is held.
 * A fake Companion answers the page bridge, so no extension and no audio are needed.
 */
async function companion(page: Page) {
  await page.addInitScript(() => {
    const start = Date.now(), channel = 'kanban-music-v1';
    const live = { sync: { mode: 'capture', captureId: 'capture' } as Record<string, unknown>, owner: undefined as undefined | { sessionId: string; subscriptionId: string }, sequence: 0 };
    const clock = () => ({ playing: true, paused: false, currentTime: 30 + (Date.now() - start) / 1000, sampledAt: Date.now(), playbackRate: 1 });
    const session = () => ({ id: 'tab-1', title: 'Song', artist: 'Singer', source: 'YouTube', canControl: true, canSeek: true, duration: 300, volume: .5, ...clock(), syncState: live.sync });
    const send = (event: Record<string, unknown>) => live.owner && window.postMessage({ channel, direction: 'extension-event', event: 'beat', ...live.owner, captureId: 'capture', emittedAt: Date.now(), ...event }, window.location.origin);
    window.addEventListener('message', event => {
      const data = event.data;
      if (event.source !== window || data?.channel !== channel || data.direction !== 'app-to-extension') return;
      window.postMessage({ channel, direction: 'extension-to-app', requestId: data.requestId, ok: true, sessions: [session()], syncState: live.sync }, window.location.origin);
      if (data.action === 'dock.beat.sync.start') { live.owner = { sessionId: data.sessionId, subscriptionId: data.subscriptionId }; send({ kind: 'sync.state', ...live.sync }); }
    });
    setInterval(() => send({ kind: 'clock', clock: clock() }), 400);
    const timed = () => ({ targetPlaybackTime: clock().currentTime + .12, playbackClock: clock() });
    Object.assign(window, { koraFake: {
      ready: () => Boolean(live.owner),
      beat: (bands: string[]) => send({ kind: 'onset', sequence: ++live.sequence, bands, ...timed() }),
      sing: (level: number) => {
        if (level && !live.sync.capability) { live.sync = { ...live.sync, capability: { version: 1, mode: 'degraded', support: 'experimental', reason: 'lab-lead', leadLive: true } }; send({ kind: 'sync.state', ...live.sync }); }
        send({ kind: 'lead.level', level, ...timed() });
      },
    } });
  });
}
interface Fake { ready(): boolean; beat(bands: string[]): void; sing(level: number): void }
const fake = <K extends 'beat' | 'sing'>(page: Page, name: K, value: Parameters<Fake[K]>[0]) => page.evaluate(([method, argument]) => {
  const target = (window as unknown as { koraFake: Fake }).koraFake;
  if (method === 'beat') target.beat(argument as string[]); else target.sing(argument as number);
}, [name, value] as const);

test('the fifth row appears with a lead, keeps one pad lit while a note is held and goes dark when it ends', async ({ page }, info) => {
  await companion(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/focus?tab=beat');
  await expect.poll(() => page.evaluate(() => (window as unknown as { koraFake: Fake }).koraFake.ready())).toBe(true);
  const rows = page.locator('.semantic-motion .beat-channel'), held = page.locator('[data-motion-band="melody"] [data-motion-sustain]');
  const heads = page.locator('[data-motion-band="melody"] [data-motion-active]');
  await expect(rows).toHaveCount(4);
  await fake(page, 'beat', ['kick', 'hat']);
  await expect(page.locator('[data-motion-band="kick"] [data-motion-active]').first()).toBeAttached();
  await expect(rows).toHaveCount(4);
  await page.screenshot({ path: info.outputPath('four-rows.png') });

  // The first sounding note opens the row; a held note then keeps its own pad lit.
  await fake(page, 'sing', .8);
  await expect(rows).toHaveCount(5);
  await fake(page, 'beat', ['melody']);
  await fake(page, 'sing', .9);
  await expect(held).toHaveCount(1);
  await expect(heads).toHaveCount(1);
  // The next note strikes while the sound goes on, together with the drums.
  await fake(page, 'beat', ['kick', 'bass', 'melody']);
  await expect(page.locator('[data-motion-band="kick"] [data-motion-active]').first()).toBeAttached();
  await fake(page, 'sing', .9);
  await expect(held).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('five-rows.png') });

  // The note ends: only the light goes, the layout does not jump.
  await fake(page, 'sing', 0);
  await expect(held).toHaveCount(0);
  await expect(rows).toHaveCount(5);
  // A short note strikes a single pad and leaves by itself.
  await fake(page, 'beat', ['melody']);
  await expect(heads).toHaveCount(1);
  await expect(heads).toHaveCount(0, { timeout: 2500 });
  // A stalled feed cannot leave the row lit.
  await fake(page, 'sing', .7);
  await fake(page, 'beat', ['melody']);
  await expect(held.first()).toBeAttached();
  await expect(held).toHaveCount(0, { timeout: 2500 });
});
