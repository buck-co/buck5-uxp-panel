import { describe, expect, test } from 'bun:test';
import type { BridgeSession } from '../src/connection/bridge';
import { WorkfileDriver } from '../src/workfiles/driver';
import {
  projectPath,
  type WorkfileAccess,
  type WorkfileHost,
  type WorkfileTool,
  type WorkProject,
} from '../src/workfiles/types';

function fixture() {
  let current: WorkProject | null = {
    id: 'premiere-guid',
    name: 'cut.prproj',
    path: '/work/cut.prproj',
  };
  const calls: string[] = [];
  const messages: string[] = [];
  const host: WorkfileHost = {
    current: async () => current,
    save: async () => {
      calls.push('save');
    },
    saveAs: async (_project, path) => {
      calls.push('saveAs');
      if (!current) throw new Error('No project');
      current = { ...current, path };
    },
    open: async (path) => {
      calls.push('open');
      current = { id: 'opened', name: 'opened', path };
    },
    create: async (path, template) => {
      calls.push(template ? 'from-template' : 'create');
      current = { id: 'new', name: 'new', path };
    },
  };
  const files: WorkfileAccess = {
    prepare: async () => {
      calls.push('prepare');
    },
    readable: async () => {
      calls.push('readable');
    },
    verify: async () => {
      calls.push('verify');
    },
  };
  const driver = new WorkfileDriver(host, files, (message) =>
    messages.push(message),
  );
  const launch: Record<string, unknown>[] = [];
  async function attach(tool: WorkfileTool) {
    const handlers = new Map<string, (payload: unknown) => unknown>();
    const session = {
      closed: false,
      handle: (name: string, handler: (payload: unknown) => unknown) =>
        handlers.set(name, handler),
    };
    await driver.attach(
      session as unknown as BridgeSession,
      tool,
      { id: 'aquarium-key', name: 'PRODUCTION' },
      async (options) => {
        launch.push(options);
      },
    );
    return {
      close: () => {
        session.closed = true;
      },
      has: (name: string) => handlers.has(name),
      call: async (name: string, payload?: unknown) => {
        const handler = handlers.get(name);
        if (!handler) throw new Error(`Missing handler: ${name}`);
        return await handler(payload);
      },
    };
  }
  return {
    host,
    files,
    calls,
    messages,
    launch,
    attach,
    setCurrent: (value: WorkProject | null) => {
      current = value;
    },
  };
}
describe('Premiere workfile driver', () => {
  test('uses pipeline identity, Shot mapping and Premiere extensions; conservatively asks before opening', async () => {
    const f = fixture(),
      s = await f.attach('OpenDialog');
    expect(await s.call('context')).toEqual({
      host: 'premierepro',
      full_path: '/work/cut.prproj',
      project: 'PRODUCTION',
      project_id: 'aquarium-key',
    });
    expect(await s.call('settings')).toMatchObject({
      template_mapping: { Shot: 'ae_shot_workfile' },
      extensions: ['Premiere Pro Project;.prproj'],
      default_extension: '.prproj',
      entity_types: ['Shot'],
    });
    expect(await s.call('is_file_saved')).toEqual({ value: false });
    expect(s.has('create_file')).toBe(false);
    f.setCurrent(null);
    const empty = await f.attach('OpenDialog');
    expect(await empty.call('is_file_saved')).toEqual({ value: true });
  });
  test('saves a new version only after validation and verifies the result', async () => {
    const f = fixture(),
      s = await f.attach('SaveDialog');
    expect(
      await s.call('save_file', {
        target_path: '/work/v002.prproj',
        overwrite: false,
        create_new_file: false,
      }),
    ).toEqual({ status: 'success' });
    expect(f.calls).toEqual(['prepare', 'saveAs', 'verify']);
    expect(await s.call('context')).toMatchObject({
      full_path: '/work/v002.prproj',
    });
    expect(s.has('open_file')).toBe(false);
  });
  test('collision, missing project and invalid extension never reach Premiere', async () => {
    const f = fixture(),
      s = await f.attach('SaveDialog');
    f.files.prepare = async () => {
      throw new Error('Destination exists');
    };
    expect(
      await s.call('save_file', { target_path: '/work/existing.prproj' }),
    ).toEqual({ status: 'failed' });
    expect(
      await s.call('save_file', { target_path: '/work/wrong.aep' }),
    ).toEqual({ status: 'failed' });
    f.setCurrent(null);
    const empty = await f.attach('SaveDialog');
    expect(
      await empty.call('save_file', { target_path: '/work/new.prproj' }),
    ).toEqual({ status: 'failed' });
    expect(f.calls).toEqual([]);
  });
  test('a failed save in Open rejects rather than letting Desktop continue opening', async () => {
    const f = fixture(),
      s = await f.attach('OpenDialog');
    f.host.save = async () => {
      throw new Error('Save cancelled');
    };
    await expect(s.call('save_file')).rejects.toThrow('Save cancelled');
    expect(f.calls).toEqual([]);
  });
  test('project switches and closed dialogs during filesystem checks prevent a write', async () => {
    for (const close of [false, true]) {
      const f = fixture(),
        s = await f.attach('SaveDialog');
      f.files.prepare = async () => {
        if (close) s.close();
        else
          f.setCurrent({
            id: 'other',
            name: 'other',
            path: '/work/other.prproj',
          });
      };
      expect(
        await s.call('save_file', { target_path: '/work/new.prproj' }),
      ).toEqual({ status: 'failed' });
      expect(f.calls).toEqual([]);
    }
  });
  test('serializes mutations across tool rooms', async () => {
    const f = fixture(),
      a = await f.attach('SaveDialog'),
      b = await f.attach('SaveDialog');
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    f.files.prepare = async () => {
      entered();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const first = a.call('save_file', { target_path: '/work/first.prproj' });
    await ready;
    expect(
      await b.call('save_file', { target_path: '/work/second.prproj' }),
    ).toEqual({ status: 'failed' });
    release();
    expect(await first).toEqual({ status: 'success' });
    expect(f.calls.filter((call) => call === 'saveAs')).toHaveLength(1);
  });
  test('opens existing projects and preserves nested New workfile arguments', async () => {
    const f = fixture(),
      s = await f.attach('OpenDialog');
    expect(
      await s.call('open_file', { filepath: '/work/next.prproj', options: {} }),
    ).toEqual({ value: true });
    expect(f.calls).toEqual(['readable', 'open']);
    await s.call('launch_app', {
      appName: 'SaveDialog',
      options: {
        newFile: true,
        taskId: 'task-key',
        disableContextSwitch: true,
      },
    });
    expect(f.launch).toEqual([
      { newFile: true, taskId: 'task-key', disableContextSwitch: true },
    ]);
    await expect(
      s.call('launch_app', { appName: 'Publisher', options: {} }),
    ).rejects.toThrow('Unsupported');
  });
  test('creates blank and template projects; never accepts AE presets', async () => {
    const f = fixture(),
      s = await f.attach('SaveDialog');
    expect(
      await s.call('create_file', { target_path: '/work/new.prproj' }),
    ).toEqual({ status: 'success' });
    expect(
      await s.call('create_file', {
        target_path: '/work/from.prproj',
        template_path: '/work/preset.prproj',
      }),
    ).toEqual({ status: 'success' });
    expect(
      await s.call('create_file', {
        target_path: '/work/bad.prproj',
        template_path: '/work/preset.aep',
      }),
    ).toEqual({ status: 'failed' });
    expect(f.calls).toEqual([
      'prepare',
      'create',
      'verify',
      'prepare',
      'readable',
      'from-template',
      'verify',
    ]);
  });
  test('rejects malformed paths and normalizes native macOS mount prefixes', () => {
    for (const path of [
      null,
      'relative.prproj',
      '/work/../x.prproj',
      '/work/x.aep',
      '/work/a\u0000.prproj',
    ])
      expect(() => projectPath(path)).toThrow();
    expect(projectPath('/System/Volumes/Data/buck/work/x.prproj')).toBe(
      '/buck/work/x.prproj',
    );
    expect(projectPath('C:\\work\\x.prproj')).toBe('C:/work/x.prproj');
  });
});
