import type { Intent, ResourceNode } from '../core/types';

type Props = {
  node: ResourceNode;
  intents: Intent[];
  onSet: (attr: string, from: unknown, to: unknown) => void;
  onRemove: () => void;
  readOnly: boolean;
};

const KIND: Record<string, string> = { module: 'Module', workspace: 'Workspace', service: 'Service', boundary: 'Boundary', resource: 'Resource' };

/** Nothing selected: say what selecting does. */
export function NoSelection({ readOnly }: { readOnly: boolean }) {
  return (
    <section className="sec">
      <div className="sec-head">
        <h2>Selection</h2>
      </div>
      <p className="empty-hint">
        {readOnly
          ? 'Select anything on the diagram to see what it is and how it is set.'
          : 'Select a resource on the diagram to edit its settings. Drag from one resource’s handle to another to connect them.'}
      </p>
    </section>
  );
}

/** Edit the attributes that the configuration sets to a literal value. */
export function Inspector({ node, intents, onSet, onRemove, readOnly }: Props) {
  if (readOnly || node.kind === 'service' || node.kind === 'boundary') return <Details node={node} />;
  const pending = (attr: string) => intents.find((i) => i.op === 'set_attribute' && i.address === node.address && i.attr === attr) as Extract<Intent, { op: 'set_attribute' }> | undefined;
  const removed = intents.some((i) => i.op === 'remove_resource' && i.address === node.address);
  const entries = Object.entries(node.editable);

  return (
    <section className="sec">
      <h2 className="addr">{node.address}</h2>
      <p className="kind">
        {KIND[node.kind ?? 'resource']}
        {removed && ', marked for removal'}
      </p>
      {entries.length === 0 ? (
        <p className="muted">No literal attributes to edit here.</p>
      ) : (
        <div className="props">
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
                    spellCheck={false}
                    onChange={(e) => onSet(attr, original, typeof original === 'number' ? Number(e.target.value) : e.target.value)}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
      <button className="danger remove" onClick={onRemove} disabled={removed}>
        {removed ? 'Marked for removal' : 'Remove this resource'}
      </button>
    </section>
  );
}

/** What a node is and what it contains, with nothing to change. */
function Details({ node }: { node: ResourceNode }) {
  const title = node.kind === 'service' || node.kind === 'boundary' ? node.name : node.kind === 'workspace' ? node.name : node.kind === 'module' ? `module.${node.name}` : `${node.type}.${node.name}`;
  const settings = Object.entries(node.attrs).filter(([, v]) => v !== null && v !== undefined);
  return (
    <section className="sec">
      <h2 className="addr">{title}</h2>
      <p className="kind">
        {KIND[node.kind ?? 'resource']}
        {node.source && (
          <>
            {' '}from <code>{node.source}</code>
          </>
        )}
      </p>
      {node.contents && (
        <>
          <h3>Contains {node.contents.length} resource{node.contents.length === 1 ? '' : 's'}</h3>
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
          <div className="props">
            {settings.map(([k, v]) => (
              <div key={k} className="field ro">
                <span>{k}</span>
                <code>{typeof v === 'string' ? v : JSON.stringify(v)}</code>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
