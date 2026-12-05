// Screens around the world itself: the start screen, the guide, letting time pass, the god's following, and the charts.
// As everywhere in the UI, every number shown here was counted by the simulation.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Game, MAX_SKIP_YEARS } from '../game';
import type { YearStats } from '../sim/core/state';
import { CREED_NAMES, CREED_RULES } from '../sim/systems/belief';
import { MAX_ERA_YEARS, MIN_ERA_YEARS, validEraYears } from '../sim/systems/era';
import type { SkipSummary } from '../worker/protocol';

export type Panel = '' | 'chronicle' | 'timelines' | 'new' | 'settlements' | 'world' | 'guide' | 'time' | 'faith' | 'history';

const num = (n: number) => Math.round(n).toLocaleString('en-US');

function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return 'a moment ago';
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 5400) return 'an hour ago';
  if (s < 86400) return `${Math.round(s / 3600)} hours ago`;
  if (s < 172800) return 'yesterday';
  if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
  return `on ${new Date(t).toLocaleDateString()}`;
}

function span(seconds: number): string {
  if (seconds < 50) return `${Math.max(1, Math.round(seconds))} seconds`;
  if (seconds < 3000) return `${Math.max(1, Math.round(seconds / 60))} minute${Math.round(seconds / 60) > 1 ? 's' : ''}`;
  if (seconds < 86400 * 2) return `${(seconds / 3600).toFixed(seconds < 36000 ? 1 : 0)} hours`;
  if (seconds < 86400 * 700) return `${num(seconds / 86400)} days`;
  return `${num(seconds / 86400 / 365)} years`;
}

// ---------- start ----------
export function Start({ game, open }: { game: Game; open: (p: Panel) => void }) {
  const worlds = game.saves.filter((s) => s.auto);
  const moments = game.saves.filter((s) => !s.auto);
  const last = worlds[0];
  const fresh = () => game.newWorld(Math.floor(Math.random() * 99999) + 1, {}, 'eden');
  return (
    <div class="start">
      <div class="panel start-card">
        <div class="start-title">EDEN</div>
        <div class="start-sub">The God Experiment</div>
        <p class="start-pitch">
          A world of people who live by themselves. They eat, pair, raise children, build, work out how to make things, believe, steal, fight and die
          by rules, never by script. You are its god: watch, intervene, speak to them, or walk the earth as one of them.
        </p>
        {last && (
          <button class="begin big" onClick={() => game.load(last.id)}>
            Continue
            <span>seed {last.seed} · Year {last.year} · {last.pop === 0 ? 'no one left alive' : `${num(last.pop)} people`} · left {ago(last.savedAt)}</span>
          </button>
        )}
        <button class={last ? 'start-btn' : 'begin big'} onClick={fresh}>
          Begin a new world{!last && <span>three small bands of people on one continent</span>}
        </button>
        <div class="start-row">
          <button onClick={() => open('new')}>Design an experiment</button>
          <button onClick={() => open('timelines')}>Saved moments{moments.length ? ` (${moments.length})` : ''}</button>
          <button onClick={() => open('guide')}>How to play</button>
        </div>
        {worlds.length > 1 && (
          <div class="start-worlds">
            <div class="sub">Other worlds you left</div>
            {worlds.slice(1).map((w) => (
              <div class="save-item">
                <div class="grow">seed {w.seed} · Year {w.year} · {w.pop === 0 ? 'no one left alive' : `${num(w.pop)} people`}<div class="muted">left {ago(w.savedAt)}</div></div>
                <button onClick={() => game.load(w.id)}>Continue</button>
                <button onClick={() => game.remove(w.id)}>Delete</button>
              </div>
            ))}
          </div>
        )}
        <div class="muted start-foot">
          Your worlds are saved by themselves in this browser, on this device. There is no account and nothing is sent anywhere.
          {game.persisted === false ? ' The browser may clear them if the device runs very short of space.' : ''} Clearing this site's data deletes them; “Export file” under Saved moments makes a copy you can keep or move.
        </div>
      </div>
    </div>
  );
}

