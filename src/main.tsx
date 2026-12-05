import { render } from 'preact';
import { Game } from './game';
import { App } from './ui/App';
import './ui/style.css';

const canvas = document.getElementById('world') as HTMLCanvasElement;
const game = new Game(canvas);
render(<App game={game} />, document.getElementById('ui')!);
// Handy for poking at the game from the console.
(window as unknown as { eden: Game }).eden = game;

// In the built game, keep its files so it opens without a connection. Not while developing, where stale files would mislead.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register('./sw.js');
      const reg = await navigator.serviceWorker.ready;
      // On a first visit the page loaded before anything could keep its files. Name them now, so the very next visit works offline.
      const mine = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
      reg.active?.postMessage({ keep: [location.href.split('#')[0], ...mine] });
    } catch { /* no offline copy: the game still runs */ }
  });
}
