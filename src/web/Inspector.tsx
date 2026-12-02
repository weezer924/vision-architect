import type { Intent, ResourceNode } from '../core/types';

type Props = {
  node: ResourceNode;
  intents: Intent[];
  onSet: (attr: string, from: unknown, to: unknown) => void;
  onRemove: () => void;
  readOnly: boolean;
};

/** Edit the attributes that the configuration sets to a literal value. */
export function Inspector({ node, intents, onSet, onRemove, readOnly }: Props) {
  if (readOnly || node.kind === 'service' || node.kind === 'boundary') return <Details node={node} />;
  const pending = (attr: string) => intents.find((i) => i.op === 'set_attribute' && i.address === node.address && i.attr === attr) as Extract<Intent, { op: 'set_attribute' }> | undefined;
  const removed = intents.some((i) => i.op === 'remove_resource' && i.address === node.address);
  const entries = Object.entries(node.editable);

  return (
    <section className="panel">
      <h2>{node.address}</h2>
      {entries.length === 0 && <p className="muted">No literal attributes to edit here.</p>}
      {entries.map(([attr, original]) => {
        const value = pending(attr)?.to ?? original;
        const changed = pending(attr) !== undefined;
        return (
          <label key={attr} className={changed ? 'field changed' : 'field'}>
            <span>{attr}</span>
            {typeof original === 'boolean' ? (
              <input type="checkbox" checked={value === true} disabled={removed} onChange={(e) => onSet(attr, original, e.target.checked)} />
            ) : (
              <input
                type={typeof original === 'number' ? 'number' : 'text'}
                value={String(value)}
                disabled={removed}
                onChange={(e) => onSet(attr, original, typeof original === 'number' ? Number(e.target.value) : e.target.value)}
              />
            )}
          </label>
        );
      })}
      <button className="danger" onClick={onRemove} disabled={removed}>
        {removed ? 'Marked for removal' : 'Remove this resource'}
      </button>
    </section>
  );
}

/** What a node is and what it contains, with nothing to change. */
function Details({ node }: { node: ResourceNode }) {
  const title = node.kind === 'service' || node.kind === 'boundary' ? node.name : node.kind === 'workspace' ? `Workspace ${node.name}` : node.kind === 'module' ? `module.${node.name}` : `${node.type}.${node.name}`;
  const settings = Object.entries(node.attrs).filter(([, v]) => v !== null && v !== undefined);
  return (
    <section className="panel">
      <h2>{title}</h2>
      {node.source && (
        <p className="muted">
          From <code>{node.source}</code>
        </p>
      )}
      {node.contents && (
        <>
          <h3>Contains {node.contents.length} resources</h3>
          <ul className="contents">
            {node.contents.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </>
      )}
      {settings.length > 0 && (
        <>
          <h3>Settings</h3>
          {settings.map(([k, v]) => (
            <div key={k} className="field ro">
              <span>{k}</span>
              <code>{typeof v === 'string' ? v : JSON.stringify(v)}</code>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
