import { BaseEdge, Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow, useReactFlow, type Edge as FlowEdge, type EdgeProps, type Node as FlowNode, type NodeProps } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import type { Graph, RiskLevel } from '../core/types';
import { groupIds, layout, visibleEdges, type Layout, type Route } from './layout';

export type Mark = { level?: RiskLevel; affected?: boolean; pending?: boolean; removed?: boolean };

type ResourceData = { type: string; name: string; kind: string; detail?: string; icon?: string; mark: Mark };

const iconUrl = (icon?: string) => (icon ? `/api/icon/${icon}` : undefined);

function category(type: string): string {
  if (type === 'module') return 'module';
  if (type === 'workspace') return 'workspace';
  if (/^aws_(vpc|subnet|route|internet_gateway|nat_gateway|security_group)/.test(type)) return 'network';
  if (/^aws_(db_|rds_|s3_|dynamodb|efs|elasticache|sqs)/.test(type)) return 'data';
  if (/^aws_iam/.test(type)) return 'iam';
  return 'compute';
}

function ResourceNode({ data, selected }: NodeProps<FlowNode<ResourceData>>) {
  const { mark } = data;
  const cls = ['res', `cat-${category(data.type)}`, mark.level && `risk-${mark.level}`, mark.affected && 'affected', mark.removed && 'removed', selected && 'selected'].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      <Handle type="target" position={Position.Left} />
      <div className="res-type">{data.detail ?? data.type.replace(/^aws_/, '')}</div>
      <div className="res-name">{data.name}</div>
      {mark.pending && <span className="dot" title="Has pending edits" />}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/** One kind of service: its icon, what it is, and how many there are. */
function ServiceNode({ data, selected }: NodeProps<FlowNode<ResourceData>>) {
  const url = iconUrl(data.icon);
  const { mark } = data;
  const cls = ['svc', mark.level && `risk-${mark.level}`, mark.affected && 'affected', mark.removed && 'removed', selected && 'selected'].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      {mark.pending && <span className="dot" title="Has pending edits" />}
      <Handle type="target" position={Position.Right} />
      {url ? <img src={url} alt="" /> : <div className="svc-plain">{data.name.slice(0, 2)}</div>}
      <div className="svc-name">{data.name}</div>
      <div className="svc-count">{data.detail}</div>
      <Handle type="source" position={Position.Left} />
    </div>
  );
}

function GroupNode({ data }: NodeProps<FlowNode<ResourceData>>) {
  return (
    <div className={`group group-${data.kind} ${data.kind === 'boundary' ? `box-${data.type}` : ''}`}>
      <Handle type="target" position={Position.Right} />
      <span>
        {data.kind === 'boundary' ? data.name : `${data.kind === 'workspace' ? 'Workspace' : 'VPC'} · ${data.name}`}
      </span>
      <Handle type="source" position={Position.Left} />
    </div>
  );
}

function detail(n: { kind?: string; type: string; source?: string; contents?: string[]; caption?: string }): string | undefined {
  const count = n.contents?.length ?? 0;
  if (n.kind === 'module') return `module · ${count} resource${count === 1 ? '' : 's'}`;
  if (n.kind === 'workspace') return `workspace · ${count} resource${count === 1 ? '' : 's'}`;
  if (n.kind === 'service') return n.caption;
  return undefined;
}

/** A link drawn along the route the layout gave it. */
function RoutedEdge({ data, markerEnd, label }: EdgeProps<FlowEdge<Route>>) {
  return <BaseEdge path={data!.path} markerEnd={markerEnd} label={label} labelX={data!.labelX} labelY={data!.labelY} />;
}
const edgeTypes = { routed: RoutedEdge };

const nodeTypes = { resource: ResourceNode, group: GroupNode, service: ServiceNode };

type Props = {
  graph: Graph;
  marks: Record<string, Mark>;
  selected?: string;
  onSelect: (address?: string) => void;
  onConnect: (from: string, to: string) => void;
  onDisconnect: (from: string, to: string) => void;
  readOnly: boolean;
  /** Any value that changes when the space for the diagram changes. */
  refit?: unknown;
};

