import { expect, test } from 'bun:test';
import {
  createSequenceMetadata,
  type MetadataAPI,
  type MetadataProject,
  PROJECT_METADATA_NS,
} from '../src/publisher/metadata';

class Packet {
  values: Record<string, string>;
  constructor(value = '{}') {
    this.values = JSON.parse(value);
  }
  getProperty(namespace: string, field: string) {
    expect(namespace).toBe(PROJECT_METADATA_NS);
    return field in this.values ? { value: this.values[field] } : undefined;
  }
  doesPropertyExist(_namespace: string, field: string) {
    return field in this.values;
  }
  setProperty(_namespace: string, field: string, value: string) {
    this.values[field] = value;
  }
  serialize() {
    return JSON.stringify(this.values);
  }
}
function fixture() {
  const packets = new Map<string, string>([['a', '{"unrelated":"keep"}']]);
  const registrations: string[] = [];
  let locked = false,
    transacting = false,
    transactions = 0;
  let commit = true,
    write = true,
    register = true;
  let readFailure = '',
    registrationFailure = false;
  const project: MetadataProject = {
    guid: { toString: () => 'project' },
    path: '/work/project.prproj',
    getSequences: async () =>
      ['a', 'b'].map((id) => ({
        guid: { toString: () => id },
        getProjectItem: async () => id,
      })),
    lockedAccess(callback) {
      locked = true;
      try {
        callback();
      } finally {
        locked = false;
      }
    },
    executeTransaction(callback) {
      expect(locked).toBe(true);
      const actions: (() => void)[] = [];
      transacting = true;
      try {
        callback({
          addAction: (action) => {
            actions.push(action as () => void);
          },
        });
      } finally {
        transacting = false;
      }
      transactions++;
      if (commit && write) for (const action of actions) action();
      return commit;
    },
  };
  let active: MetadataProject | null = project;
  const api: MetadataAPI = {
    Project: { getActiveProject: async () => active },
    Constants: { MetadataType: { TEXT: 2 } },
    Metadata: {
      async addPropertyToProjectMetadataSchema(field, _label, type) {
        expect(locked).toBe(false);
        expect(type).toBe(2);
        registrations.push(field);
        if (registrationFailure) throw new Error('Schema unavailable');
        return register;
      },
      async getProjectMetadata(item) {
        expect(locked).toBe(false);
        if (item === readFailure) throw new Error('Unreadable packet');
        return packets.get(String(item)) ?? '{}';
      },
      createSetProjectMetadataAction(item, packet, fields) {
        expect(locked && transacting).toBe(true);
        expect(fields).toEqual([
          'Buck5CreativeKey',
          'Buck5EditKey',
          'Buck5TaskKey',
        ]);
        return () => {
          packets.set(String(item), packet);
        };
      },
    },
  };
  let runtimeCalls = 0;
  const host = createSequenceMetadata(() => {
    runtimeCalls++;
    return { api, XMPMeta: Packet };
  });
  return {
    host,
    api,
    packets,
    registrations,
    project,
    get transactions() {
      return transactions;
    },
    get runtimeCalls() {
      return runtimeCalls;
    },
    failRead: (id: string) => {
      readFailure = id;
    },
    switchProject: () => {
      active = { ...project, guid: { toString: () => 'other' } };
    },
    setCommit: (value: boolean) => {
      commit = value;
    },
    setWrite: (value: boolean) => {
      write = value;
    },
    setRegister: (value: boolean) => {
      register = value;
    },
    failRegistration: (value: boolean) => {
      registrationFailure = value;
    },
  };
}
const assignment = (
  sequenceId: string,
  editId: string | null = 'edit',
  taskId: string | null = 'task',
  creativeId: string | null = editId ? 'creative' : null,
) => ({ sequenceId, assignment: { creativeId, editId, taskId } });

