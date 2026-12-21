# Per-User Workspace Overrides (`fleet/overrides/<user>.yaml`)

Place an optional `<user>.yaml` (or `<user>.yml`) file here to override any valid `charts/robot-workspace` values for a single tenant **without** expanding `fleet/tenants.csv` or affecting other tenants in the same team.

- Merged on top of `fleet/teams.yaml` + `fleet/tenants.csv` by `./scripts/render-fleet.sh` (override via `--overrides-dir PATH`).
- Validated automatically by `charts/robot-workspace/values.schema.json` and `./scripts/verify-deploy.sh`.
- Files not matching a tenant in `tenants.csv` are ignored.
- Changing `tenant.user` to a different username is rejected.

See [`_example.yaml.tpl`](_example.yaml.tpl) for a template.
