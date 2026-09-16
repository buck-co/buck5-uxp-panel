import { samePath } from '../paths';
import { exportFilename, validatePlan } from './model';
import { publisherOperation } from './operation';
import type {
  ExportFolder,
  ExportPlan,
  PickedFile,
  PublisherHost,
} from './types';

export async function testExport(
  host: PublisherHost,
  plan: ExportPlan,
  folder: ExportFolder,
  preset: PickedFile,
  isCurrent: () => boolean,
  report: (message: string) => void,
) {
  return publisherOperation(async () => {
    if (
      !samePath(folder.nativePath, plan.outputFolder) ||
      !samePath(preset.nativePath, plan.presetPath)
    )
      throw new Error('Export selections changed. Review the settings again.');
    if ((await preset.getMetadata()).size <= 0)
      throw new Error('The selected preset is empty or unavailable.');
    validatePlan(plan, await host.inspect());
    const extension = await host.extension(plan);
    const name = plan.outputPath
      ? (plan.outputPath.replace(/\\/g, '/').split('/').pop() ?? '')
      : exportFilename(
          plan,
          extension,
          `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        );
    if (
      !name ||
      !new RegExp(`\\.${extension.replace(/^\./, '')}$`, 'i').test(name)
    )
      throw new Error(
        'BUCK5 returned an output path with an unexpected extension.',
      );
    if ((await folder.getEntries()).some((file) => file.name === name))
      throw new Error(
        'Export destination already exists. Try again with a new filename.',
      );
    validatePlan(plan, await host.inspect());
    if (!isCurrent())
      throw new Error('Publisher was closed or its selections changed.');
    const path = `${folder.nativePath.replace(/[\\/]$/, '')}/${name}`;
    report(`Exporting to ${path}. Cancel in Premiere if needed.`);
    if (!(await host.export(plan, path)))
      throw new Error('Premiere cancelled or rejected the test export.');
    const file = (await folder.getEntries()).find((file) => file.name === name);
    if (!file || (await file.getMetadata()).size <= 0)
      throw new Error(
        `Premiere accepted the export, but a nonempty output is not yet available at ${path}. Check Premiere before retrying.`,
      );
    report(
      `Premiere returned success; output found: ${path}. Review the video before publishing.`,
    );
    return path;
  });
}
