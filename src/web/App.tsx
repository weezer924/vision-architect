import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import type { Graph, Intent } from '../core/types';
import { focusOn, overview, workspaces } from '../core/view';
import { api } from './api';
import { Canvas, type Mark } from './Canvas';
import { ChangePanel, type Review } from './ChangePanel';
import { Inspector } from './Inspector';

const PALETTE = ['aws_elasticache_cluster', 'aws_sqs_queue', 'aws_s3_bucket', 'aws_nat_gateway', 'aws_cloudwatch_log_group'];

export function App() {
  const [graph, setGraph] = useState<Graph>();
  const [dir, setDir] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  /** Read-only mode shows all workspaces first; this is the one opened up, if any. */
  const [focus, setFocus] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [intents, setIntents] = useState<Intent[]>([]);
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [prUrl, setPrUrl] = useState<string>();
  const [newType, setNewType] = useState(PALETTE[0]);
  const [newName, setNewName] = useState('');

  const load = () =>
    api
      .graph()
      .then((r) => {
        setGraph(r.graph);
        setDir(r.dir);
        setReadOnly(r.readOnly);
      })
      .catch((e) => setError(e.message));
  useEffect(() => void load(), []);

  const guard = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const setAttr = (address: string, attr: string, from: unknown, to: unknown) =>
    setIntents((list) => {
      const rest = list.filter((i) => !(i.op === 'set_attribute' && i.address === address && i.attr === attr));
      return to === from ? rest : [...rest, { op: 'set_attribute', address, attr, from, to }];
    });
  const add = (intent: Intent) => setIntents((list) => [...list, intent]);

  const generate = () =>
    guard('Claude Code is editing Terraform…', async () => {
      const applied = await api.applyIntent(intents);
      setBusy('Running terraform plan…');
      const planned = await api.plan();
      setIntents([]);
      setGraph(planned.graph);
      setReview({ diff: applied.diff, agentNote: applied.agentNote, report: planned.report });
    });

  const openPr = () =>
    guard('Opening pull request…', async () => {
      const { url } = await api.openPr();
      setPrUrl(url);
      setReview(undefined);
      await load();
    });

  const discard = () =>
    guard('Discarding…', async () => {
      await api.discard();
      setReview(undefined);
      setIntents([]);
      await load();
    });

  const marks = useMemo(() => {
    const m: Record<string, Mark> = {};
    const at = (a: string) => (m[a] ??= {});
    for (const i of intents) {
      if (i.op === 'set_attribute') at(i.address).pending = true;
      if (i.op === 'remove_resource') at(i.address).removed = true;
      if (i.op === 'connect' || i.op === 'disconnect') at(i.from).pending = true;
    }
    for (const item of review?.report.items ?? []) {
      at(item.address).level = item.level;
      if (item.level !== 'low') for (const a of item.affected) at(a).affected = true;
    }
    return m;
  }, [intents, review]);

  const node = graph?.nodes.find((n) => n.address === selected);

  const all = useMemo(() => (graph ? workspaces(graph) : []), [graph]);
  const opened = all.length === 1 ? all[0].address : focus;
  const shown = useMemo(() => {
    if (!graph || all.length === 0) return graph;
    return opened ? focusOn(graph, opened) : overview(graph);
  }, [graph, all, opened]);
  const select = (address?: string) => {
    setSelected(address);
    // Clicking a closed workspace opens it.
    if (address?.startsWith('workspace:') && address !== opened && all.length > 1) setFocus(address);
  };

  return (
    <div className="app">
      <header className="top">
        <strong>vision-architect</strong>
        <span className="muted">{dir}</span>
        {all.length > 1 && (
          <nav className="crumbs">
            <button className="link" disabled={!opened} onClick={() => { setFocus(undefined); setSelected(undefined); }}>
              All workspaces
            </button>
            {opened && <span> / {all.find((w) => w.address === opened)?.name}</span>}
          </nav>
        )}
        {readOnly ? (
          <span className="readonly" title="This server only reads Terraform files. It runs no commands, calls no model and changes nothing.">
            Read-only
          </span>
        ) : (
          <span className="legend">
            <i className="sw risk-high" /> destroys data or leaves dependents broken
            <i className="sw risk-medium" /> interrupts service
            <i className="sw affected" /> depends on a risky change
          </span>
        )}
      </header>
      <main>
        <div className="canvas">
          {shown ? (
            <ReactFlowProvider>
              <Canvas
                graph={shown}
                marks={marks}
                selected={selected}
                onSelect={select}
                onConnect={(from, to) => add({ op: 'connect', from, to })}
                onDisconnect={(from, to) => add({ op: 'disconnect', from, to })}
                readOnly={readOnly}
              />
            </ReactFlowProvider>
          ) : (
            <p className="muted pad">{error ? '' : 'Reading the architecture…'}</p>
          )}
        </div>
        <aside>
          {error && (
            <section className="panel error">
              <h2>Something went wrong</h2>
              <pre>{error}</pre>
            </section>
          )}
          {node && (
            <Inspector
              node={node}
              intents={intents}
              onSet={(attr, from, to) => setAttr(node.address, attr, from, to)}
              onRemove={() => add({ op: 'remove_resource', address: node.address })}
              readOnly={readOnly}
            />
          )}
          <ChangePanel
            intents={intents}
            review={review}
            busy={busy}
            prUrl={prUrl}
            readOnly={readOnly}
            onDrop={(idx) => setIntents((list) => list.filter((_, i) => i !== idx))}
            onGenerate={generate}
            onOpenPr={openPr}
            onDiscard={discard}
            onFocus={setSelected}
          />
          <section className={readOnly ? 'panel off' : 'panel'}>
            <h2>Add a resource</h2>
            <div className="addrow">
              <select disabled={readOnly} value={newType} onChange={(e) => setNewType(e.target.value)} aria-label="Resource type">
                {PALETTE.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <input disabled={readOnly} placeholder="name" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Resource name" />
            </div>
            <button
              disabled={readOnly || !/^[a-z][a-z0-9_]*$/.test(newName)}
              onClick={() => {
                add({ op: 'add_resource', type: newType, name: newName, connectTo: selected ? [selected] : [] });
                setNewName('');
              }}
            >
              Add{selected ? `, connected to ${selected}` : ''}
            </button>
          </section>
        </aside>
      </main>
    </div>
  );
}
