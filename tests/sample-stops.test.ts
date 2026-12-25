import { beforeEach, expect, test } from 'vitest';
import { call, workspace } from './helpers';
import { contents, none, openWindow, sample, stops, strays, unfinished, wholeSample } from './windows';
import { resetWorld } from './workers';

beforeEach(resetWorld);

test('stopped after any call, it shows nothing half loaded, and then finishes the same', async () => {
  const want = await wholeSample();
  for (const stop of stops(sample.calls)) {
    resetWorld();
    const { owner, ws } = await workspace();
    const first = await openWindow(owner, ws, stop);
    await expect(first.loadSample(first.store, ws), JSON.stringify(stop)).rejects.toThrow('closed');
    const meta = await call(owner, ws, 'workspace.get', {});
    const [begun, over] = [stop.after > 0 || stop.lost === 'answered', stop.after === sample.calls - 1 && stop.lost === 'answered'];
    expect([meta.tables.length, meta.metrics.length > 0, meta.dashboards.length > 0, meta.notes.length > 0]).toEqual(over ? [3, true, true, true] : [0, false, false, false]);
    expect(meta.unfinished.map((u) => u.kind)).toEqual(begun && !over ? ['sample'] : []);

    const second = await openWindow(owner, ws);
    await second.loadSample(second.store, ws);
    expect(contents(ws), JSON.stringify(stop)).toEqual(want);
    expect(await unfinished(owner, ws)).toEqual([]);
    // Parts that had arrived were not sent again.
    if (stop.after > 5) expect(second.calls()).toBeLessThan(sample.calls);
  }
  expect(strays()).toEqual(none);
});