// ---------- guide ----------
export function Guide({ game, onClose }: { game: Game; onClose: () => void }) {
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="panel modal guide" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head"><span class="panel-title">How to play</span><button class="x" onClick={onClose}>×</button></div>
        <p>Nobody in this world is told what to do. Each person weighs hunger, thirst, tiredness, company and danger against their inherited nature and picks what to do next. Villages, leaders, halls, palisades, kingdoms, captives, tools, beliefs and wars are things they arrive at, when they arrive at them. You decide what kind of god watches them.</p>
        <div class="guide-grid">
          <div>
            <div class="sub">Look</div>
            <p class="no-touch">Drag or WASD to move, wheel to zoom{game.has3d ? ', right-drag or Q/E to turn. V switches between the 3D view and the flat map' : ''}.</p>
            <p class="touch-only">Drag with one finger to move, pinch to zoom{game.has3d ? ', twist two fingers to turn' : ''}.</p>
            <p><span class="no-touch">Click</span><span class="touch-only">Tap</span> a person to read their life: needs, what they are weighing right now, what they remember, their family back to the founders, their genes.</p>
          </div>
          <div>
            <div class="sub">Time</div>
            <p>Pause, or run at 1×, 4×, 16× or as fast as the machine allows. Open <b>Let time pass</b> to simulate decades or centuries and see what happened. Choose <b>Era Jump</b> there to project discoveries over thousands or millions of years.</p>
          </div>
          <div>
            <div class="sub">Act</div>
            <p>The powers along the <span class="no-touch">left</span><span class="touch-only">bottom</span> are real changes to the world: make people, bless or dry out land, heal, strike, send sickness. People who see one happen remember it, and that is how belief begins.</p>
          </div>
          <div>
            <div class="sub">Be believed in</div>
            <p><b>Speak to one</b> makes a person your prophet. They preach. Under <b>Your following</b> you can take a name and give one commandment, which only prophets hear and everyone else must be told. Believers in trouble pray; answer in time and faith deepens, stay silent and it wears away.</p>
          </div>
          <div>
            <div class="sub">Descend</div>
            <p>Select someone and choose <b>Descend</b> to live as them. You hunger, thirst and tire by the same rules, and if they die, so does your stay.</p>
          </div>
          <div>
            <div class="sub">Come back</div>
            <p>The world is saved by itself, in this browser, every minute and whenever you leave. <b>Timelines</b> keeps named moments you can return to and branch from.</p>
          </div>
        </div>
        <button class="begin" onClick={onClose}>Begin</button>
      </div>
    </div>
  );
}