test('native runtime is lazy; missing fields read as unmapped without schema writes', async () => {
  const f = fixture();
  expect(f.runtimeCalls).toBe(0);
  expect(await f.host.readAssignment('project', 'a')).toEqual({
    creativeId: null,
    editId: null,
    taskId: null,
  });
  expect(f.registrations).toEqual([]);
});
test('bulk metadata commits once, preserves unrelated fields, supports partial and cleared mappings', async () => {
  const f = fixture();
  await f.host.saveAssignments('project', [
    assignment('a'),
    assignment('b', 'other', null),
  ]);
  expect(f.transactions).toBe(1);
  expect(JSON.parse(f.packets.get('a') ?? '{}')).toEqual({
    unrelated: 'keep',
    Buck5CreativeKey: 'creative',
    Buck5EditKey: 'edit',
    Buck5TaskKey: 'task',
  });
  expect(await f.host.readAssignment('project', 'b')).toEqual({
    creativeId: 'creative',
    editId: 'other',
    taskId: null,
  });
  await f.host.saveAssignments('project', [assignment('a', null, null)]);
  expect(await f.host.readAssignment('project', 'a')).toEqual({
    creativeId: null,
    editId: null,
    taskId: null,
  });
  expect(f.registrations).toHaveLength(3);
});
test('false schema registration is accepted only after actual field round-trip; failed writes remain failures', async () => {
  const f = fixture();
  f.setRegister(false);
  await f.host.saveAssignments('project', [assignment('a')]);
  expect(await f.host.readAssignment('project', 'a')).toEqual(
    assignment('a').assignment,
  );
  const broken = fixture();
  broken.setRegister(false);
  broken.setWrite(false);
  await expect(
    broken.host.saveAssignments('project', [assignment('a', null, null)]),
  ).rejects.toThrow('verify metadata');
  broken.setWrite(true);
  await broken.host.saveAssignments('project', [assignment('a')]);
  expect(broken.registrations).toHaveLength(6);
});
test('unknown registration failures retry and transaction false never reports persistence', async () => {
  const f = fixture();
  f.failRegistration(true);
  await expect(
    f.host.saveAssignments('project', [assignment('a')]),
  ).rejects.toThrow('Schema unavailable');
  f.failRegistration(false);
  f.setCommit(false);
  await expect(
    f.host.saveAssignments('project', [assignment('a')]),
  ).rejects.toThrow('did not commit');
  expect(f.packets.get('a')).toBe('{"unrelated":"keep"}');
  f.setCommit(true);
  await f.host.saveAssignments('project', [assignment('a')]);
});
test('one corrupt sequence does not prevent another read; batch preparation fails before any writes', async () => {
  const f = fixture();
  f.failRead('b');
  expect(await f.host.readAssignment('project', 'a')).toEqual({
    creativeId: null,
    editId: null,
    taskId: null,
  });
  await expect(f.host.readAssignment('project', 'b')).rejects.toThrow(
    'Unreadable',
  );
  await expect(
    f.host.saveAssignments('project', [assignment('a'), assignment('b')]),
  ).rejects.toThrow('Unreadable');
  expect(f.transactions).toBe(0);
  expect(f.packets.get('a')).toBe('{"unrelated":"keep"}');
});
test('project switches and disposed Publisher contexts prevent a prepared transaction', async () => {
  const f = fixture();
  const read = f.api.Metadata.getProjectMetadata;
  f.api.Metadata.getProjectMetadata = async (item) => {
    const packet = await read(item);
    f.switchProject();
    return packet;
  };
  await expect(
    f.host.saveAssignments('project', [assignment('a')]),
  ).rejects.toThrow('project changed');
  expect(f.transactions).toBe(0);
  const g = fixture();
  await expect(
    g.host.saveAssignments('project', [assignment('a')], () => false),
  ).rejects.toThrow('context changed');
  expect(g.transactions).toBe(0);
});
test('concurrent requests serialize and capture their keys before the caller changes them', async () => {
  const f = fixture();
  const first = assignment('a', 'first', null);
  const one = f.host.saveAssignments('project', [first]);
  first.assignment.editId = 'mutated';
  const two = f.host.saveAssignments('project', [
    assignment('a', 'second', null),
  ]);
  await Promise.all([one, two]);
  expect(await f.host.readAssignment('project', 'a')).toEqual({
    creativeId: 'creative',
    editId: 'second',
    taskId: null,
  });
  expect(f.registrations).toHaveLength(3);
  expect(f.transactions).toBe(2);
});
test('Creative is stored with the Edit; legacy packets without it read as no Creative', async () => {
  const f = fixture();
  f.packets.set(
    'a',
    JSON.stringify({ Buck5EditKey: 'edit', Buck5TaskKey: 'task' }),
  );
  expect(await f.host.readAssignment('project', 'a')).toEqual({
    creativeId: null,
    editId: 'edit',
    taskId: 'task',
  });
  await expect(
    f.host.saveAssignments('project', [assignment('a', 'edit', 'task', null)]),
  ).rejects.toThrow('requires a Creative');
  expect(f.transactions).toBe(0);
  // A Creative alone (no Edit yet) is a valid partial mapping.
  await f.host.saveAssignments('project', [
    assignment('a', null, null, 'creative'),
  ]);
  expect(await f.host.readAssignment('project', 'a')).toEqual({
    creativeId: 'creative',
    editId: null,
    taskId: null,
  });
});
