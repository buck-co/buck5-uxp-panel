import { describe, expect, test } from 'bun:test';
import { reviewProtocol } from '../src/connection/native-addon';
import { dataFolderJournal } from '../src/publisher/journal';
import { isMissingRoute, publishGroup } from '../src/publisher/registry';
import { checkReviewModule, reviewProgress } from '../src/publisher/review';
import { waitForRender } from '../src/publisher/settle';
import {
  currentWorkfileVersion,
  nextWorkfileVersion,
  saveWorkfileVersion,
  workfilePathAtVersion,
} from '../src/publisher/version-up';

describe('workfile version up', () => {
  test('uses the highest matching workfile and preserves the series and padding', () => {
    const source = '/w/POST_Online_v003.prproj';
    expect(
      nextWorkfileVersion(source, [
        'POST_Online_v003.prproj',
        'POST_Online_v007.prproj',
        'Other_v010.prproj',
        'POST_Online_v008.mov',
      ]),
    ).toBe(8);
    expect(workfilePathAtVersion(source, 8)).toBe('/w/POST_Online_v008.prproj');
    expect(workfilePathAtVersion('/w/a_v0009.prproj', 10)).toBe(
      '/w/a_v0010.prproj',
    );
    expect(workfilePathAtVersion('/w/DEV_2026.prproj', 1)).toBe(
      '/w/DEV_2026_v001.prproj',
    );
    expect(currentWorkfileVersion('/w/DEV_2026.prproj')).toBeUndefined();
    expect(
      nextWorkfileVersion('/w/DEV_2026.prproj', ['DEV_2026_v003.prproj']),
    ).toBe(4);
  });
  test('Save As refuses a competing version and verifies a nonempty result at the exact target', async () => {
    const project = {
      id: 'a',
      name: 'Edit_v002.prproj',
      path: '/w/Edit_v002.prproj',
    };
    const target = '/w/Edit_v004.prproj';
    let bytes = 0,
      saves = 0;
    const entries = [
      {
        name: 'Edit_v004.prproj',
        nativePath: target,
        getMetadata: async () => ({ size: bytes }),
      },
    ];
    const folder = { nativePath: '/w', getEntries: async () => entries };
    const host = {
      saveAs: async () => {
        saves++;
      },
      current: async () => ({ ...project, path: target }),
    };
    const save = () =>
      saveWorkfileVersion(
        project,
        4,
        { findFolder: async () => folder },
        host,
        () => false,
      );
    await expect(save()).rejects.toThrow('already taken');
    expect(saves).toBe(0);
    const saved = entries[0];
    entries.length = 0;
    host.saveAs = async () => {
      saves++;
      entries.push(saved);
    };
    await expect(save()).rejects.toThrow('verify');
    entries.length = 0;
    bytes = 23;
    expect((await save()).path).toBe(target);
  });
});

describe('Aquarium registry helpers', () => {
  test('groups by creative, edit and task', () => {
    const entity = (name: string) => ({ id: name, name, type: 'x' });
    expect(
      publishGroup({
        project: entity('P'),
        editGroup: entity('Campaign'),
        edit: entity('Launch'),
        task: entity('Online'),
      }),
    ).toBe('Campaign_Launch_Online');
  });
  test('recognizes a missing route but not other failures', () => {
    expect(isMissingRoute({ status: 404 })).toBe(true);
    expect(isMissingRoute({ response: { status: 405 } })).toBe(true);
    expect(isMissingRoute(new Error('Request failed: 404 Not Found'))).toBe(
      true,
    );
    expect(isMissingRoute({ status: 500, message: 'Server error' })).toBe(
      false,
    );
    expect(isMissingRoute(new Error('Validation failed'))).toBe(false);
  });
});

describe('render settling', () => {
  function clock() {
    let time = 0;
    return {
      now: () => time,
      sleep: async (ms: number) => {
        time += ms;
      },
    };
  }
  test('waits for the file to exist and stop growing', async () => {
    const sizes = [null, 10, 20, 20, 20, 20];
    let index = 0;
    const c = clock();
    const size = await waitForRender(
      async () => sizes[Math.min(index++, sizes.length - 1)],
      () => false,
      { ...c, intervalMs: 10, stableMs: 20 },
    );
    expect(size).toBe(20);
  });
  test('a completion event finishes immediately', async () => {
    const c = clock();
    expect(
      await waitForRender(
        async () => 5,
        () => true,
        { ...c, intervalMs: 10 },
      ),
    ).toBe(5);
  });
  test('times out with a hint to start the queue', async () => {
    const c = clock();
    await expect(
      waitForRender(
        async () => null,
        () => false,
        {
          ...c,
          intervalMs: 1_000,
          timeoutMs: 60_000,
          label: 'MOV /a.mov',
        },
      ),
    ).rejects.toThrow('Start the Media Encoder queue');
  });
  test('stops when the Publisher closes', async () => {
    const c = clock();
    await expect(
      waitForRender(
        async () => null,
        () => false,
        {
          ...c,
          isClosed: () => true,
        },
      ),
    ).rejects.toThrow('Publisher closed');
  });
});

describe('publish journal', () => {
  test('persists every entry in the plugin data folder', async () => {
    let stored = '';
    const folder = async () => ({
      getEntry: async () => {
        if (!stored) throw new Error('missing');
        return { read: async () => stored };
      },
      createFile: async () => ({
        write: async (value: string) => {
          stored = value;
        },
      }),
    });
    const journal = dataFolderJournal(folder);
    expect(await journal.get('a')).toBeNull();
    await Promise.all([journal.set('a', '1'), journal.set('b', '2')]);
    expect(JSON.parse(stored)).toEqual({ a: '1', b: '2' });
    expect(await dataFolderJournal(folder).get('b')).toBe('2');
  });
});

describe('native MP4 review compatibility', () => {
  test('counts encoded frames and reserves completion for verified placement', () => {
    expect(reviewProgress(-1, 48, 0).message).toContain('Checking ProRes');
    expect(reviewProgress(1, 48, 1).percent).toBe(2);
    expect(reviewProgress(24, 48, 65)).toEqual({
      message: 'FFmpeg 50% · 24/48 frames · 1:05',
      percent: 50,
    });
    expect(reviewProgress(48, 48, 66).percent).toBe(99);
    expect(reviewProgress(-2, 48, 67).message).toContain('Verifying MP4');
    expect(reviewProgress(-3, 48, 68).message).toContain('Copying');
    expect(reviewProgress(-4, 48, 69).percent).toBe(100);
    expect(() => reviewProgress(-5, 48, 0)).toThrow('Invalid');
  });
  test('blocks the stale helper before any native job runs', () => {
    const actions: string[] = [];
    const reviewJob = (action: string) => actions.push(action);
    for (const marker of [undefined, 'old']) {
      expect(() =>
        checkReviewModule({ reviewJob, reviewProtocol: marker }),
      ).toThrow('incompatible');
    }
    expect(actions).toEqual([]);
    checkReviewModule({ default: { reviewProtocol, reviewJob } });
    expect(actions).toEqual(['check']);
  });

  test('preserves the native tool installation error', () => {
    expect(() =>
      checkReviewModule({
        reviewProtocol,
        reviewJob() {
          throw new Error('FFmpeg unavailable');
        },
      }),
    ).toThrow('FFmpeg unavailable');
  });
});
