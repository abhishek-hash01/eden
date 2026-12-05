import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Game, SPEED_LABELS, TOOLS, aThing, nth } from '../game';
import { DEFAULT_CONFIG, SEASON_NAMES, SimConfig } from '../sim/core/config';
import { ACT_NAMES } from '../sim/core/state';
import { GENE_NAMES } from '../sim/agents/genome';
import type { InspectData, PersonRef } from '../sim/sim';
import { KNOBS, SCENARIOS } from '../scenarios';
import { Faith, Guide, History, LetTimePass, Panel, SkipProgress, SkipSummaryPanel, Start } from './Screens';

function useGame(game: Game) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => game.subscribe(() => bump(0)), [game]);
}

function Bar({ label, v, color, wide }: { label: string; v: number; color: string; wide?: boolean }) {
  return (
    <div class="bar">
      <span class={wide ? 'bar-label wide' : 'bar-label'}>{label}</span>
      <span class="bar-track"><span class="bar-fill" style={{ width: `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`, background: color }} /></span>
    </div>
  );
}

const yearText = (y: number) => (y < 1 ? 'before Year 1' : `Year ${y}`);

function Person({ game, p, years }: { game: Game; p: PersonRef | null; years?: boolean }) {
  if (!p) return <span class="muted">unknown</span>;
  return (
    <a class={p.alive ? 'person' : 'person dead'} onClick={() => game.select(p.id, game.following && p.alive)} title={p.alive ? 'alive' : `died of ${p.cause}, ${yearText(p.dy)}`}>
      {p.name}{p.alive ? '' : ' †'}{years ? <span class="yrs"> {p.by < 1 ? '·' : p.by}–{p.alive ? '' : p.dy}</span> : null}
    </a>
  );
}

function People({ game, list, years }: { game: Game; list: PersonRef[]; years?: boolean }) {
  if (!list.length) return <span class="muted">none</span>;
  return <span class="wrap">{list.map((p) => <Person game={game} p={p} years={years} />)}</span>;
}

const MIRACLE: Record<string, string> = {
  spawn: 'Saw people step out of nothing', herd: 'Saw animals appear from empty air', drought: 'Saw the rains fail for no reason', meteor: 'Saw a star fall and the earth burn', smite: 'Saw lightning fall from a clear sky', bless: 'Saw barren land turn green', rain: 'Saw rain come from nowhere',
  heal: 'Saw the sick made whole by no hand', raise: 'Saw the earth rise', lower: 'Saw the land sink into the sea',
};
const KNOW: Record<string, string> = { farming: 'farming' };
function memoryText(m: InspectData['memories'][number]): string {
  switch (m.k) {
    case 'bond': return `Became partners with ${m.who}`;
    case 'child': return `${m.who} was born`;
    case 'lost': return `Their ${m.s}, ${m.who}, died`;
    case 'hut': return 'Built a home';
    case 'hunger': return 'Went hungry';
    case 'moved': return 'Left for new land';
    case 'miracle': return MIRACLE[m.s] ?? 'Saw something that cannot be explained';
    case 'sick': return 'Fell sick';
    case 'prayed': return 'Prayed for help';
    case 'answered': return 'Their prayer was answered';
    case 'unanswered': return 'Prayed, and nothing came';
    case 'discovered': return `Discovered ${KNOW[m.s] ?? m.s}, unaided`;
    case 'learned': return `Learned ${KNOW[m.s] ?? m.s} from ${m.who}`;
    case 'invented': return `Worked out how to make ${aThing(m.s)}`;
    case 'shown': return `${m.who || 'Someone'} showed them how to make ${aThing(m.s)}`;
    case 'broke': return m.s ? `Their ${m.s} wore out` : 'Something they had made wore out';
    case 'stole': return 'Stole food from a hut';
    case 'robbed': return m.who ? `Saw ${m.who} steal from their home` : 'Found their store robbed';
    case 'killed': return `Killed ${m.who || 'someone'}`;
    case 'wronged': return `${m.who || 'Someone'} killed one of their family`;
    case 'called': return 'Heard a voice that belonged to no one, and believed';
    case 'decree': return m.s ? `Was given a commandment: ${m.s}` : 'Was told the commandment is withdrawn';
    case 'converted': return `Came to believe, hearing ${m.who || 'someone'} preach`;
    case 'fed': return `Was given food by ${m.who || 'a stranger'} when hungry`;
  }
  return m.k;
}

const KNOW_SHORT = ['Farming'];

type Tab = 'life' | 'mind' | 'craft' | 'memory' | 'family' | 'genes';

