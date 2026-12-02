#!/usr/bin/env bash
# Rebuild the example's state file and the plan fixtures used by the tests.
# The state comes from applying the example to moto, a local AWS emulator: no AWS account is touched.
# Needs: terraform, uv, python3. Run from the repository root with a clean working tree.
set -euo pipefail

dir=examples/webapp
out=test/fixtures
port=5055
tmp=$(mktemp -d)
export AWS_ACCESS_KEY_ID=mock AWS_SECRET_ACCESS_KEY=mock

uvx --from 'moto[server]' moto_server -p "$port" >"$tmp/moto.log" 2>&1 &
moto=$!
trap 'kill $moto 2>/dev/null || true; rm -rf "$tmp"' EXIT
until curl -s -o /dev/null "http://127.0.0.1:$port/moto-api/"; do sleep 1; done

rm -f "$dir/terraform.tfstate" "$dir/terraform.tfstate.backup"
terraform -chdir="$dir" init -input=false >/dev/null
AWS_ENDPOINT_URL="http://127.0.0.1:$port" terraform -chdir="$dir" apply -auto-approve -input=false >/dev/null
kill $moto
rm -f "$dir/terraform.tfstate.backup"

# moto leaves out a few attributes the provider expects, which would show up as changes in every plan.
python3 - "$dir/terraform.tfstate" <<'PY'
import json, sys
path = sys.argv[1]
state = json.load(open(path))
for r in state["resources"]:
    for i in r["instances"]:
        if r["type"] == "aws_ecs_service":
            i["attributes"]["availability_zone_rebalancing"] = "DISABLED"
json.dump(state, open(path, "w"), indent=2)
PY

plan() { # plan <fixture name>
  terraform -chdir="$dir" plan -refresh=false -input=false -out="$tmp/plan" >/dev/null
  terraform -chdir="$dir" show -json "$tmp/plan" >"$out/$1.json"
}

plan plan-no-changes

sed -i.bak 's/db.t3.medium/db.r6g.large/' "$dir/data.tf"
plan plan-update-instance-class
sed -i.bak 's/storage_encrypted  *= false/storage_encrypted = true/' "$dir/data.tf"
plan plan-replace-encrypted
git checkout -q -- "$dir/data.tf"

# Remove a security group the database still uses.
python3 - "$dir" <<'PY'
import sys
d = sys.argv[1]
n = open(f"{d}/network.tf").read()
open(f"{d}/network.tf", "w").write(n[: n.index('resource "aws_security_group" "db"')])
t = open(f"{d}/data.tf").read()
open(f"{d}/data.tf", "w").write("".join(l for l in t.splitlines(True) if "aws_security_group.db.id" not in l))
PY
plan plan-delete-sg
git checkout -q -- "$dir/network.tf" "$dir/data.tf"
rm -f "$dir"/*.bak

terraform -chdir="$dir" plan -refresh=false -input=false | grep -q 'No changes' || { echo "state does not match the configuration"; exit 1; }
echo "Fixtures rebuilt."
