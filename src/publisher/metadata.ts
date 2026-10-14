import type { SequenceEditMapping } from './assignments';

export const BUCK5_EDIT_KEY_METADATA = 'Buck5EditKey';
export const BUCK5_TASK_KEY_METADATA = 'Buck5TaskKey';
export const PROJECT_METADATA_NS =
  'http://ns.adobe.com/premierePrivateProjectMetaData/1.0/';
const fields = [BUCK5_EDIT_KEY_METADATA, BUCK5_TASK_KEY_METADATA];

export interface MetadataSequence {
  guid: { toString(): string };
  getProjectItem(): Promise<unknown>;
}
export interface MetadataProject {
  guid: { toString(): string };
  path: string;
  getSequences(): Promise<MetadataSequence[]>;
  lockedAccess(callback: () => void): void;
  executeTransaction(
    callback: (compound: { addAction(action: unknown): void }) => void,
    label: string,
  ): boolean;
}
export interface MetadataAPI {
  Project: { getActiveProject(): Promise<MetadataProject | null> };
  Constants: { MetadataType: { TEXT: number } };
  Metadata: {
    addPropertyToProjectMetadataSchema(
      name: string,
      label: string,
      type: number,
    ): Promise<boolean>;
    getProjectMetadata(item: unknown): Promise<string>;
    createSetProjectMetadataAction(
      item: unknown,
      packet: string,
      fields: string[],
    ): unknown;
  };
}
export interface XMPPacket {
  getProperty(namespace: string, name: string): { value: unknown } | undefined;
  doesPropertyExist(namespace: string, name: string): boolean;
  setProperty(namespace: string, name: string, value: string): void;
  serialize(): string;
}
export type XMPConstructor = new (packet?: string) => XMPPacket;

function mapping(packet: XMPPacket): SequenceEditMapping {
  const read = (field: string) => {
    const value = packet.getProperty(PROJECT_METADATA_NS, field)?.value;
    return value == null || String(value).trim() === '' ? null : String(value);
  };
  return { editId: read(fields[0]), taskId: read(fields[1]) };
}

