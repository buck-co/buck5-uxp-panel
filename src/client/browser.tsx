import { render } from '@uxp-renderer';
import App from './App';

const root = document.getElementById('root');
if (!root) throw new Error('Missing preview root.');
const dispose = render(() => <App />, root);
if (import.meta.hot) import.meta.hot.dispose(dispose);