// ---------- time ----------
export function LetTimePass({ game, onClose }: { game: Game; onClose: () => void }) {
  const report = game.eraReport;
  const [mode, setMode] = useState<'exact' | 'era'>(report ? 'era' : 'exact');
  const [custom, setCustom] = useState('');
  const [eraCustom, setEraCustom] = useState('');
  const rate = game.settings.rate;
  const pop = game.stats?.pop ?? 0;
  const go = (y: number) => { game.letTimePass(y); onClose(); };
  const jump = (years: number) => { if (game.jumpEra(years)) setEraCustom(''); };
  const blocked = game.mortalId >= 0 ? 'Return to the heavens before advancing time.' : pop === 0 ? 'There is no living population to carry forward.' : '';
  const latest = report?.discoveries.filter((discovery) => discovery.year > report.fromYear) ?? [];
  const earlier = report?.discoveries.filter((discovery) => discovery.year <= report.fromYear) ?? [];
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="panel modal" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head"><span class="panel-title">Let time pass</span><button class="x" aria-label="Close time controls" onClick={onClose}>×</button></div>
        <div class="tabs" role="group" aria-label="How to advance time">
          <button class={mode === 'exact' ? 'on' : ''} aria-pressed={mode === 'exact'} onClick={() => setMode('exact')}>Simulate years</button>
          <button class={mode === 'era' ? 'on' : ''} aria-pressed={mode === 'era'} onClick={() => setMode('era')}>Era Jump</button>
        </div>
        {mode === 'exact' ? (
          <>
            <p class="muted">Every person lives through each day by the usual rules. Map drawing pauses while time runs, and you can stop at any moment.</p>
            {blocked ? <p class="rival">{blocked}</p> : (
              <>
                <div class="skip-choices">
                  {[10, 50, 100, 250, 500].map((y) => (
                    <button key={y} class="skip-choice" disabled={game.eraPending} onClick={() => go(y)}><b>{y} years</b>{rate > 0 && <span>about {span(y / rate)}</span>}</button>
                  ))}
                </div>
                <div class="save-row">
                  <input class="grow" aria-label="Custom simulation years" inputMode="numeric" placeholder={`another number of years, up to ${num(MAX_SKIP_YEARS)}`} value={custom} disabled={game.eraPending} onInput={(e) => setCustom((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4))} />
                  <button disabled={game.eraPending || Number(custom) < 1 || Number(custom) > MAX_SKIP_YEARS} onClick={() => go(Number(custom))}>Go</button>
                </div>
              </>
            )}
            <div class="muted small">
              {rate > 0
                ? `Last run: ${rate >= 10 ? Math.round(rate) : rate.toFixed(1)} years a second. A larger population takes longer to simulate.`
                : 'Run time depends on this machine and the size of the population.'}
            </div>
          </>
        ) : (
          <>
            <p class="muted">Advance the calendar and estimate scientific discoveries from your world’s population, settlements, farming and known crafts. Your current people and map carry forward, and discoveries apply when play resumes.</p>
            {blocked ? <p class="rival">{blocked}</p> : (
              <>
                <div class="skip-choices">
                  {[MIN_ERA_YEARS, 10_000, 100_000, 1_000_000, MAX_ERA_YEARS].map((years) => (
                    <button key={years} class="skip-choice" disabled={game.eraPending} onClick={() => jump(years)}><b>{num(years)}</b><span>years</span></button>
                  ))}
                </div>
                <label class="sub" htmlFor="era-years">Custom jump in years</label>
                <form class="save-row" onSubmit={(e) => {
                  e.preventDefault();
                  if (!game.eraPending && validEraYears(Number(eraCustom))) jump(Number(eraCustom));
                }}>
                  <input id="era-years" class="grow" type="number" inputMode="numeric" min={MIN_ERA_YEARS} max={MAX_ERA_YEARS} step={1} value={eraCustom} disabled={game.eraPending} onInput={(e) => setEraCustom((e.target as HTMLInputElement).value)} aria-describedby="era-range" />
                  <button type="submit" disabled={game.eraPending || !validEraYears(Number(eraCustom))}>Jump</button>
                </form>
                <div id="era-range" class="muted small">{num(MIN_ERA_YEARS)} to {num(MAX_ERA_YEARS)} whole years.</div>
              </>
            )}
            {game.eraError && <p class="rival" role="alert">{game.eraError}</p>}
            {!report && !game.eraPending && <p class="muted small">Your projected discoveries and their dates will appear here after your first jump.</p>}
            {report && (
              <div class="facts">
                <div class="sub">Latest jump</div>
                <Fact label="Years">{num(report.fromYear)} → {num(report.toYear)}</Fact>
                <Fact label="Science milestones">
                  {latest.length ? `${num(latest.length)} reached during this jump.` : 'No new milestones were reached during this jump.'}
                  {' '}{report.remaining ? `${num(report.remaining)} still to reach.` : 'All milestones have been reached.'}
                </Fact>
                {latest.map((discovery) => (
                  <Fact key={discovery.name} label={discovery.name}><b>Year {num(discovery.year)}</b> · {discovery.detail}</Fact>
                ))}
                {earlier.length > 0 && <div class="sub">Earlier discoveries</div>}
                {earlier.map((discovery) => (
                  <Fact key={discovery.name} label={discovery.name}><b>Year {num(discovery.year)}</b> · {discovery.detail}</Fact>
                ))}
              </div>
            )}
          </>
        )}
        {game.eraPending && <p class="muted small" role="status">Projecting science milestones…</p>}
      </div>
    </div>
  );
}

