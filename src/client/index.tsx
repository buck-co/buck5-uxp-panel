import { render } from '@uxp-renderer';
import config from '../../uxp.config';
import App from './App';

declare const require: (id: 'uxp') => {
  entrypoints: {
    setup(config: {
      panels: Record<
        string,
        { create(root: HTMLElement): void; destroy(): void }
      >;
    }): void;
  };
};
let dispose: (() => void) | undefined;
let mount: HTMLElement | undefined;
require('uxp').entrypoints.setup({
  panels: {
    [config.panel.id]: {
      create(root) {
        if (dispose) return;
        root.classList.add('uxp-panel-root');
        mount = document.createElement('div');
        mount.className = 'uxp-panel-scroll';
        root.appendChild(mount);
        dispose = render(() => <App />, mount);
      },
      destroy() {
        dispose?.();
        dispose = undefined;
        if (mount?.parentNode) mount.parentNode.removeChild(mount);
        mount = undefined;
      },
    },
  },
});
