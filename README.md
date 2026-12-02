# vision-architect

[![tests](https://github.com/weezer924/vision-architect/actions/workflows/ci.yml/badge.svg)](https://github.com/weezer924/vision-architect/actions/workflows/ci.yml)
![license: MIT](https://img.shields.io/badge/license-MIT-blue)
![built for Claude Code](https://img.shields.io/badge/built%20for-Claude%20Code-d97757)
![needs Node 22+](https://img.shields.io/badge/node-22%2B-339933)
![needs Terraform 1.5+](https://img.shields.io/badge/terraform-1.5%2B-7b42bc)

Change your infrastructure on a diagram, and see what the change will do before anyone approves it.

![Turning on encryption for the orders database: the diagram turns red and the report says the database is deleted and created again](docs/demo.gif)

The wait for Claude Code and `terraform plan`, about a minute, is cut from the recording.

Claude Code can read everything in an AWS account, but it describes a system in words, and a person
has to assemble the picture. And in infrastructure there are no small mistakes: removing one resource
can take down the ones that depend on it. This tool puts the two together:

1. **Read** — the Terraform in a directory is drawn as a graph, one node per resource.
2. **Change** — edit an attribute, remove or add a resource, or connect two resources, on the graph.
3. **Write** — Claude Code turns those edits into a Terraform diff. It can read and edit `.tf` files and nothing else.
4. **Explain** — `terraform plan` runs, and the result is turned into a risk report: what is destroyed
   or rebuilt, what stops working, what depends on it, roughly what it costs. Risky resources turn red on the graph.
5. **Gate** — the change becomes a pull request with the report as its body. Nothing is applied. A person merges.

## What you can trust

Every line of the report says where it comes from.

| Source | Covers | Checked how |
| --- | --- | --- |
| `plan` | create / update / delete / replace, and the attribute that forces a replacement | Read from `terraform plan`. |
| `graph` | which resources depend on a changed one | Read from the configuration's references. |
| `rule` | outages, data loss | A table of what AWS documentation says, with a link. Not tested against real infrastructure. |
| `estimate` | monthly cost change | Approximate list prices typed in by hand. Not a bill. |

Risk levels come from `plan`, `graph` and `rule`. The model only rewrites the findings as a summary.

The report explains a plan. It does not predict an apply: a plan cannot see quota limits, name
clashes, or drift. One example from this repository's tests: removing a security group that a database
still uses plans cleanly and would fail on apply. The graph catches that one; it will not catch them all.

## Try it

Needs Node 22+, Terraform 1.5+, and the Claude Code CLI signed in. `gh` is needed to open pull requests.

```bash
npm install
```

```bash
terraform -chdir=examples/store init
```

```bash
npm run dev:example
```

Open http://localhost:5173. The example needs no AWS account: its state file is committed, and
`terraform plan -refresh=false` runs offline with dummy credentials.

Then: switch to **Architecture**, select the `orders` Aurora cluster, tick `storage_encrypted`, press
**Write Terraform and plan**.

To use your own Terraform, set `TF_DIR` and run `npm run dev` with your usual credentials.

## Read-only mode

To show an architecture to people who should not be able to change it:

```bash
READ_ONLY=1 TF_DIR=/path/to/terraform npm run dev
```

In this mode the server reads `.tf` files and does nothing else: no `terraform`, `git`, `gh` or
`claude` command runs, no model is called, nothing is written, and every changing request is refused.
It needs no credentials. Each directory with a backend block is drawn as one workspace, a module call
is one node listing the resources inside it, and `terraform_remote_state` references link workspaces.

The diagram has two views, switched in the header:

- **Architecture** opens modules up, leaves out supporting resources (roles, rules, log groups) and
  merges the rest into one icon per kind of service, drawn inside its boundary: outside AWS, AWS
  Cloud, VPC. A service is placed in the VPC box because of its type (an ECS service runs in a VPC,
  an S3 bucket does not), not because its subnets were traced. With several workspaces each one is
  its own box, links inside a box go around the icons, and a link that leaves a workspace is drawn
  between the boxes with a count. The table of types is in
  `src/core/architecture.ts`; icons come from the [`aws-icons`](https://www.npmjs.com/package/aws-icons)
  package and are not copied into this repository.
- **Terraform structure** follows how the code is organised: workspaces, module calls, resources.

The **Workspaces** menu hides and shows workspaces, for example to leave out a development
environment. A hidden workspace disappears together with every link to it, and the header says how
many are hidden. The choice is kept in the browser, per directory; nothing is written to disk.

It shows what is declared, not what is deployed: variables are not evaluated, `count` and `for_each`
are not expanded, and literal values under secret-looking names are hidden.

## The example

`examples/store` is an online shop made of five services on ECS Fargate behind a load balancer, each
with a store of a different kind: catalog on Aurora MySQL, orders on Aurora PostgreSQL with an SQS
queue, carts on DynamoDB, checkout on Redis. The services are one module called five times. The
design follows AWS's [retail store sample app](https://github.com/aws-containers/retail-store-sample-app)
(MIT-0); the Terraform here is written for this repository and does not use registry modules.

Its state was produced by applying it to [moto](https://github.com/getmoto/moto), an AWS emulator,
so every id in it is fake. `scripts/make-fixtures.sh` rebuilds the state and the test fixtures.

## Tests

```bash
npm test
```

## License

MIT
