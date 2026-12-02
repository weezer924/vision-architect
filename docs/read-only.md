# Read-only mode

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
  [`src/core/architecture.ts`](../src/core/architecture.ts); icons come from the [`aws-icons`](https://www.npmjs.com/package/aws-icons)
  package and are not copied into this repository.
- **Terraform structure** follows how the code is organised: workspaces, module calls, resources.

The **Workspaces** menu hides and shows workspaces, for example to leave out a development
environment. A hidden workspace disappears together with every link to it, and the header says how
many are hidden. The choice is kept in the browser, per directory; nothing is written to disk.

It shows what is declared, not what is deployed: variables are not evaluated, `count` and `for_each`
are not expanded, and literal values under secret-looking names are hidden.
