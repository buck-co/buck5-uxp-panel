import {
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  type ParentProps,
} from 'solid-js';

export default function SetupWindow(
  props: ParentProps<{
    cancel: () => void;
    busy: boolean;
    failed: (cause: unknown) => void;
  }>,
) {
  let dialog!: HTMLDialogElement & {
    uxpShowModal?: (options: {
      title: string;
      size: { width: number; height: number };
    }) => Promise<unknown>;
  };
  // A host close can arrive while a save is settling. Never cancel that transaction.
  const [dismissed, setDismissed] = createSignal(false);
  let disposed = false;
  const dismiss = () => {
    if (!disposed) setDismissed(true);
  };
  createEffect(() => {
    if (dismissed() && !props.busy) props.cancel();
  });
  onMount(() => {
    dialog.addEventListener('close', dismiss);
    onCleanup(() => {
      disposed = true;
      dialog.removeEventListener('close', dismiss);
      // UXP does not consistently expose dialog.open. Close before detaching the node.
      if (!dismissed()) {
        try {
          dialog.close?.();
        } catch {
          /* Already closed by the host. */
        }
      }
    });
    try {
      const result = dialog.uxpShowModal
        ? dialog.uxpShowModal({
            title: 'Set up sequences',
            size: { width: 820, height: 560 },
          })
        : dialog.showModal();
      // Native title-bar close may resolve or reject. DOM showModal returns void.
      if (result && typeof result.then === 'function')
        void result.then(dismiss, dismiss);
    } catch (cause) {
      props.cancel();
      props.failed(cause);
    }
  });
  return (
    <dialog
      ref={dialog}
      class="setup-window"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) props.cancel();
      }}
    >
      <div class="setup-shell">{props.children}</div>
    </dialog>
  );
}
