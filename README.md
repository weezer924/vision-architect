# vision-architect - Change Terraform on a diagram, and see the consequences first

[![tests](https://github.com/weezer924/vision-architect/actions/workflows/ci.yml/badge.svg)](https://github.com/weezer924/vision-architect/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![built for Claude Code](https://img.shields.io/badge/built%20for-Claude%20Code-d97757)
![needs Node 22+](https://img.shields.io/badge/node-22%2B-339933)
![needs Terraform 1.5+](https://img.shields.io/badge/terraform-1.5%2B-7b42bc)

![Turning on encryption for the orders database: the diagram turns red and the report says the database is deleted and created again](docs/demo.gif)

The wait for Claude Code and `terraform plan`, about a minute, is cut from the recording.

## Install

Needs Node 22+, Terraform 1.5+ and the [Claude Code](https://claude.com/claude-code) CLI, signed in.
Opening pull requests also needs the GitHub CLI, `gh`, signed in.

```bash
git clone https://github.com/weezer924/vision-architect.git
cd vision-architect
npm install
terraform -chdir=examples/store init
npm run dev:example
```

Open http://localhost:5173. The example needs no AWS account.

## In a nutshell

Turning on encryption for a database sounds like a safe change. In Terraform it is one line:

```diff
 resource "aws_rds_cluster" "orders" {
-  storage_encrypted = false
+  storage_encrypted = true
 }
```

On an existing Aurora cluster that line means the database is deleted and created again. The plan
says so, but it is easy to read past.

Now make the same change in vision-architect: switch to **Architecture**, select the `orders` Aurora
cluster, tick `storage_encrypted`, press **Write Terraform and plan**. The cluster turns red, the
service that uses it is outlined, and the report says in plain words that the data is deleted and
that no snapshot is taken first.

The tool does five things:

1. **Read** — the Terraform in a directory is drawn as a diagram.
2. **Change** — edit an attribute, remove or add a resource, or connect two resources, on the diagram.
3. **Write** — Claude Code turns those edits into a Terraform diff.
4. **Explain** — `terraform plan` runs, and the result becomes a risk report: what is destroyed or
   rebuilt, what depends on it, roughly what it costs.
5. **Gate** — the change becomes a pull request with the report as its body. A person merges.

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

## What it runs on your machine

- `terraform plan`, in the directory you point it at. Never `terraform apply`.
- `claude -p`, your own Claude Code, twice per change: once to edit the Terraform, with only the
  file tools (Read, Edit, Write, Glob, Grep), and once to write the summary, with no tools.
- `git`, to put the change on a new branch named `canvas/<time>`. It refuses to start if the
  directory has uncommitted changes. **Discard** deletes the branch.
- `git push` and `gh pr create`, only when you press **Open pull request**. The pull request is
  opened in the repository your `origin` remote points at.

Claude Code is started without your user-level settings, so that your own plugins and hooks do not
change the result. If your sign-in is configured there, for example a Bedrock or Vertex setup, the
call will fail.

## Use it on your own Terraform

```bash
TF_DIR=/path/to/terraform npm run dev
```

It runs `terraform plan` with whatever credentials your shell has.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TF_DIR` | `.` | The Terraform directory. |
| `TF_PLAN_ARGS` | none | Extra arguments for `terraform plan`, for example `-refresh=false`. |
| `READ_ONLY` | off | `1` turns on [read-only mode](#read-only-mode). |
| `CLAUDE_EDIT_MODEL` | `sonnet` | The model that edits the Terraform. |
| `CLAUDE_SUMMARY_MODEL` | `haiku` | The model that writes the summary. |
| `API_PORT` | `8787` | The port of the local API server. |

## Read-only mode

To show an architecture to people who should not be able to change it:

```bash
READ_ONLY=1 TF_DIR=/path/to/terraform npm run dev
```

The server reads `.tf` files and does nothing else: no command runs, no model is called, nothing is
written, and it needs no credentials. See [docs/read-only.md](docs/read-only.md) for what the two
views show and what they leave out.

## The example

`examples/store` is an online shop made of five services on ECS Fargate behind a load balancer, each
with a store of a different kind: catalog on Aurora MySQL, orders on Aurora PostgreSQL with an SQS
queue, carts on DynamoDB, checkout on Redis. The services are one module called five times. The
design follows AWS's [retail store sample app](https://github.com/aws-containers/retail-store-sample-app)
(MIT-0); the Terraform here is written for this repository and does not use registry modules.

Its state was produced by applying it to [moto](https://github.com/getmoto/moto), an AWS emulator,
so every id in it is fake. That committed state is why the example runs offline:
`terraform plan -refresh=false` with dummy credentials.

## Development

```bash
npm test
```

```bash
npm run typecheck
```

`scripts/make-fixtures.sh` rebuilds the example's state and the test fixtures; it needs `uv` to run moto.

## License

[MIT](LICENSE). The icons in the diagram come from the
[`aws-icons`](https://www.npmjs.com/package/aws-icons) package at run time and are not copied into
this repository.

Built for Claude Code. Not affiliated with Anthropic, HashiCorp or AWS.
