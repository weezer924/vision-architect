#!/usr/bin/env bash
# Rebuild the example's state file and the plan fixtures used by the tests.
# The state comes from applying the example to moto, a local AWS emulator: no AWS account is touched.
# Needs: terraform, uv, python3. Run from the repository root.
set -euo pipefail

dir=examples/store
out=test/fixtures
port=5055
tmp=$(mktemp -d)
export AWS_ACCESS_KEY_ID=mock AWS_SECRET_ACCESS_KEY=mock

# Managed IAM policies (the ECS task execution policy) are only in moto when asked for.
MOTO_IAM_LOAD_MANAGED_POLICIES=true uvx --from 'moto[server]' moto_server -p "$port" >"$tmp/moto.log" 2>&1 &
moto=$!
cp "$dir"/*.tf "$tmp/"
restore() { cp "$tmp"/*.tf "$dir/"; }
trap 'kill $moto 2>/dev/null || true; restore; rm -rf "$tmp"' EXIT
until curl -s -o /dev/null "http://127.0.0.1:$port/moto-api/"; do sleep 1; done

rm -f "$dir/terraform.tfstate" "$dir/terraform.tfstate.backup"
terraform -chdir="$dir" init -input=false >/dev/null
AWS_ENDPOINT_URL="http://127.0.0.1:$port" terraform -chdir="$dir" apply -auto-approve -input=false >/dev/null
kill $moto
rm -f "$dir/terraform.tfstate.backup"

# moto answers a few attributes differently from AWS, which would show up as changes in every plan.
python3 - "$dir/terraform.tfstate" <<'PY'
import json, sys
path = sys.argv[1]
state = json.load(open(path))
for r in state["resources"]:
    for i in r["instances"]:
        a = i["attributes"]
        if r["type"] == "aws_ecs_service":
            a["availability_zone_rebalancing"] = "DISABLED"
        if r["type"] == "aws_rds_cluster":
            a["scaling_configuration"] = []
        if r["type"] == "aws_sqs_queue" and a.get("redrive_policy"):
            a["redrive_policy"] = json.dumps(json.loads(a["redrive_policy"]), separators=(",", ":"))
json.dump(state, open(path, "w"), indent=2)
PY

plan() { # plan <fixture name>
  terraform -chdir="$dir" plan -refresh=false -input=false -out="$tmp/plan" >/dev/null
  terraform -chdir="$dir" show -json "$tmp/plan" >"$out/$1.json"
}
edit() { # edit <file> <python expression over the file's text `s`>
  python3 - "$dir/$1" "$2" <<'PY'
import sys
path, expr = sys.argv[1], sys.argv[2]
s = open(path).read()
new = eval(expr)
assert new != s, f"nothing changed in {path}"
open(path, "w").write(new)
PY
}

plan plan-no-changes

# The orders database gets a bigger instance: an in-place change that restarts it.
edit data.tf 's.replace("db.r6g.large", "db.r6g.xlarge")'
plan plan-update-instance-class

# Turning encryption on cannot be done in place: the cluster is replaced.
edit data.tf 's.replace("storage_encrypted           = false", "storage_encrypted           = true")'
plan plan-replace-encrypted
restore

# Remove a security group the orders cluster still uses.
edit network.tf 's[: s.index("resource \"aws_security_group\" \"orders_db\"")] + s[s.index("resource \"aws_security_group\" \"checkout_cache\""):]'
edit data.tf '"".join(l for l in s.splitlines(True) if "aws_security_group.orders_db.id" not in l)'
plan plan-delete-sg
restore
