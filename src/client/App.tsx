import { host } from '@host';
import { onCleanup, onMount, Show } from 'solid-js';
import config from '../../uxp.config';
import './theme.generated.css';
import './App.css';
import ConnectionCard from './ConnectionCard';
import { watchTheme } from './theme';

export default function App() {
  onMount(() => onCleanup(watchTheme(document.documentElement)));
  return (
    <div class="panel">
      <div class="panel-header">
        <h1>{config.name.toUpperCase()}</h1>
        <span class="host-label">Premiere Pro</span>
      </div>
      <Show when={host.preview}>
        <p class="preview">Browser preview · sample data</p>
      </Show>
      <ConnectionCard />
    </div>
  );
}