/** Lazy injected runtime keeps native modules out of the browser and unit tests. */
export function createSequenceMetadata(
  runtime: () => { api: MetadataAPI; XMPMeta: XMPConstructor },
) {
  let schema: Promise<string[]> | undefined;
  let writes: Promise<void> = Promise.resolve();
  function ensureSchema(api: MetadataAPI) {
    if (!schema) {
      schema = (async () => {
        if (typeof api.Constants?.MetadataType?.TEXT !== 'number')
          throw new Error('Premiere text metadata is unavailable.');
        const unconfirmed: string[] = [];
        for (const [index, field] of fields.entries()) {
          const created = await api.Metadata.addPropertyToProjectMetadataSchema(
            field,
            index === 0 ? 'Buck5 Edit Key' : 'Buck5 Task Key',
            api.Constants.MetadataType.TEXT,
          );
          // Adobe does not document false as a duplicate-field result. Permit
          // a write attempt, but require field existence AND exact read-back.
          if (!created) unconfirmed.push(field);
        }
        return unconfirmed;
      })().catch((error) => {
        schema = undefined;
        throw error;
      });
    }
    return schema;
  }
  async function bound(api: MetadataAPI, projectId: string, path?: string) {
    const project = await api.Project.getActiveProject();
    if (
      !project ||
      project.guid.toString() !== projectId ||
      (path !== undefined && project.path !== path)
    )
      throw new Error('Premiere project changed. Refresh Publisher.');
    return project;
  }
  return {
    async readAssignment(
      premiereProjectId: string,
      sequenceId: string,
    ): Promise<SequenceEditMapping> {
      const { api, XMPMeta } = runtime();
      const project = await bound(api, premiereProjectId);
      const expectedPath = project.path;
      const sequence = (await project.getSequences()).find(
        (s) => s.guid.toString() === sequenceId,
      );
      if (!sequence) throw new Error('Sequence is missing. Refresh Publisher.');
      const packet = await api.Metadata.getProjectMetadata(
        await sequence.getProjectItem(),
      );
      await bound(api, premiereProjectId, expectedPath);
      return mapping(new XMPMeta(packet || undefined));
    },
    saveAssignments(
      premiereProjectId: string,
      values: { sequenceId: string; assignment: SequenceEditMapping }[],
      isCurrent: () => boolean = () => true,
    ): Promise<void> {
      // Capture requested keys before awaiting anything or joining the queue.
      const requested = values.map((value) => ({
        ...value,
        assignment: { ...value.assignment },
      }));
      const result = writes
        .then(async () => {
          if (!requested.length) return;
          const { api, XMPMeta } = runtime();
          const project = await bound(api, premiereProjectId);
          const expectedPath = project.path;
          const unconfirmed = await ensureSchema(api);
          const sequences = await project.getSequences();
          const prepared: {
            sequenceId: string;
            assignment: SequenceEditMapping;
            item: unknown;
            packet: string;
          }[] = [];
          const seen = new Set<string>();
          for (const value of requested) {
            if (seen.has(value.sequenceId))
              throw new Error('Duplicate sequence in mapping transaction.');
            seen.add(value.sequenceId);
            const sequence = sequences.find(
              (s) => s.guid.toString() === value.sequenceId,
            );
            if (!sequence)
              throw new Error(`Sequence ${value.sequenceId} is missing.`);
            const item = await sequence.getProjectItem();
            const packet = new XMPMeta(
              (await api.Metadata.getProjectMetadata(item)) || undefined,
            );
            if (!value.assignment.editId && value.assignment.taskId)
              throw new Error('A Task mapping requires an Edit.');
            packet.setProperty(
              PROJECT_METADATA_NS,
              fields[0],
              value.assignment.editId ?? '',
            );
            packet.setProperty(
              PROJECT_METADATA_NS,
              fields[1],
              value.assignment.taskId ?? '',
            );
            prepared.push({ ...value, item, packet: packet.serialize() });
          }
          await bound(api, premiereProjectId, expectedPath);
          // Check that targets still exist after asynchronous XMP preparation.
          const currentIds = new Set(
            (await project.getSequences()).map((s) => s.guid.toString()),
          );
          if (requested.some((value) => !currentIds.has(value.sequenceId)))
            throw new Error('Sequence changed during mapping preparation.');
          await bound(api, premiereProjectId, expectedPath);
          if (!isCurrent())
            throw new Error(
              'Publisher context changed before mapping could be saved.',
            );
          let committed = false;
          project.lockedAccess(() => {
            committed = project.executeTransaction((compound) => {
              for (const entry of prepared)
                compound.addAction(
                  api.Metadata.createSetProjectMetadataAction(
                    entry.item,
                    entry.packet,
                    fields,
                  ),
                );
            }, 'Set Publisher Edit Mapping');
          });
          if (!committed)
            throw new Error('Premiere did not commit the sequence mapping.');
          for (const entry of prepared) {
            const packet = new XMPMeta(
              await api.Metadata.getProjectMetadata(entry.item),
            );
            const stored = mapping(packet);
            if (
              stored.editId !== (entry.assignment.editId || null) ||
              stored.taskId !== (entry.assignment.taskId || null) ||
              unconfirmed.some(
                (field) =>
                  !packet.doesPropertyExist(PROJECT_METADATA_NS, field),
              )
            )
              throw new Error(
                `Could not verify metadata fields for sequence ${entry.sequenceId}.`,
              );
          }
          await bound(api, premiereProjectId, expectedPath);
          schema = Promise.resolve([]);
        })
        .catch((error) => {
          schema = undefined;
          console.error('[BUCK5 Publisher] Mapping write failed', {
            premiereProjectId,
            requested,
            error,
          });
          throw error;
        });
      writes = result.catch(() => {});
      return result;
    },
  };
}
