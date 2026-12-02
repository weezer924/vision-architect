export type NodeKind = 'resource' | 'module' | 'workspace' | 'boundary' | 'service';

export type ResourceNode = {
  /** Unique id. A Terraform address when reading a plan; "<workspace>::<address>" when reading files. */
  address: string;
  type: string;
  name: string;
  /** Defaults to 'resource'. */
  kind?: NodeKind;
  /** For a service card: its icon in the `aws-icons` package, as "<folder>/<name>". */
  icon?: string;
  /** For a service card: the line under its name (what kind it is, or how many it stands for). */
  caption?: string;
  /** For a service card: the nodes of the full graph it stands for. */
  of?: string[];
  /** For a module call: where the module comes from. */
  source?: string;
  /** For a module call, a workspace or a service card: the resources it stands for. */
  contents?: string[];
  /** Current values from state (sensitive values removed). Empty for resources not created yet. */
  attrs: Record<string, unknown>;
  /** Top-level attributes set to a literal in the configuration: the ones the canvas lets you edit. */
  editable: Record<string, string | number | boolean>;
  /** Address of the box this node is drawn inside: its VPC, or its workspace. */
  parent?: string;
};

/** `from` depends on `to`. `count` is set when one line stands for several links. */
export type Edge = { from: string; to: string; count?: number };

export type Graph = { nodes: ResourceNode[]; edges: Edge[] };

export type Intent =
  | { op: 'set_attribute'; address: string; attr: string; from: unknown; to: unknown }
  | { op: 'remove_resource'; address: string }
  | { op: 'add_resource'; type: string; name: string; connectTo: string[] }
  | { op: 'connect' | 'disconnect'; from: string; to: string };

export type RiskLevel = 'high' | 'medium' | 'low';
export type Action = 'create' | 'update' | 'delete' | 'replace';

/** Where a statement comes from, so a reader knows how far to trust it. */
export type Source = 'plan' | 'graph' | 'rule' | 'estimate';

export type Reason = { text: string; source: Source; doc?: string };

export type RiskItem = {
  address: string;
  action: Action;
  level: RiskLevel;
  reasons: Reason[];
  /** Attributes whose change changed this resource. */
  changedAttrs: string[];
  /** Attributes that force the replacement (plan `replace_paths`). */
  replaceCausedBy: string[];
  /** Resources that depend on this one, directly or indirectly. */
  affected: string[];
  monthlyCostDelta?: number;
};

export type RiskReport = {
  items: RiskItem[];
  totalMonthlyCostDelta: number;
  /** Created, deleted or replaced resources this tool has no price for. The total leaves them out. */
  unpriced: string[];
  /** Plain-language summary written by the model from `items`. Empty if not generated. */
  summary: string;
};

// The subset of `terraform show -json <planfile>` this tool reads.
export type PlanResource = {
  address: string;
  mode: string;
  type: string;
  name: string;
  values?: Record<string, unknown>;
  sensitive_values?: Record<string, unknown>;
  depends_on?: string[];
};
export type PlanChange = {
  address: string;
  mode: string;
  type: string;
  name: string;
  change: {
    actions: string[];
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    after_unknown?: Record<string, unknown>;
    replace_paths?: unknown[][];
  };
};
export type ModuleValues = { resources?: PlanResource[]; child_modules?: ModuleValues[] };
export type ModuleConfig = {
  /** `address` is relative to the module. */
  resources?: { address: string; mode: string; expressions?: Record<string, unknown>; depends_on?: string[] }[];
  module_calls?: Record<string, { expressions?: Record<string, unknown>; module?: ModuleConfig }>;
  outputs?: Record<string, { expression?: unknown }>;
};
export type PlanJson = {
  prior_state?: { values?: { root_module?: ModuleValues } };
  planned_values?: { root_module?: ModuleValues };
  resource_changes?: PlanChange[];
  configuration?: { root_module?: ModuleConfig };
};
