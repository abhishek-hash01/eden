import { render } from 'preact';
import { Game } from './game';
import { App } from './ui/App';
import './ui/style.css';

const canvas = document.getElementById('world') as HTMLCanvasElement;
const game = new Game(canvas);
render(<App game={game} />, document.getElementById('ui')!);
// Handy for poking at the game from the console.
(window as unknown as { eden: Game }).eden = game;
