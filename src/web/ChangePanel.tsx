import { useState } from 'react';
import { describe } from '../core/intent';
import type { Action, Intent, RiskReport, Source } from '../core/types';

const SOURCE_LABEL: Record<Source, string> = { plan: 'plan', graph: 'graph', rule: 'rule', estimate: 'estimate' };
const money = (n: number) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toFixed(2)}`;
const LEVEL_LABEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;

/** The marks `terraform plan` uses, so a pending edit reads like the plan it will become. */
const GLYPH: Record<Intent['op'], [string, string]> = {
  add_resource: ['+', 'g-add'],
  set_attribute: ['~', 'g-set'],
  remove_resource: ['-', 'g-remove'],
  connect: ['~', 'g-connect'],
  disconnect: ['~', 'g-disconnect'],
};
const ACTION_GLYPH: Record<Action, string> = { create: '+', update: '~', delete: '-', replace: '-/+' };

const PALETTE = ['aws_elasticache_cluster', 'aws_sqs_queue', 'aws_s3_bucket', 'aws_nat_gateway', 'aws_cloudwatch_log_group'];

export type Review = { diff: string; agentNote: string; report: RiskReport };

/** 1 edit, 2 review the plan, 3 open the pull request; 4 when the pull request is open. */
export type Stage = 1 | 2 | 3 | 4;

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function Steps({ stage, working }: { stage: Stage; working: boolean }) {
  const names = ['Edit', 'Review plan', 'Open PR'];
  return (
    <ol className="steps" aria-label="Progress">
      {names.map((name, i) => {
        const n = i + 1;
        const cls = n < stage ? 'done' : n === stage ? `now${working ? ' working' : ''}` : '';
        return (
          <li key={name} className={cls} aria-current={n === stage ? 'step' : undefined}>
            {name}
          </li>
        );
      })}
    </ol>
  );
}

type ChangeSetProps = {
  intents: Intent[];
  busy?: string;
  readOnly: boolean;
  /** A real resource a new one can be connected to: the selected one, if any. */
  target?: string;
  onDrop: (index: number) => void;
  onAdd: (intent: Intent) => void;
};

export function ChangeSet({ intents, busy, readOnly, target, onDrop, onAdd }: ChangeSetProps) {
  const [type, setType] = useState(PALETTE[0]);
  const [name, setName] = useState('');
  const valid = /^[a-z][a-z0-9_]*$/.test(name);

  if (readOnly) {
    return (
      <section className="sec">
        <div className="sec-head">
          <h2>Changes</h2>
        </div>
        <p className="muted">Changes are off in read-only mode. Select anything on the diagram to see what it is.</p>
      </section>
    );
  }

  const add = () => {
    onAdd({ op: 'add_resource', type, name, connectTo: target ? [target] : [] });
    setName('');
  };

  return (
    <section className="sec">
      <div className="sec-head">
        <h2>Pending changes</h2>
        {intents.length > 0 && <span className="muted">{intents.length}</span>}
      </div>
      {intents.length === 0 ? (
        <p className="empty-ledger">Select a resource and change a setting, drag between two resources to connect them, or add one below.</p>
      ) : (
        <ul className="ledger">
          {intents.map((i, idx) => {
            const [glyph, cls] = GLYPH[i.op];
            return (
              <li key={idx}>
                <span className={`glyph ${cls}`} aria-hidden>
                  {glyph}
                </span>
                <span className="text">{describe(i)}</span>
                <button className="quiet" onClick={() => onDrop(idx)} disabled={!!busy} aria-label="Drop this change" title="Drop this change">
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="adder"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) add();
        }}
      >
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Resource type">
          {PALETTE.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <input placeholder="name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Resource name" spellCheck={false} />
        <button type="submit" disabled={!valid || !!busy}>
          Add
        </button>
      </form>
      <p className="adder-hint">
        {name && !valid
          ? 'Use lowercase letters, digits and underscores, starting with a letter.'
          : target
            ? <>Connects to <code>{target}</code></>
            : 'Select a resource first to connect the new one to it.'}
      </p>
    </section>
  );
}

export function ReviewSection({ review, onFocus }: { review: Review; onFocus: (address: string) => void }) {
  const { report } = review;
  return (
    <section className="sec">
      <div className="sec-head">
        <h2>What this change does</h2>
      </div>
      {report.items.length === 0 && <p className="muted">The plan has no changes.</p>}
      {report.summary && (
        <div className="summary">
          <p>{report.summary}</p>
          <small>Summary written by Claude from the findings below. Levels come from rules, not from the model.</small>
        </div>
      )}
      {report.items.map((item) => (
        <article key={item.address} className={`risk risk-${item.level}`} onClick={() => onFocus(item.address)}>
          <header>
            <span className="level">{LEVEL_LABEL[item.level]}</span>
            <code>{item.address}</code>
            <em>
              <code>{ACTION_GLYPH[item.action]}</code> {item.action}
            </em>
          </header>
          <ul>
            {item.reasons.map((r, i) => (
              <li key={i}>
                <span className={`src src-${r.source}`}>{SOURCE_LABEL[r.source]}</span>
                {r.text.replace(/`/g, '')}{' '}
                {r.doc && (
                  <a href={r.doc} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    AWS docs
                  </a>
                )}
              </li>
            ))}
          </ul>
        </article>
      ))}
      {report.items.length > 0 && (
        <div className="cost">
          <span>
            Estimated monthly cost change <span className="muted">(rough list prices)</span>
            {report.unpriced.length > 0 && <span className="unpriced">Not included, no price data: {report.unpriced.join(', ')}</span>}
          </span>
          <strong>{money(report.totalMonthlyCostDelta)}</strong>
        </div>
      )}

      <h3>Terraform diff</h3>
      <pre className="diff">
        {review.diff.split('\n').map((line, i) => (
          <div
            key={i}
            className={
              line.startsWith('@@') ? 'hunk' : line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : undefined
            }
          >
            {line || ' '}
          </div>
        ))}
      </pre>
      {review.agentNote && <p className="agent-note">Claude Code: {review.agentNote}</p>}
    </section>
  );
}

