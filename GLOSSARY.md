# Glossary

**Canvas**: the diagram where a person looks at the infrastructure and makes edits.

**Intent**: one edit made on the canvas: set an attribute, remove a resource, add a resource, connect or disconnect two resources. Intents say what the person wants, not how the Terraform changes.

**Change session**: one change in progress, from the first Intent until it becomes a pull request or is thrown away. There is at most one at a time.

**Risk report**: the assessment of a change's plan: which resources are destroyed, rebuilt or interrupted, who depends on them, and the cost change. It becomes the body of the pull request.

**Workspace**: a directory of Terraform with its own state, drawn as one box on the canvas.
