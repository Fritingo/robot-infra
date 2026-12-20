# Single-Entrypoint Multi-Tenant RDP X.224 Router (`rdp-router`)

A tiny, zero-dependency Go (`scratch`, UID `65532`, 0 RBAC, 0 Cluster-Scoped resources) RDP X.224 routing proxy that lets **all 100 tenants** share **one single TCP port `3389`** on `ingress-nginx` without `websocat`, without HTTPS, and without exposing per-tenant IPs or ports.

## How It Works
1. Native RDP clients (Remmina, FreeRDP `xfreerdp3`, Windows `mstsc`) connect to one shared endpoint: `rdp.robot.internal:3389` (or any hostname pointing to `ingress-nginx`).
2. `ingress-nginx` forwards TCP `3389` via `--tcp-services-configmap` to `robot-rdp-gateway/rdp-router:3389`.
3. `rdp-router` inspects the first TPKT + X.224 Connection Request packet, extracts the tenant token from:
   - Plain Load Balance Info (`alice`, `robot-team-a/alice`)
   - `Cookie: msts=alice`
   - `Cookie: mstshash=alice`
   - `tsv://MS Terminal Services Plugin.1.alice`
4. It checks the hot-reloaded allowlist `ConfigMap/rdp-router-routes` (generated automatically by `scripts/render-fleet.sh` from `fleet/tenants.csv`), strips the router-only token line while preserving `RDP_NEG_REQ`, and proxies bidirectional TCP to `<user>.<team>.svc.cluster.local:3389`.
5. Tenant `NetworkPolicy` allows TCP `3389` ONLY from `namespace: robot-rdp-gateway` + `pod: app.kubernetes.io/name=rdp-router`.

## Remmina Settings
- Protocol: **RDP**
- Server: `rdp.robot.internal` (or `alice.robot.internal` on single-node `/etc/hosts`)
- Username: `dev`
- Password: `<tenant-password>`
- **Advanced → Load balance info**: `alice` (or `<team>/<user>`)

## FreeRDP (`xfreerdp3`) Example
```bash
xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore
```
