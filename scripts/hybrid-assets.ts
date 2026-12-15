import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { addonName } from '../src/connection/native-addon.ts';

export { addonName };
export async function hybridAssets(root: string) {
  const assets: { fileName: string; source: Buffer }[] = [];
  for (const target of ['mac/arm64', 'mac/x64', 'win/x64']) {
    const fileName = `${target}/${addonName}`;
    const source = await readFile(join(root, fileName)).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!source) continue;
    if (source.length < 64)
      throw new Error(`Invalid native binary: ${fileName}`);
    if (target.startsWith('mac/')) {
      const cpu = target === 'mac/arm64' ? 0x0100000c : 0x01000007;
      if (
        source.readUInt32LE(0) !== 0xfeedfacf ||
        source.readUInt32LE(4) !== cpu
      )
        throw new Error(`Expected a matching thin Mach-O binary: ${fileName}`);
    } else if (source.toString('ascii', 0, 2) !== 'MZ') {
      throw new Error(`Expected a Windows DLL: ${fileName}`);
    }
    assets.push({ fileName, source });
  }
  if (!assets.length)
    throw new Error(
      'No BUCK5 native add-on binaries found. Run bun run build:native --sdk /path/to/sdk first.',
    );
  const target =
    process.platform === 'darwin'
      ? `mac/${process.arch}`
      : process.platform === 'win32'
        ? `win/${process.arch}`
        : null;
  if (
    target &&
    !assets.some((asset) => asset.fileName === `${target}/${addonName}`)
  )
    throw new Error(
      `Native add-on missing for this machine (${target}). Rebuild the matching architecture.`,
    );
  return assets;
}