export function PrOpened({ url }: { url: string }) {
  return (
    <section className="sec">
      <div className="sec-head">
        <h2>Pull request opened</h2>
      </div>
      <div className="done-note">
        <a href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
        <p className="muted">Nothing is applied. A person reviews and merges it.</p>
      </div>
    </section>
  );
}

type FooterProps = {
  intents: Intent[];
  review?: Review;
  busy?: string;
  readOnly: boolean;
  onGenerate: () => void;
  onOpenPr: () => void;
  onDiscard: () => void;
};

/** The next thing to do, kept in reach however long the sheet above it gets. */
export function Footer({ intents, review, busy, readOnly, onGenerate, onOpenPr, onDiscard }: FooterProps) {
  if (readOnly) {
    return (
      <footer className="aside-foot">
        <small>This server only reads Terraform files. It runs no commands, calls no model and changes nothing.</small>
      </footer>
    );
  }
  const label = (text: string) =>
    busy ? (
      <>
        <span className="spinner" aria-hidden />
        {busy}
      </>
    ) : (
      text
    );

  if (review) {
    return (
      <footer className="aside-foot">
        <div className="row">
          <button className="primary" onClick={onOpenPr} disabled={!!busy || review.report.items.length === 0}>
            {label('Open pull request')}
          </button>
          <button onClick={onDiscard} disabled={!!busy}>
            Discard
          </button>
        </div>
        <small>Opens a PR with this report as its description. Discard deletes the branch.</small>
      </footer>
    );
  }
  return (
    <footer className="aside-foot" aria-live="polite">
      <button className="primary" onClick={onGenerate} disabled={intents.length === 0 || !!busy}>
        {busy ? (
          label('')
        ) : (
          <>
            Write Terraform and plan <kbd>{isMac ? '⌘ ↵' : 'Ctrl ↵'}</kbd>
          </>
        )}
      </button>
      <small>Claude Code edits the .tf files on a new branch, then terraform plan runs. Nothing is applied.</small>
    </footer>
  );
}