function Inspector({ game, d }: { game: Game; d: InspectData }) {
  const [tabRaw, setTab] = useState<Tab>('life');
  const [editGenes, setEditGenes] = useState(false);
  const tab: Tab = !d.alive && (tabRaw === 'life' || tabRaw === 'mind' || tabRaw === 'memory' || tabRaw === 'craft') ? 'family' : tabRaw;
  const tabs: Tab[] = d.alive ? ['life', 'mind', 'craft', 'memory', 'family', 'genes'] : ['family', 'genes'];
  const stage = d.age < 2 ? 'Infant' : d.age < 9 ? 'Child' : d.age < d.maturity ? 'Youth' : d.age < 50 ? 'Adult' : 'Elder';
  const scores = d.scores.map((v, i) => ({ v, i })).filter((s) => s.v > 0.01).sort((a, b) => b.v - a.v).slice(0, 7);
  const top = scores.length ? scores[0].v : 1;
  const f = d.family;
  return (
    <div class="panel inspector">
      <div class="insp-head">
        <div>
          <div class="insp-name">{d.name}{d.alive ? '' : ' †'}{d.prophet && <span class="badge" title="You have spoken to this person. They are sure of you for life and preach to others.">prophet</span>}{d.leads && <span class="badge pale" title="The people of their settlement think better of them than of anyone else, or they followed a parent who led it.">{d.leads.title}</span>}{d.captive && <span class="badge grey" title="Taken alive in a war and held in another household.">captive</span>}</div>
          {d.alive
            ? <div class="muted">{stage} · {d.sex === 0 ? 'female' : 'male'} · {Math.floor(d.age)} years · generation {d.gen}</div>
            : <div class="muted">{d.sex === 0 ? 'Woman' : 'Man'} of generation {d.gen} · born {yearText(d.bornYear)} · died of {d.cause}, aged {Math.floor(d.age)}</div>}
        </div>
        {game.mortalId < 0 && <button class="x" onClick={() => game.select(-1)}>×</button>}
      </div>
      {d.alive && <div class="intent">{d.actName}{d.pregnantDays >= 0 ? ` · with child (${d.pregnantDays} days)` : ''}</div>}
      {d.alive && game.mortalId < 0 && (
        <div class="row-buttons">
          <button class={game.following ? 'on' : ''} onClick={() => game.toggleFollow()}>{game.following ? 'Following' : 'Follow'} (F)</button>
          {d.age >= 2 && <button class="descend" onClick={() => game.possess()}>Descend into {d.name}</button>}
          {d.callable && !d.prophet && <button class="descend" title="They become your prophet: sure of you for life, and driven to tell others." onClick={() => game.speakTo(d.id)}>Speak to them</button>}
        </div>
      )}
      {d.alive && (
        <>
          <Bar label="Health" v={d.health} color="#e06c6c" />
          <Bar label="Food" v={d.full} color="#e0a84f" />
          <Bar label="Water" v={d.water} color="#5aa9e6" />
          <Bar label="Energy" v={d.energy} color="#b9d65b" />
          <Bar label="Company" v={d.social} color="#d58be0" />
        </>
      )}
      <div class="tabs">
        {tabs.map((t) => <button class={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>
      {tab === 'life' && (
        <div class="tab-body">
          <div class="kv"><span>Carrying</span><span>{d.invFood.toFixed(1)} food · {d.invWood.toFixed(1)} wood</span></div>
          <div class="kv"><span>Home</span><span>{d.home ? `${d.home.kind === 1 ? 'a house in ' : ''}${d.home.settlement || 'a lone hut'}${d.home.lord ? `, which answers to ${d.home.lord}` : ''} · ${d.home.food.toFixed(0)} food stored` : 'none'}</span></div>
          {d.leads && (
            <div class="kv top" title="A settlement's leader is the adult its own people think best of. When a leader dies, their eldest grown child living there follows them. A leader has a hall raised, and a palisade when the settlement has been robbed or fought.">
              <span>Leads</span><span>{d.leads.place}{d.leads.line > 1 ? `, the ${nth(d.leads.line)} of their family to lead it` : ''}{d.leads.subjects.length > 0 ? ` · ${d.leads.subjects.join(', ')} ${d.leads.subjects.length === 1 ? 'answers' : 'answer'} to them` : ''}</span>
            </div>
          )}
          {d.captive && (
            <div class="kv top" title="Taken alive in a war. A captive gathers for the household that holds them, eats from its store only when short, and runs when no one of that settlement is near enough to see. They are let go after some years.">
              <span class="rival">Held captive</span><span>by <Person game={game} p={d.captive.master} />{d.captive.from ? `, taken from ${d.captive.from}` : ''} · {d.captive.years < 1 ? 'less than a year' : `${Math.floor(d.captive.years)} ${Math.floor(d.captive.years) === 1 ? 'year' : 'years'}`}</span>
            </div>
          )}
          {d.captives.length > 0 && <div class="kv top"><span>Holds captive</span><span>{d.captives.map((p, i) => <>{i > 0 ? ', ' : ''}<Person game={game} p={p} /></>)}</span></div>}
          <div class="kv"><span>Standing on</span><span>{d.ctx.field ? 'A sown field' : d.biome}</span></div>
          {(d.sickDays > 0 || d.immune) && <div class="kv"><span>Sickness</span><span class={d.sickDays > 0 ? 'rival' : 'muted'}>{d.sickDays > 0 ? `sick, ${d.sickDays} more days if they live` : 'recovered, immune for now'}</span></div>}
          <div class="kv"><span>Knows</span><span>{d.knows.length ? d.knows.join(' · ') : <span class="muted">nothing beyond foraging</span>}</span></div>
          {d.grudges.length > 0 && (
            <div class="kv top" title="People who robbed or struck this person, or killed one of their family. They may attack them on sight.">
              <span>Grudges</span><span>{d.grudges.map((g) => <span class="rival"><Person game={game} p={g.ref} />{g.blood ? ' (blood) ' : ' '}</span>)}</span>
            </div>
          )}
          <div class="kv"><span>Partner</span><span>{d.partner ? <Person game={game} p={d.partner} /> : <span class="muted">none</span>}</span></div>
          <div class="kv top"><span>Children</span><People game={game} list={d.children} /></div>
          <div class="sub">People in their life</div>
          {d.relations.length === 0 && <div class="muted">No one yet.</div>}
          {d.relations.map((r) => (
            <div class="kv"><span><Person game={game} p={r.ref} /></span><span class={r.kind === 'rival' || r.kind === 'enemy' ? 'rival' : 'muted'}>{r.kind} · {r.a >= 0 ? '+' : ''}{r.a.toFixed(2)}</span></div>
          ))}
        </div>
      )}
      {tab === 'mind' && (
        <div class="tab-body">
          {d.controlled
            ? <div class="muted small">You are deciding for this person. Their own judgement returns when you leave.</div>
            : <div class="muted small">What this person is weighing right now. The highest score wins.</div>}
          {!d.controlled && scores.map((s) => (
            <div class="bar">
              <span class="bar-label wide">{ACT_NAMES[s.i]}</span>
              <span class="bar-track"><span class="bar-fill" style={{ width: `${Math.round((s.v / top) * 100)}%`, background: s.i === d.act ? '#f0d48a' : '#7d86a8' }} /></span>
              <span class="num">{s.v.toFixed(2)}</span>
            </div>
          ))}
          <Bar label="Belief" v={d.faith} color="#ffe08a" wide />
          {d.creed && <div class="kv" title="A commandment is held only by those someone passed it to, and followed only as far as they believe."><span>Lives by</span><span class="gold">{d.creed}</span></div>}
          {d.praying && <div class="muted small">Has prayed and is waiting for an answer.</div>}
          <div class="kv"><span>Foraging skill</span><span>{Math.round(d.skillForage * 100)}%</span></div>
          <div class="kv"><span>Building skill</span><span>{Math.round(d.skillBuild * 100)}%</span></div>
        </div>
      )}
      {tab === 'craft' && (
        <div class="tab-body">
          <div class="muted small">What this person has made and carries, and what they know how to make. The program holds no list of inventions: each of these was worked out by someone trying materials together, and passed on.</div>
          <div class="sub">Carries</div>
          {d.items.length === 0 && <div class="muted">Nothing they have made.</div>}
          {d.items.map((it) => (
            <div class="made">
              <div class="made-row"><span>{it.name}</span><span class="muted nowrap">{it.use} {it.v.toFixed(2)}</span></div>
              <div class="muted how">{it.how}</div>
            </div>
          ))}
          {d.stock && <div class="kv"><span>Kept from kills</span><span>{d.stock}</span></div>}
          <div class="sub">Knows how to make</div>
          {d.recipes.length === 0 && <div class="muted">Nothing yet.</div>}
          {d.recipes.map((r) => (
            <div class="made">
              <div class="made-row"><span>{r.name}</span><span class="muted nowrap">{r.knowers} know</span></div>
              <div class="muted how">{r.how} · first made by {r.by}, {yearText(r.year)}</div>
            </div>
          ))}
        </div>
      )}
      {tab === 'memory' && (
        <div class="tab-body">
          <div class="muted small">What this person has lived through, most recent first.</div>
          {d.memories.length === 0 && <div class="muted">Nothing worth remembering yet.</div>}
          {d.memories.map((m) => <div class="kv"><span>{yearText(m.year)}</span><span class={m.k === 'miracle' ? 'gold' : ''}>{memoryText(m)}</span></div>)}
        </div>
      )}
      {tab === 'family' && (
        <div class="tab-body">
          <div class="kv top"><span>Grandparents</span><People game={game} list={f.grandparents} years /></div>
          <div class="kv"><span>Mother</span><span>{d.mother ? <Person game={game} p={d.mother} years /> : <span class="muted">made by a god</span>}</span></div>
          <div class="kv"><span>Father</span><span>{d.father ? <Person game={game} p={d.father} years /> : <span class="muted">made by a god</span>}</span></div>
          <div class="kv top"><span>Siblings</span><People game={game} list={f.siblings} years /></div>
          <div class="kv top"><span>Children</span><People game={game} list={d.children} years /></div>
          <div class="kv top"><span>Grandchildren</span><People game={game} list={f.grandchildren} years /></div>
          <div class="kv"><span>Descendants</span><span>{f.descendants} born · {f.living} living</span></div>
          <div class="sub">Mother's line, back to the first</div>
          {f.lineage.length === 0 ? <div class="muted">This person is a founder.</div>
            : <div class="lineage">{f.lineage.map((p, i) => <span>{i > 0 && <span class="muted"> ← </span>}<Person game={game} p={p} /></span>)}<span class="muted"> (founder)</span></div>}
        </div>
      )}
      {tab === 'genes' && (
        <div class="tab-body">
          <div class="muted small">Inherited from both parents with small mutations. Expected lifespan {Math.round(d.lifespan)} years.</div>
          {!editGenes && d.genes.map((v, i) => <Bar label={GENE_NAMES[i]} v={v} color={i >= 10 ? '#8d93a8' : '#8fb7d9'} />)}
          {editGenes && d.alive && d.genes.map((v, i) => (
            <div class="bar">
              <span class="bar-label">{GENE_NAMES[i]}</span>
              <input class="gene-in" type="range" min="0" max="1" step="0.01" value={v} onChange={(e) => game.command({ type: 'gene', id: d.id, gene: i, value: Number((e.target as HTMLInputElement).value) })} />
              <span class="num">{Math.round(v * 100)}</span>
            </div>
          ))}
          {d.alive && <button class="descend" style={{ marginTop: '8px' }} onClick={() => setEditGenes(!editGenes)}>{editGenes ? 'Done' : 'Rewrite their genes'}</button>}
          {editGenes && <div class="muted small" style={{ marginTop: '6px' }}>Changes take effect in this person at once and are inherited by children conceived from now on. Every trait has a cost: see how their needs change.</div>}
        </div>
      )}
    </div>
  );
}

function MortalBar({ game, d }: { game: Game; d: InspectData }) {
  const c = d.ctx;
  const Btn = ({ k, on, children, act }: { k: string; on: boolean; children: ComponentChildren; act: () => void }) => (
    <button class="mbtn" disabled={!on} onClick={act}><span class="key">{k}</span>{children}</button>
  );
  const gather = c.tileFood >= 0.05 ? `Gather food (${c.tileFood.toFixed(1)} here)` : c.tileWood >= 0.3 ? `Cut wood (${d.invWood.toFixed(0)}/${c.woodCost})` : 'Nothing to gather';
  return (
    <div class="panel mortal">
      <div class="mortal-title">You walk the earth as <b>{d.name}</b> <span class="muted">· <span class="no-touch">WASD to walk · </span>you hunger, thirst and tire as they do</span></div>
      <div class="mortal-actions">
        <Btn k="E" on={c.tileFood >= 0.05 || c.tileWood >= 0.3} act={() => game.mortal('gather')}>{gather}</Btn>
        <Btn k="F" on={d.invFood > 0.05} act={() => game.mortal('eat')}>Eat ({d.invFood.toFixed(1)} carried)</Btn>
        <Btn k="Q" on act={() => game.mortal('drink')}>{c.canDrink ? 'Drink' : 'Walk to water'}</Btn>
        <Btn k="R" on act={() => game.mortal('rest')}>{c.atHome ? 'Sleep at home' : 'Sleep here'}</Btn>
        <Btn k="T" on={c.near !== ''} act={() => game.mortal('talk')}>{c.near ? `Talk with ${c.near}` : 'No one near'}</Btn>
        <Btn k="G" on={c.canMate} act={() => game.mortal('mate')}>{c.partnerNear ? 'Lie with partner' : 'Partner not near'}</Btn>
        <Btn k="B" on={c.canBuild} act={() => game.mortal('build')}>Build a hut</Btn>
        <Btn k="X" on={c.atHome} act={() => game.mortal('store')}>{d.invFood > 0.5 ? 'Store food' : 'Take food'}</Btn>
        <Btn k="H" on={c.prey} act={() => game.mortal('hunt')}>{c.prey ? 'Hunt the animal nearby' : 'No prey near'}</Btn>
        {c.foe !== '' && <Btn k="K" on act={() => game.mortal('attack')}>Attack {c.foe}</Btn>}
        {c.loot && <Btn k="Z" on act={() => game.mortal('steal')}>Steal food from this hut</Btn>}
        {c.farmer && <Btn k="C" on={c.canSow} act={() => game.mortal('sow')}>{c.field ? 'Already a field' : 'Sow a field (1 food)'}</Btn>}
        {c.inventing && <Btn k="M" on act={() => game.mortal('tinker')}>Try to make something</Btn>}
        {c.make !== '' && <Btn k="N" on act={() => game.mortal('make')}>Make {aThing(c.make)}</Btn>}
        {c.preach !== '' && <Btn k="P" on act={() => game.mortal('preach')}>Preach to {c.preach}</Btn>}
        <button class="mbtn leave" onClick={() => game.release()}><span class="key">Esc</span>Return to the heavens</button>
      </div>
    </div>
  );
}

function Chronicle({ game, onClose }: { game: Game; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const lines = (all ? [...game.chronicle, ...game.routine].sort((a, b) => a.t - b.t) : game.chronicle).slice(-400).reverse();
  let lastYear = -1;
  return (
    <div class="panel chronicle">
      <div class="panel-head">
        <span class="panel-title">Chronicle</span>
        <label class="muted"><input type="checkbox" checked={all} onChange={(e) => setAll((e.target as HTMLInputElement).checked)} /> everyday events</label>
        <button class="x" onClick={onClose}>×</button>
      </div>
      <div class="chron-body">
        {lines.length === 0 && <div class="muted">Nothing has happened yet.</div>}
        {lines.map((l) => {
          const head = l.year !== lastYear;
          lastYear = l.year;
          return (
            <>
              {head && <div class="chron-year">Year {l.year}</div>}
              <div class={`chron-line ${l.kind}`} onClick={() => {
                if (l.a !== undefined && (l.routine || l.kind === 'record')) game.select(l.a);
                if (l.x !== undefined && l.y !== undefined) game.renderer.focusTile(l.x, l.y);
              }}>{l.text}</div>
            </>
          );
        })}
      </div>
    </div>
  );
}

function Timelines({ game, onClose }: { game: Game; onClose: () => void }) {
  const s = game.stats;
  const [name, setName] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const def = s ? `Seed ${s.seed} · Year ${s.year + 1}` : 'World';
  const moments = game.saves.filter((sv) => !sv.auto);
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="panel modal" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head"><span class="panel-title">Timelines</span><button class="x" onClick={onClose}>×</button></div>
        <div class="muted small">A save holds the entire world at one instant. Return to it as often as you like: each return is a new branch that starts identical and diverges only through what you do differently.</div>
        <div class="muted small">The world you are playing is also saved by itself, so you can always come back to it; that copy is not listed here.</div>
        <div class="save-row">
          {game.started && <input class="grow" placeholder={def} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />}
          {game.started && <button onClick={() => { game.save(name.trim() || def); setName(''); }}>Save this moment</button>}
          {game.started && <button onClick={() => game.exportFile()}>Export file</button>}
          <button onClick={() => file.current?.click()}>Import file</button>
          <input ref={file} type="file" accept=".json" style={{ display: 'none' }} onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) { game.importFile(f); onClose(); } }} />
        </div>
        <div class="save-list">
          {moments.length === 0 && <div class="muted">No saved moments yet.</div>}
          {moments.map((sv) => (
            <div class="save-item">
              <div class="grow"><b>{sv.name}</b><div class="muted">seed {sv.seed} · Year {sv.year} · {sv.pop} people · saved {new Date(sv.savedAt).toLocaleString()}</div></div>
              <button onClick={() => { game.load(sv.id); onClose(); }}>Branch from here</button>
              <button onClick={() => game.remove(sv.id)}>Delete</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function NewWorld({ game, onClose }: { game: Game; onClose: () => void }) {
  const [sc, setSc] = useState(SCENARIOS[0]);
  const [seed, setSeed] = useState('');
  const [over, setOver] = useState<Partial<SimConfig>>({});
  const cfg = { ...DEFAULT_CONFIG, ...sc.cfg, ...over };
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="panel modal wide" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head"><span class="panel-title">Design an experiment</span><button class="x" onClick={onClose}>×</button></div>
        <div class="muted small">You set the starting conditions. Nothing after the first moment is scripted.</div>
        <div class="nw">
          <div class="nw-list">
            {SCENARIOS.map((s) => (
              <button class={s.id === sc.id ? 'scen on' : 'scen'} onClick={() => { setSc(s); setOver({}); }}>
                <b>{s.name}</b><span>{s.blurb}</span>
              </button>
            ))}
          </div>
          <div class="nw-knobs">
            {KNOBS.map((k) => (
              <label class="knob">
                <span>{k.label}</span>
                <input type="range" min={k.min} max={k.max} step={k.step} value={cfg[k.key] as number}
                  onInput={(e) => setOver({ ...over, [k.key]: Number((e.target as HTMLInputElement).value) })} />
                <span class="num wide">{k.fmt(cfg[k.key] as number)}</span>
              </label>
            ))}
            <label class="knob"><span>Seed</span>
              <input class="seed-in" placeholder="random" value={seed} onInput={(e) => setSeed((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 7))} />
              <span class="num wide muted">same seed, same world</span>
            </label>
            <button class="begin" onClick={() => { game.newWorld(Number(seed) || Math.floor(Math.random() * 99999) + 1, { ...sc.cfg, ...over }, sc.id); onClose(); }}>Let there be light</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The on-screen walking pad for Mortal Mode on touch screens. */
function Dpad({ game }: { game: Game }) {
  useEffect(() => () => game.holdPad(0, 0), [game]);
  const B = ({ dx, dy, cls, children }: { dx: number; dy: number; cls: string; children: ComponentChildren }) => (
    <button class={`pad ${cls}`} aria-label={cls}
      onPointerDown={(e) => { e.preventDefault(); game.holdPad(dx, dy); }} onPointerUp={() => game.holdPad(0, 0)} onPointerLeave={() => game.holdPad(0, 0)}
      onPointerCancel={() => game.holdPad(0, 0)} onContextMenu={(e) => e.preventDefault()}>{children}</button>
  );
  return (
    <div class="dpad">
      <B dx={0} dy={-1} cls="up">▲</B><B dx={-1} dy={0} cls="left">◀</B><B dx={1} dy={0} cls="right">▶</B><B dx={0} dy={1} cls="down">▼</B>
    </div>
  );
}

/** Counts of what is really in the world right now. Shown beside the powers on wide screens, as a sheet on small ones. */
function WorldInfo({ game, open }: { game: Game; open: (p: Panel) => void }) {
  const s = game.stats;
  if (!s) return null;
  return (
    <>
      <div class="knowbox">
        <div class="knowhead">Scientific discoveries</div>
        {s.science.discoveries.length === 0 && !s.science.progress && <div class="muted small">Research grows as people farm, make tools, and form settlements.</div>}
        {s.science.progress && <div class="kv"><span>{s.science.progress.name}</span><span>{s.science.progress.percent}% researched</span></div>}
        {s.science.discoveries.map(({ name, detail, year }) => (
          <div class="made-row" key={name} title={detail}><span>{name}</span><span class="muted nowrap">{yearText(year)}</span></div>
        ))}
      </div>
      {(s.believers > 0 || s.praying > 0 || s.faith.prophets.length > 0) && (
        <div class="knowbox" title="Belief begins when people see a miracle or hear a prophet. It spreads when they talk and fades when prayers go unanswered.">
          <div class="knowhead click" onClick={() => open('faith')}>{s.faith.name ? `The following of ${s.faith.name}` : 'Belief'} ▸</div>
          <div class="kv"><span>Believers</span><span>{s.believers} <span class="muted">of {s.pop}</span></span></div>
          {s.faith.prophets.length > 0 && <div class="kv"><span>Prophets</span><span>{s.faith.prophets.length}{s.faith.converted > 0 ? <span class="gold"> · {s.faith.converted} won this year</span> : null}</span></div>}
          {s.faith.decree > 0 && <div class="kv"><span>Hold the commandment</span><span>{s.faith.creeds[s.faith.decree]}</span></div>}
          {s.praying > 0 && <div class="kv click" onClick={() => game.showPrayer()}><span class="gold">Prayers waiting</span><span class="gold">{s.praying} ▸</span></div>}
        </div>
      )}
      {(s.rule.leaders > 0 || s.rule.captives > 0 || s.rule.walled > 0) && (
        <div class="knowbox" title="A settlement's leader is the adult its own people think best of, and a leader's child follows them. A settlement that loses a war answers to the winner and carries food there every year, until it outgrows them. People beaten in a war may be taken alive.">
          <div class="knowhead click" onClick={() => open('settlements')}>Rule ▸</div>
          <div class="kv"><span>Settlements with a leader</span><span>{s.rule.leaders} <span class="muted">of {game.settlements.length}</span></span></div>
          {s.rule.realms.map((r) => (
            <div class="kv click" onClick={() => game.showSettlement(r.id)}><span class="gold">{r.ruler}, {r.title} of {r.name}</span><span class="nowrap">rules {r.subjects.length + 1}</span></div>
          ))}
          {s.rule.halls > 0 && <div class="kv"><span>Halls</span><span>{s.rule.halls}</span></div>}
          {s.rule.walled > 0 && <div class="kv"><span>Walled settlements</span><span>{s.rule.walled}</span></div>}
          {s.rule.captives > 0 && <div class="kv"><span>Held captive</span><span>{s.rule.captives}</span></div>}
        </div>
      )}
      {(s.wars.length > 0 || s.raids > 0 || s.killed > 0) && (
        <div class="knowbox" title="Thefts, killings and wars that have actually happened. A war is two settlements whose people attack each other on sight; it ends when tempers cool or one side is gone.">
          <div class="knowhead">Conflict</div>
          {s.wars.map((w) => (
            <div class="kv click" onClick={() => game.showSettlement(w.a)}><span class="rival">{w.an} ⚔ {w.bn}</span><span class="rival nowrap">{w.dead} dead</span></div>
          ))}
          <div class="kv"><span>Thefts this year</span><span>{s.raids}</span></div>
          <div class="kv"><span>Killed this year</span><span class={s.killed > 0 ? 'rival' : ''}>{s.killed}</span></div>
        </div>
      )}
      {s.sick > 0 && (
        <div class="knowbox">
          <div class="knowhead">Sickness</div>
          <div class="kv"><span>Sick now</span><span class="rival">{s.sick} <span class="muted">of {s.pop}</span></span></div>
        </div>
      )}
      {(s.animals > 0 || s.hunted > 0) && (
        <div class="knowbox">
          <div class="knowhead">The wild</div>
          <div class="kv"><span>Grazing animals</span><span>{s.animals}</span></div>
          <div class="kv"><span>Hunted this year</span><span>{s.hunted}</span></div>
        </div>
      )}
      {(s.craft.known > 0 || s.craft.tried > 0) && (
        <div class="knowbox" title="Things people have worked out how to make by trying materials together. The program holds no list of inventions: each was found by someone, is passed on by showing, and is lost if everyone who knows it dies.">
          <div class="knowhead">What people make</div>
          {s.craft.top.map((r) => (
            <div class="made-row" title={`${r.how}. Best for ${r.use}.`}><span>{r.name}</span><span class="muted nowrap">{r.knowers}</span></div>
          ))}
          <div class="kv"><span>Ways known</span><span>{s.craft.known} <span class="muted">of {s.craft.ever} ever</span></span></div>
          <div class="kv"><span>Tried this year</span><span>{s.craft.tried}{s.craft.found > 0 ? <span class="gold"> · {s.craft.found} new</span> : null}</span></div>
        </div>
      )}
      {(s.fields > 0 || s.know.some((n) => n > 0)) && (
        <div class="knowbox" title="Living people who know how to farm. It exists only in their heads: if they all die, it is gone.">
          <div class="knowhead">What people know</div>
          {KNOW_SHORT.map((l, k) => s.know[k] > 0 ? <div class="kv"><span>{l}</span><span>{s.know[k]} <span class="muted">of {s.pop}</span></span></div> : null)}
          {s.fields > 0 && <div class="kv"><span>Sown fields</span><span>{s.fields}</span></div>}
        </div>
      )}
    </>
  );
}

export function App({ game }: { game: Game }) {
  useGame(game);
  const [panel, setPanel] = useState<Panel>('');
  const [menu, setMenu] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  // Everything below the top bar is placed from its real height, which changes when it wraps on a narrow screen.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--top', `${Math.round(el.getBoundingClientRect().bottom)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener('resize', set);
    return () => { ro.disconnect(); window.removeEventListener('resize', set); };
  }, [game.started]);
  // The first time a world opens, say how it is played.
  useEffect(() => { if (game.started && !game.settings.guideSeen) setPanel('guide'); }, [game.started]);
  const s = game.stats;
  const tool = TOOLS.find((t) => t.id === game.tool)!;
  const mortal = game.mortalId >= 0;
  const toggle = (p: Panel) => setPanel(panel === p ? '' : p);
  const closeGuide = () => { game.guideSeen(); setPanel(''); };
  if (!game.started) {
    const p = panel === 'new' || panel === 'timelines' || panel === 'guide' ? panel : '';
    return (
      <div class="hud">
        <Start game={game} open={setPanel} />
        {p === 'timelines' && <Timelines game={game} onClose={() => setPanel('')} />}
        {p === 'new' && <NewWorld game={game} onClose={() => setPanel('')} />}
        {p === 'guide' && <Guide game={game} onClose={() => setPanel('')} />}
        {game.notice && <div class="notice">{game.notice}</div>}
      </div>
    );
  }
  const saved = game.lastSaved ? `saved ${new Date(game.lastSaved).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'saved by itself as you play';
  const turn = (dir: number) => ({
    onPointerDown: (e: PointerEvent) => { e.preventDefault(); game.holdTurn(dir); }, onPointerUp: () => game.holdTurn(0), onPointerLeave: () => game.holdTurn(0), onPointerCancel: () => game.holdTurn(0),
  });
  return (
    <div class={`hud${mortal ? ' is-mortal' : ''}`}>
      <div class="panel topbar" ref={bar}>
        <div class="title">EDEN</div>
        {s && (
          <>
            <div class="stat"><b>Year {(s.year + 1).toLocaleString('en-US')}</b><span>{SEASON_NAMES[s.season]}, day {s.day + 1}</span></div>
            <div class="stat"><b>{s.pop}</b><span>people</span></div>
            <div class="stat click" onClick={() => toggle('settlements')}><b>{game.settlements.length}</b><span>settlements ▾</span></div>
            <div class="stat huts"><b>{s.huts}</b><span>huts</span></div>
          </>
        )}
        <div class="speeds time">
          {SPEED_LABELS.map((l, i) => <button class={game.speed === i ? 'on' : ''} onClick={() => game.setSpeed(i)}>{l}</button>)}
        </div>
        {game.has3d && (
          <div class="speeds view" title="Switch between the 3D view and the flat map (V)">
            <button class={game.view3d ? 'on' : ''} onClick={() => game.setView3d(true)}>3D</button>
            <button class={game.view3d ? '' : 'on'} onClick={() => game.setView3d(false)}>Map</button>
            {game.view3d && <button class="touch-only" aria-label="Turn left" {...turn(-1)}>⟲</button>}
            {game.view3d && <button class="touch-only" aria-label="Turn right" {...turn(1)}>⟳</button>}
          </div>
        )}
        {s && <div class="tps">{Math.round(s.tps)} ticks/s</div>}
        <div class="quick">
          <button class={panel === 'chronicle' ? 'on' : ''} onClick={() => toggle('chronicle')}>Chronicle</button>
          <button class="wide-only" onClick={() => toggle('history')}>Charts</button>
          <button class="wide-only" onClick={() => toggle('faith')}>Following</button>
          <button class="descend" disabled={mortal} title="Simulate every day or project discoveries across millions of years" onClick={() => toggle('time')}>Let time pass</button>
        </div>
        <button class={menu ? 'menu-btn on' : 'menu-btn'} aria-label="Menu" onClick={() => setMenu(!menu)}>☰</button>
        <div class={menu ? 'seed open' : 'seed'} onClick={() => setMenu(false)}>
          <button class={panel === 'chronicle' ? 'only-compact on' : 'only-compact'} onClick={() => toggle('chronicle')}>Chronicle</button>
          <button class={panel === 'world' ? 'only-compact on' : 'only-compact'} onClick={() => toggle('world')}>The world now</button>
          <button class="only-compact mid" onClick={() => toggle('history')}>Charts</button>
          <button class="only-compact mid" onClick={() => toggle('faith')}>Your following</button>
          <button class="only-compact" disabled={mortal} onClick={() => toggle('time')}>Let time pass</button>
          <button onClick={() => { game.refreshSaves(); toggle('timelines'); }}>Timelines</button>
          <button onClick={() => toggle('guide')}>How to play</button>
          <button onClick={() => toggle('new')}>New world</button>
          <button onClick={() => { setPanel(''); game.leave(); }}>Leave this world</button>
          <div class="muted menu-note">Seed {game.seed} · {saved}</div>
        </div>
      </div>

      {panel === 'settlements' && (
        <div class="panel settlements">
          {game.settlements.length === 0 && <div class="muted">No settlements yet. They appear when people build huts near each other.</div>}
          {game.settlements.slice().sort((a, b) => b.pop - a.pop).map((v) => {
            // Who leads it, who it rules or answers to, and what it has built: all read from the settlement as the simulation holds it.
            const lord = v.lord >= 0 ? game.settlements.find((q) => q.id === v.lord) : undefined;
            const under = game.settlements.filter((q) => q.lord === v.id).map((q) => q.name);
            const hall = v.hall >= 0 ? game.renderer.structs.find((st) => st.id === v.hall) : undefined;
            const facts = [
              v.leaderName ? `led by ${v.leaderName}${v.line > 1 ? `, the ${nth(v.line)} of their family` : ''}` : '',
              under.length ? `rules ${under.join(', ')}` : '',
              lord ? `answers to ${lord.name}${v.due > 0.5 ? `, still owes ${Math.round(v.due)} food this year` : ''}` : '',
              hall ? (hall.raising ? 'a hall being raised' : 'a hall') : '',
              v.wall === 2 ? 'walled' : v.wall === 1 ? `palisade marked out, ${v.wallLeft} stakes to set` : '',
            ].filter(Boolean);
            return (
              <div class="set-row click" onClick={() => { game.renderer.focusTile(v.x, v.y, Math.max(game.renderer.cam.zoom, 4)); setPanel(''); }}>
                <div class="kv"><span class="gold">{v.name}</span><span>{v.pop} people · {v.huts} huts · since {yearText(v.foundedYear)}</span></div>
                {facts.length > 0 && <div class="muted small">{facts.join(' · ')}</div>}
              </div>
            );
          })}
        </div>
      )}

      {/* On wide screens each of these is placed on its own. On small ones they stack from the bottom of the screen. */}
      <div class="dock">
        {panel !== 'chronicle' && (
          <div class={mortal ? 'ticker raised' : 'ticker'}>
            {game.ticker.map((l, i) => (
              <div class={`line ${l.kind}`} style={{ opacity: 0.45 + (0.55 * (i + 1)) / game.ticker.length }}
                onClick={() => { if (l.x !== undefined && l.y !== undefined) game.renderer.focusTile(l.x, l.y); }}>{l.text}</div>
            ))}
          </div>
        )}
        {!mortal && <div class={game.tool === 'inspect' ? 'panel hint idle' : 'panel hint'}><b class="only-compact">{tool.name}. </b>{tool.hint}<span class="only-compact"> Tap the map to use it.</span></div>}
        {panel === 'chronicle' && <Chronicle game={game} onClose={() => setPanel('')} />}
        {panel === 'world' && (
          <div class="panel worldinfo">
            <div class="panel-head"><span class="panel-title">The world now</span><button class="x" onClick={() => setPanel('')}>×</button></div>
            <WorldInfo game={game} open={setPanel} />
            {s && <div class="kv"><span>Huts</span><span>{s.huts}</span></div>}
            <div class="kv"><span>Seed</span><span>{game.seed}</span></div>
          </div>
        )}
        {game.inspect && <Inspector game={game} d={game.inspect} />}
        {mortal && <Dpad game={game} />}
        {mortal && game.inspect && game.inspect.alive && <MortalBar game={game} d={game.inspect} />}
        {!mortal && (
          <div class="panel tools">
            {TOOLS.map((t, i) => (
              <button class={game.tool === t.id ? 'tool on' : 'tool'} title={`${t.name} (${i + 1})`} aria-label={t.name} onClick={() => game.setTool(t.id)}>
                <span class="glyph">{t.glyph}</span><span class="tool-name">{t.name}</span>{i < 10 && <span class="key">{(i + 1) % 10}</span>}
              </button>
            ))}
            <WorldInfo game={game} open={setPanel} />
          </div>
        )}
      </div>

      {panel === 'timelines' && <Timelines game={game} onClose={() => setPanel('')} />}
      {panel === 'new' && <NewWorld game={game} onClose={() => setPanel('')} />}
      {panel === 'guide' && <Guide game={game} onClose={closeGuide} />}
      {panel === 'time' && <LetTimePass game={game} onClose={() => setPanel('')} />}
      {panel === 'faith' && <Faith game={game} onClose={() => setPanel('')} />}
      {panel === 'history' && <History game={game} onClose={() => setPanel('')} />}
      <SkipProgress game={game} />
      {game.skipSummary && <SkipSummaryPanel game={game} s={game.skipSummary} open={setPanel} />}
      {game.notice && <div class="notice">{game.notice}</div>}
      {!mortal && <div class="keys muted">seed {game.seed} · {saved} · Wheel zoom · drag or WASD move{game.view3d ? ' · right-drag or Q/E turn' : ''}{game.has3d ? ' · V 3D/map' : ''} · Space pause · − / = speed · 1–9, 0 powers · Esc cancel</div>}
    </div>
  );
}
