/** Keep UI gating and launch validation on the same set of prerequisites. */
export function rehearsalBlockers(state: {
  busy: boolean;
  selection: boolean;
  preset: boolean;
  multiple: boolean;
  destination: boolean;
  mediaRoot: boolean;
  fullRange: boolean;
}): string[] {
  const reasons: string[] = [];
  if (state.busy) reasons.push('Wait for the current operation to finish.');
  if (!state.selection) reasons.push('Select at least one available sequence.');
  if (!state.preset) reasons.push('Choose a MOV export preset.');
  if (!state.multiple && !state.destination)
    reasons.push('Resolve an output path or choose a test folder.');
  if (!state.mediaRoot) reasons.push('Choose the project media root.');
  if (!state.fullRange) reasons.push('Set Range to Full sequence.');
  return reasons;
}
