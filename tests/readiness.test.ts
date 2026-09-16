import { expect, test } from 'bun:test';
import { rehearsalBlockers } from '../src/publisher/readiness';

const ready = {
  busy: false,
  selection: true,
  preset: true,
  multiple: false,
  destination: true,
  mediaRoot: true,
  fullRange: true,
};
test('resolved destination enables single-sequence rehearsal without a manual folder', () => {
  expect(rehearsalBlockers(ready)).toEqual([]);
  expect(rehearsalBlockers({ ...ready, destination: false })).toEqual([
    'Resolve an output path or choose a test folder.',
  ]);
});
test('assignment batches do not require a shared test folder', () => {
  expect(
    rehearsalBlockers({ ...ready, multiple: true, destination: false }),
  ).toEqual([]);
});
test('all remaining blockers have visible actionable explanations', () => {
  expect(
    rehearsalBlockers({
      busy: true,
      selection: false,
      preset: false,
      multiple: true,
      destination: false,
      mediaRoot: false,
      fullRange: false,
    }),
  ).toEqual([
    'Wait for the current operation to finish.',
    'Select at least one available sequence.',
    'Choose a MOV export preset.',
    'Choose the project media root.',
    'Set Range to Full sequence.',
  ]);
});
