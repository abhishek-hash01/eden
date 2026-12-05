import { useEffect, useReducer, useState } from 'preact/hooks';
import { Game, SPEED_LABELS, TOOLS } from '../game';
import { SEASON_NAMES } from '../sim/core/config';
import { ACT_NAMES } from '../sim/core/state';
import { GENE_NAMES } from '../sim/agents/genome';
import type { InspectData, PersonRef } from '../sim/sim';

function useGame(game: Game) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => game.subscribe(() => bump(0)), [game]);
}

function Bar({ label, v, color }: { label: string; v: number; color: string }) {
  return (
    <div class="bar">
      <span class="bar-label">{label}</span>
      <span class="bar-track"><span class="bar-fill" style={{ width: `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`, background: color }} /></span>
    </div>
  );
}

function Person({ game, p }: { game: Game; p: PersonRef | null }) {
  if (!p) return <span class="muted">unknown</span>;
  if (!p.alive) return <span class="dead">{p.name} †</span>;
  return <a class="person" onClick={() => game.select(p.id, game.following)}>{p.name}</a>;
}

function Inspector({ game, d }: { game: Game; d: InspectData }) {
  const [tab, setTab] = useState<'life' | 'mind' | 'genes'>('life');
  const stage = d.age < 2 ? 'Infant' : d.age < 9 ? 'Child' : d.age < d.maturity ? 'Youth' : d.age < 50 ? 'Adult' : 'Elder';
  const scores = d.scores.map((v, i) => ({ v, i })).filter((s) => s.v > 0.01).sort((a, b) => b.v - a.v).slice(0, 7);
  const top = scores.length ? scores[0].v : 1;
  return (
    <div class="panel inspector">
      <div class="insp-head">
        <div>
          <div class="insp-name">{d.name}</div>
          <div class="muted">{stage} · {d.sex === 0 ? 'female' : 'male'} · {Math.floor(d.age)} years · generation {d.gen}</div>
        </div>
        <button class="x" onClick={() => game.select(-1)}>×</button>
      </div>
      <div class="intent">{d.actName}{d.pregnantDays >= 0 ? ` · with child (${d.pregnantDays} days)` : ''}</div>
      <div class="row-buttons">
        <button class={game.following ? 'on' : ''} onClick={() => game.toggleFollow()}>{game.following ? 'Following' : 'Follow'} (F)</button>
      </div>
      <Bar label="Health" v={d.health} color="#e06c6c" />
      <Bar label="Food" v={d.full} color="#e0a84f" />
      <Bar label="Water" v={d.water} color="#5aa9e6" />
      <Bar label="Energy" v={d.energy} color="#b9d65b" />
      <Bar label="Company" v={d.social} color="#d58be0" />
      <div class="tabs">
        {(['life', 'mind', 'genes'] as const).map((t) => <button class={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'life' ? 'Life' : t === 'mind' ? 'Mind' : 'Genes'}</button>)}
      </div>
      {tab === 'life' && (
        <div class="tab-body">
          <div class="kv"><span>Carrying</span><span>{d.invFood.toFixed(1)} food · {d.invWood.toFixed(1)} wood</span></div>
          <div class="kv"><span>Home</span><span>{d.home ? `${d.home.settlement || 'a lone hut'} · ${d.home.food.toFixed(0)} food stored` : 'none'}</span></div>
          <div class="kv"><span>Standing on</span><span>{d.biome}</span></div>
          <div class="kv"><span>Partner</span><span>{d.partner ? <Person game={game} p={d.partner} /> : <span class="muted">none</span>}</span></div>
          <div class="kv"><span>Mother</span><span>{d.mother ? <Person game={game} p={d.mother} /> : <span class="muted">made by a god</span>}</span></div>
          <div class="kv"><span>Father</span><span>{d.father ? <Person game={game} p={d.father} /> : <span class="muted">made by a god</span>}</span></div>
          <div class="kv top"><span>Children</span><span class="wrap">{d.children.length ? d.children.map((c) => <Person game={game} p={c} />) : <span class="muted">none</span>}</span></div>
          <div class="kv top"><span>Closest to</span><span class="wrap">{d.friends.length ? d.friends.map((f) => <Person game={game} p={f.ref} />) : <span class="muted">no one</span>}</span></div>
        </div>
      )}
      {tab === 'mind' && (
        <div class="tab-body">
          <div class="muted small">What this person is weighing right now. The highest score wins.</div>
          {scores.map((s) => (
            <div class="bar">
              <span class="bar-label wide">{ACT_NAMES[s.i]}</span>
              <span class="bar-track"><span class="bar-fill" style={{ width: `${Math.round((s.v / top) * 100)}%`, background: s.i === d.act ? '#f0d48a' : '#7d86a8' }} /></span>
              <span class="num">{s.v.toFixed(2)}</span>
            </div>
          ))}
          <div class="kv"><span>Foraging skill</span><span>{Math.round(d.skillForage * 100)}%</span></div>
          <div class="kv"><span>Building skill</span><span>{Math.round(d.skillBuild * 100)}%</span></div>
        </div>
      )}
      {tab === 'genes' && (
        <div class="tab-body">
          <div class="muted small">Inherited from both parents with small mutations. Expected lifespan {Math.round(d.lifespan)} years.</div>
          {d.genes.map((v, i) => <Bar label={GENE_NAMES[i]} v={v} color={i >= 10 ? '#8d93a8' : '#8fb7d9'} />)}
        </div>
      )}
    </div>
  );
}