export function SkipProgress({ game }: { game: Game }) {
  const k = game.skip;
  if (!k) return null;
  const total = Math.max(1, k.toYear - k.fromYear), done = Math.max(0, k.year - k.fromYear);
  const left = k.yearsPerSec > 0 ? (total - done) / k.yearsPerSec : -1;
  return (
    <div class="skip-veil">
      <div class="panel skip-card">
        <div class="skip-year">Year {k.year}</div>
        <div class="muted">{num(k.pop)} people · passing from Year {k.fromYear} to Year {k.toYear}</div>
        <div class="bar-track skip-bar"><span class="bar-fill" style={{ width: `${(100 * done) / total}%`, background: 'var(--gold)' }} /></div>
        <div class="skip-foot">
          <span class="muted">{k.yearsPerSec > 0 ? `${k.yearsPerSec >= 10 ? Math.round(k.yearsPerSec) : k.yearsPerSec.toFixed(1)} years a second${left >= 0 ? ` · about ${span(left)} left` : ''}` : 'starting'}</span>
          <button onClick={() => game.stopSkip()}>Stop here</button>
        </div>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ComponentChildren }) {
  return <div class="fact"><span class="fact-label">{label}</span><span>{children}</span></div>;
}

export function SkipSummaryPanel({ game, s, open }: { game: Game; s: SkipSummary; open: (p: Panel) => void }) {
  const years = s.toYear - s.fromYear;
  const close = () => game.closeSummary();
  const xs = useMemo(() => s.pop.map((_, i) => s.fromYear + i), [s]);
  const [hover, setHover] = useState(-1);
  const arrow = (a: number, b: number) => (a === b ? num(a) : `${num(a)} → ${num(b)}`);
  return (
    <div class="modal-back">
      <div class="panel modal" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head"><span class="panel-title">{years < 1 ? 'Less than a year passed' : `${num(years)} year${years === 1 ? '' : 's'} passed`}</span><button class="x" onClick={close}>×</button></div>
        <div class="muted small">Year {s.fromYear} to Year {s.toYear}, worked out in {span(s.seconds)}{s.stopped ? '. You stopped it early' : ''}. The world is paused.</div>
        {s.extinct && <p class="rival">No one is left alive.</p>}
        {s.pop.length > 2 && <div class="viz-root"><Chart title="People" xs={xs} ys={s.pop} hover={hover} setHover={setHover} /></div>}
        <div class="facts">
          <Fact label="People">{arrow(s.popFrom, s.popTo)}{years >= 2 && <span class="muted"> · fewest {num(s.popMin)} (Year {s.popMinYear}), most {num(s.popMax)} (Year {s.popMaxYear})</span>}</Fact>
          <Fact label="Born and died">{num(s.births)} born, {num(s.deaths)} died<span class="muted"> · {num(s.starved)} of hunger{s.killed > 0 ? `, ${num(s.killed)} killed by other people` : ''}{s.sickDead > 0 ? `, ${num(s.sickDead)} of sickness` : ''}</span></Fact>
          <Fact label="Settlements">{arrow(s.settlementsFrom, s.settlementsTo)}<span class="muted"> · {s.founded} founded, {s.abandoned} abandoned{s.merged > 0 ? `, ${s.merged} grew together` : ''}</span></Fact>
          {(s.wars > 0 || s.warDead > 0) && <Fact label="Wars">{s.wars} begun<span class="muted"> · {num(s.warDead)} killed in the wars that ended</span></Fact>}
          {(s.leaders > 0 || s.halls > 0 || s.walled > 0 || s.captured > 0) && <Fact label="Rule">{s.leaders} came to lead a settlement<span class="muted"> · {s.halls} halls raised, {s.walled} palisades closed{s.submitted > 0 ? `, ${s.submitted} ${s.submitted === 1 ? 'settlement' : 'settlements'} gave in to another` : ''}{s.revolts > 0 ? `, ${s.revolts} rose against a lord` : ''}{s.captured > 0 ? `, ${num(s.captured)} people taken captive` : ''}</span></Fact>}
          <Fact label="Ways of making things">{arrow(s.recipesFrom, s.recipesTo)} known<span class="muted"> · {s.invented} worked out for the first time{s.records > 0 ? `, ${s.records} of them better than anything before` : ''}, {s.lostCrafts} lost with the last who knew them</span></Fact>
          {s.science > 0 && <Fact label="Scientific discoveries">{num(s.science)} in the chronicle</Fact>}
          {(s.farmersFrom > 0 || s.farmersTo > 0) && <Fact label="People who can farm">{arrow(s.farmersFrom, s.farmersTo)}</Fact>}
          {(s.believersFrom > 0 || s.believersTo > 0 || s.prophetsDied > 0) && <Fact label="Believers">{arrow(s.believersFrom, s.believersTo)}{s.prophetsDied > 0 && <span class="muted"> · {s.prophetsDied} of your prophets died</span>}</Fact>}
          {(s.famines > 0 || s.plagues > 0) && <Fact label="Hard years">{s.famines > 0 ? `${s.famines} year${s.famines === 1 ? '' : 's'} of famine` : ''}{s.famines > 0 && s.plagues > 0 ? ' · ' : ''}{s.plagues > 0 ? `${s.plagues} sickness${s.plagues === 1 ? '' : 'es'} burned out` : ''}</Fact>}
        </div>
        <div class="save-row">
          <button onClick={() => { close(); open('chronicle'); }}>Read the chronicle</button>
          <button onClick={() => { close(); open('history'); }}>See the charts</button>
          <span class="grow" />
          <button class="descend" onClick={close}>Carry on</button>
        </div>
      </div>
    </div>
  );
}

