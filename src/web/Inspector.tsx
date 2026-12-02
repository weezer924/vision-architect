import type { Intent, ResourceNode } from '../core/types';

type Props = {
  node: ResourceNode;
  intents: Intent[];
  onSet: (attr: string, from: unknown, to: unknown) => void;
  onRemove: () => void;
};

/** Edit the attributes that the configuration sets to a literal value. */
export function Inspector({ node, intents, onSet, onRemove }: Props) {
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
