import { describe } from '../core/intent';
import type { Intent, RiskReport, Source } from '../core/types';

const SOURCE_LABEL: Record<Source, string> = { plan: 'plan', graph: 'graph', rule: 'rule', estimate: 'estimate' };
const money = (n: number) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toFixed(2)}`;

export type Review = { diff: string; agentNote: string; report: RiskReport };

type Props = {
  intents: Intent[];
  review?: Review;
  busy?: string;
  prUrl?: string;
  readOnly: boolean;
  onDrop: (index: number) => void;
  onGenerate: () => void;
  onOpenPr: () => void;
  onDiscard: () => void;
  onFocus: (address: string) => void;
};

export function ChangePanel({ intents, review, busy, prUrl, readOnly, onDrop, onGenerate, onOpenPr, onDiscard, onFocus }: Props) {
  return (
    <>
      <section className={readOnly ? 'panel off' : 'panel'}>
        <h2>Pending changes</h2>
        {readOnly && <p className="muted">Changes are turned off in read-only mode. Select anything on the diagram to see what it is.</p>}
        {!readOnly && intents.length === 0 && <p className="muted">Select a resource and change something, or drag between two resources to connect them.</p>}
        <ul className="intents">
          {intents.map((i, idx) => (
            <li key={idx}>
              <span>{describe(i)}</span>
              <button className="link" onClick={() => onDrop(idx)} disabled={!!busy} aria-label="Drop this change">
                ×
              </button>
            </li>
          ))}
        </ul>
        <button className="primary" onClick={onGenerate} disabled={readOnly || intents.length === 0 || !!busy}>
          {busy ?? 'Write Terraform and plan'}
        </button>
        {readOnly && (
          <button className="primary" disabled>
            Open pull request
          </button>
        )}
      </section>

      {review && (
        <section className="panel">
          <h2>What this change does</h2>
          {review.report.items.length === 0 && <p className="muted">The plan has no changes.</p>}
          {review.report.summary && (
            <div className="summary">
              <p>{review.report.summary}</p>
              <small>Summary written by Claude from the findings below. Levels come from rules, not from the model.</small>
            </div>
          )}
          {review.report.items.map((item) => (
            <article key={item.address} className={`risk risk-${item.level}`} onClick={() => onFocus(item.address)}>
              <header>
                <span className="chip">{item.level}</span>
                <code>{item.address}</code>
                <em>{item.action}</em>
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
          {review.report.items.length > 0 && (
            <p className="total">
              Estimated monthly cost change: <strong>{money(review.report.totalMonthlyCostDelta)}</strong> <span className="muted">(rough list prices)</span>
              {review.report.unpriced.length > 0 && <span className="muted unpriced">Not included, no price data: {review.report.unpriced.join(', ')}</span>}
            </p>
          )}

          <h3>Terraform diff</h3>
          <pre className="diff">
            {review.diff.split('\n').map((line, i) => (
              <div key={i} className={line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : undefined}>
                {line || ' '}
              </div>
            ))}
          </pre>
          {review.agentNote && <p className="muted note">Claude Code: {review.agentNote}</p>}

          <div className="actions">
            <button className="primary" onClick={onOpenPr} disabled={!!busy || review.report.items.length === 0}>
              Open pull request
            </button>
            <button onClick={onDiscard} disabled={!!busy}>
              Discard
            </button>
          </div>
        </section>
      )}

      {prUrl && (
        <section className="panel">
          <h2>Pull request opened</h2>
          <a href={prUrl} target="_blank" rel="noreferrer">
            {prUrl}
          </a>
          <p className="muted">Nothing is applied. A person reviews and merges it.</p>
        </section>
      )}
    </>
  );
}