// ---------- the god's following ----------
export function Faith({ game, onClose }: { game: Game; onClose: () => void }) {
  const s = game.stats;
  const f = s?.faith;
  const [name, setName] = useState(f?.name ?? '');
  if (!s || !f) return null;
  const holders = f.creeds.reduce((a, b) => a + b, 0);
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="panel modal" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head"><span class="panel-title">Your following</span><button class="x" onClick={onClose}>×</button></div>
        <div class="muted small">No one is born believing. Faith starts when someone sees what no person could have done, passes between people who talk, is handed to children, and wears away. What you can add is a voice.</div>

        <div class="facts">
          <Fact label="Believers">{num(s.believers)} <span class="muted">of {num(s.pop)} people</span></Fact>
          {s.praying > 0 && <Fact label="Prayers waiting"><a class="person gold" onClick={() => { game.showPrayer(); onClose(); }}>{s.praying} · go to one ▸</a></Fact>}
          <Fact label="This year">{f.sermons} sermons preached · {f.converted} brought to belief by them{f.alms > 0 ? ` · ${f.alms.toFixed(0)} food given to the hungry` : ''}</Fact>
        </div>

        <div class="sub">The name they know you by</div>
        <div class="save-row">
          <input class="grow" maxLength={24} placeholder="no name: they speak only of something unseen" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button disabled={name.trim() === f.name} onClick={() => game.nameGod(name)}>{f.name ? 'Change' : 'Take this name'}</button>
        </div>
        <div class="muted small">The chronicle uses it from now on. It changes nothing in what people do.</div>

        <div class="sub">Prophets <span class="muted">· {f.prophets.length} of {f.max}</span></div>
        {f.prophets.length === 0 && <div class="muted">You have spoken to no one. Choose <b>Speak to one</b> among the powers and pick a person, or select someone and speak to them from their page. A prophet is sure of you for life and spends part of each day preaching.</div>}
        {f.prophets.map((p) => (
          <div class="kv click" onClick={() => { game.showPerson(p.id); onClose(); }}><span class="gold">{p.name}</span><span class="muted">heard you in Year {p.since} ▸</span></div>
        ))}

        <div class="sub">Your commandment</div>
        <div class="muted small">One at a time. Only your prophets hear it from you; everyone else holds it only if someone who holds it told them, and follows it only as far as they believe. {holders > 0 ? `${num(holders)} people hold one now.` : ''}</div>
        <div class="creeds">
          {CREED_NAMES.map((n, k) => (
            <button class={f.decree === k ? 'scen on' : 'scen'} disabled={f.prophets.length === 0 && k !== f.decree} onClick={() => game.setDecree(k)}>
              <b>{k === 0 ? 'None' : n}{k > 0 && f.creeds[k] > 0 && <span class="held"> · held by {num(f.creeds[k])}</span>}</b>
              <span>{CREED_RULES[k]}</span>
            </button>
          ))}
        </div>
        {f.prophets.length === 0 && <div class="muted small">With no prophet alive there is no one to hear a commandment.</div>}
      </div>
    </div>
  );
}