export function App({ game }: { game: Game }) {
  useGame(game);
  const [seedText, setSeedText] = useState('');
  const s = game.stats;
  const tool = TOOLS.find((t) => t.id === game.tool)!;
  const log = game.log.slice(-7);
  return (
    <div class="hud">
      <div class="panel topbar">
        <div class="title">EDEN</div>
        {s && (
          <>
            <div class="stat"><b>Year {s.year + 1}</b><span>{SEASON_NAMES[s.season]}, day {s.day + 1}</span></div>
            <div class="stat"><b>{s.pop}</b><span>people</span></div>
            <div class="stat"><b>{game.settlements.length}</b><span>settlements</span></div>
            <div class="stat"><b>{s.huts}</b><span>huts</span></div>
          </>
        )}
        <div class="speeds">
          {SPEED_LABELS.map((l, i) => <button class={game.speed === i ? 'on' : ''} onClick={() => game.setSpeed(i)}>{l}</button>)}
        </div>
        {s && <div class="tps">{Math.round(s.tps)} ticks/s</div>}
        <div class="seed">
          <span class="muted">seed {game.seed}</span>
          <input placeholder="new seed" value={seedText} onInput={(e) => setSeedText((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 7))} />
          <button onClick={() => { game.newWorld(Number(seedText) || Math.floor(Math.random() * 99999) + 1); setSeedText(''); }}>New world</button>
        </div>
      </div>

      <div class="panel tools">
        {TOOLS.map((t, i) => (
          <button class={game.tool === t.id ? 'tool on' : 'tool'} title={`${t.name} (${i + 1})`} onClick={() => game.setTool(t.id)}>
            <span class="glyph">{t.glyph}</span><span class="tool-name">{t.name}</span><span class="key">{i + 1}</span>
          </button>
        ))}
      </div>
      <div class="panel hint">{tool.hint}</div>

      {game.inspect && <Inspector game={game} d={game.inspect} />}

      <div class="ticker">
        {log.map((l, i) => (
          <div class={`line ${l.kind}`} style={{ opacity: 0.45 + (0.55 * (i + 1)) / log.length }}
            onClick={() => { if (l.x !== undefined && l.y !== undefined) game.renderer.focusTile(l.x, l.y); }}>{l.text}</div>
        ))}
      </div>
      <div class="keys muted">Wheel zoom · drag or WASD move · Space pause · − / = speed · 1–8 powers · Esc cancel</div>
    </div>
  );
}