export function Canvas({ graph, marks, selected, onSelect, onConnect, onDisconnect, readOnly, refit }: Props) {
  const [{ placed, routes }, setLaid] = useState<Layout>({ placed: [], routes: {} });
  /** The node under the pointer: its links are drawn over the rest, which fade back. */
  const [hovered, setHovered] = useState<string>();
  const flow = useReactFlow();
  // Re-run layout only when the set of resources or links changes, not on every re-render.
  const shape = useMemo(() => JSON.stringify([graph.nodes.map((n) => [n.address, n.parent]), graph.edges]), [graph]);
  useEffect(() => {
    let live = true;
    layout(graph).then((l) => live && setLaid(l));
    return () => {
      live = false;
    };
  }, [shape]);

  // The viewport was fitted to the previous set of nodes: fit again once the new ones are drawn.
  useEffect(() => {
    // Twice: a large diagram may not be drawn yet the first time, and then there is nothing to fit to.
    const timers = [150, 700].map((ms) => setTimeout(() => void flow.fitView({ padding: 0.08, duration: 200 }), ms));
    return () => timers.forEach(clearTimeout);
  }, [placed, refit]);

  const byAddress = useMemo(() => new Map(graph.nodes.map((n) => [n.address, n])), [graph]);

  const nodes: FlowNode<ResourceData>[] = placed
    .filter((p) => byAddress.has(p.id))
    .sort((a, b) => Number(b.isGroup) - Number(a.isGroup)) // parents before children
    .map((p) => {
      const n = byAddress.get(p.id)!;
      return {
        id: p.id,
        type: p.isGroup ? 'group' : n.kind === 'service' ? 'service' : 'resource',
        position: { x: p.x, y: p.y },
        parentId: p.parent,
        extent: p.parent ? ('parent' as const) : undefined,
        // Fixed size, so a box that keeps its id but changes size is not drawn or fitted at its old one.
        width: p.width,
        height: p.height,
        data: { type: n.kind === 'boundary' ? n.address.split(':')[1] : n.type, name: n.name, kind: n.kind ?? 'resource', detail: detail(n), icon: n.icon, mark: marks[p.id] ?? {} },
        selected: selected === p.id,
        // A routed link does not follow a node that is moved.
        draggable: !p.isGroup && n.kind !== 'service',
      };
    });

  const groups = useMemo(() => groupIds(graph), [graph]);
  // A box lights nothing: the pointer is over one most of the time it is over the diagram.
  const focus = [hovered, selected].find((a) => a && !groups.has(a));
  const edges: FlowEdge[] = visibleEdges(graph).map((e) => {
    const hot = marks[e.to]?.level === 'high' || marks[e.to]?.level === 'medium';
    const id = `${e.from}->${e.to}`;
    const touches = !!focus && (e.from === focus || e.to === focus);
    const cls = [
      hot ? 'edge-hot' : groups.has(e.to) || groups.has(e.from) || e.to.startsWith('workspace:') ? 'edge-cross' : undefined,
      focus && (touches ? 'edge-lit' : 'edge-dim'),
    ];
    return {
      id,
      type: routes[id] ? 'routed' : 'smoothstep',
      data: routes[id],
      source: e.from,
      target: e.to,
      markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: touches ? 'var(--ink)' : hot ? 'var(--medium)' : '#9aa29e' },
      label: e.count && e.count > 1 ? String(e.count) : undefined,
      className: cls.filter(Boolean).join(' ') || undefined,
      zIndex: touches ? 1 : 0,
      animated: hot,
    };
  });

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      minZoom={0.2}
      onNodeClick={(_, n) => onSelect(n.id)}
      onNodeMouseEnter={(_, n) => setHovered(n.id)}
      onNodeMouseLeave={() => setHovered(undefined)}
      onPaneClick={() => onSelect(undefined)}
      nodesConnectable={!readOnly}
      edgesFocusable={!readOnly}
      deleteKeyCode={readOnly ? null : 'Backspace'}
      onConnect={(c) => c.source && c.target && onConnect(c.source, c.target)}
      onEdgesDelete={(deleted) => deleted.forEach((e) => onDisconnect(e.source, e.target))}
      proOptions={{ hideAttribution: false }}
    >
      {/* Drafting film: a fine grid, every fifth line heavier. */}
      <Background id="minor" variant={BackgroundVariant.Lines} gap={16} lineWidth={0.5} color="var(--paper-grid)" />
      <Background id="major" variant={BackgroundVariant.Lines} gap={80} lineWidth={0.75} color="var(--paper-grid-major)" />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