// ---------- charts ----------
function niceMax(v: number): number {
  if (v <= 1) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 4, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * One measure over the years, with a separate line for each run of recorded years. Charts share the hovered year,
 * so pointing at a famine in one shows the same year in all the others.
 */
export function Chart({ title, xs, ys, hover, setHover, per }: { title: string; xs: number[]; ys: number[]; hover: number; setHover: (i: number) => void; per?: boolean }) {
  // Drawn at the size it is shown, so text and line weight stay the same on a phone and on a wide screen.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(320);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setW(Math.max(160, Math.round(el.clientWidth)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 132, L = 40, R = 10, T = 8, B = 20;
  const n = ys.length;
  const top = niceMax(Math.max(...ys));
  const py = (v: number) => T + (1 - v / top) * (H - T - B);
  const { positions, runs } = useMemo(() => {
    const starts = [0];
    for (let i = 1; i < n; i++) {
      if (xs[i] > xs[i - 1] + 1) starts.push(i);
    }
    const plotWidth = W - L - R;
    const gapCount = starts.length - 1;
    const gapWidth = Math.min(26, plotWidth / (2 * Math.max(1, gapCount)));
    const yearWidth = n > 1 ? (plotWidth - gapCount * gapWidth) / (n - 1) : 0;
    const positions: number[] = [];
    const runs = starts.map((first, j) => {
      const last = (starts[j + 1] ?? n) - 1;
      let line = '';
      for (let i = first; i <= last; i++) {
        const x = L + i * yearWidth + j * gapWidth;
        positions.push(x);
        line += `${i === first ? 'M' : 'L'}${x.toFixed(1)} ${py(ys[i]).toFixed(1)}`;
      }
      const area = `${line}L${positions[last].toFixed(1)} ${py(0)}L${positions[first].toFixed(1)} ${py(0)}Z`;
      return { first, last, line, area };
    });
    return { positions, runs };
  }, [xs, ys, top, W]);
  const ref = useRef<SVGSVGElement>(null);
  const at = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const right = positions.findIndex((position) => position >= x);
    if (right <= 0) setHover(right < 0 ? n - 1 : 0);
    else setHover(x - positions[right - 1] < positions[right] - x ? right - 1 : right);
  };
  const i = hover >= 0 && hover < n ? hover : n - 1;
  const ticks = top % 2 === 0 || top >= 10 ? [0, top / 2, top] : [0, top];
  const xt = n > 2 && (runs.length === 1 || W >= 300) ? [0, Math.floor((n - 1) / 2), n - 1] : [0, n - 1];
  return (
    <div class="chart" ref={box}>
      <div class="chart-head"><span class="chart-title">{title}</span><span class="chart-read"><b>{num(ys[i])}</b>{per ? ' in' : ' ·'} Year {num(xs[i])}</span></div>
      <svg ref={ref} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} by year`} onPointerMove={at} onPointerDown={at} onPointerLeave={() => setHover(-1)}>
        {ticks.map((t) => (
          <>
            <line class="grid" x1={L} x2={W - R} y1={py(t)} y2={py(t)} />
            <text class="tick" x={L - 6} y={py(t) + 3.5} text-anchor="end">{num(t)}</text>
          </>
        ))}
        {xt.map((k, j) => <text class="tick" x={positions[k]} y={H - 5} text-anchor={j === 0 ? 'start' : j === xt.length - 1 ? 'end' : 'middle'}>{j === 0 ? `Year ${num(xs[k])}` : num(xs[k])}</text>)}
        {runs.map(({ first, last, line, area }) => first === last ? (
          first !== i && <circle key={first} class="dot" cx={positions[first]} cy={py(ys[first])} r="4" />
        ) : (
          <g key={first}><path class="area" d={area} /><path class="line" d={line} /></g>
        ))}
        {hover >= 0 && hover < n && <line class="cross" x1={positions[i]} x2={positions[i]} y1={T} y2={H - B} />}
        <circle class="dot" cx={positions[i]} cy={py(ys[i])} r="4" />
      </svg>
    </div>
  );
}

const SERIES: { title: string; get: (r: YearStats) => number; per?: boolean; short: string }[] = [
  { title: 'People alive', short: 'People', get: (r) => r.pop },
  { title: 'Settlements', short: 'Settlements', get: (r) => r.settlements },
  { title: 'People in the largest settlement', short: 'Largest', get: (r) => r.largest ?? 0 },
  { title: 'Settlements with a leader', short: 'Leaders', get: (r) => r.leaders ?? 0 },
  { title: 'Settlements that answer to another', short: 'Subjects', get: (r) => r.subjects ?? 0 },
  { title: 'People held captive', short: 'Captives', get: (r) => r.captives ?? 0 },
  { title: 'Ways of making things that someone alive knows', short: 'Ways of making', get: (r) => r.recipes },
  { title: 'People who know how to farm', short: 'Farmers', get: (r) => r.know[0] ?? 0 },
  { title: 'Believers', short: 'Believers', get: (r) => r.believers },
  { title: 'Killed by other people, each year', short: 'Killed', get: (r) => r.killed, per: true },
  { title: 'Died of hunger, each year', short: 'Starved', get: (r) => r.starved, per: true },
  { title: 'Wild grazing animals', short: 'Animals', get: (r) => r.animals },
];

export function History({ game, onClose }: { game: Game; onClose: () => void }) {
  const year = game.stats?.year ?? 0;
  useEffect(() => { game.askHistory(); }, [game, year]);
  const [hover, setHover] = useState(-1);
  const [table, setTable] = useState(false);
  const rows = game.history ?? [];
  const xs = useMemo(() => rows.map((r) => r.year), [rows]);
  const cols = useMemo(() => SERIES.map((s) => rows.map(s.get)), [rows]);
  const hasGaps = xs.some((year, i) => i > 0 && year > xs[i - 1] + 1);
  const stride = Math.max(1, Math.ceil(rows.length / 40));
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="panel modal wide" onClick={(e) => e.stopPropagation()}>
        <div class="panel-head">
          <span class="panel-title">The world so far</span>
          <label class="muted"><input type="checkbox" checked={table} onChange={(e) => setTable((e.target as HTMLInputElement).checked)} /> as numbers</label>
          <button class="x" onClick={onClose}>×</button>
        </div>
        <div class="muted small">
          History records completed simulation years. {hasGaps && (table ? 'The year numbers jump across projected eras. ' : 'Breaks in the charts mark projected eras and compress those gaps. ')}
          {!table && 'Each chart has its own scale. Point at a recorded year to read it across all charts.'}
        </div>
        {game.eraReport && <div class="muted small">Latest Era Jump · Year {num(game.eraReport.fromYear)} → Year {num(game.eraReport.toYear)}</div>}
        {rows.length < 2 && <div class="muted">Complete two simulation years to see the history here.</div>}
        {rows.length >= 2 && !table && (
          <div class="viz-root charts">
            {SERIES.map((s, k) => <Chart title={s.title} xs={xs} ys={cols[k]} hover={hover} setHover={setHover} per={s.per} />)}
          </div>
        )}
        {rows.length >= 2 && table && (
          <div class="table-wrap">
            <table class="nums">
              <thead><tr><th>Year</th>{SERIES.map((s) => <th>{s.short}</th>)}</tr></thead>
              <tbody>
                {rows.filter((_, i) => i % stride === stride - 1 || i === rows.length - 1).map((r) => <tr><td>{num(r.year)}</td>{SERIES.map((s) => <td>{num(s.get(r))}</td>)}</tr>)}
              </tbody>
            </table>
            {stride > 1 && <div class="muted small">Showing every {stride}th recorded year and the latest one.</div>}
          </div>
        )}
      </div>
    </div>
  );
}
