# Copy to <user>.yaml (e.g. fleet/overrides/alice.yaml) and adjust as needed.
# All keys are validated by charts/robot-workspace/values.schema.json.

gpu:
  resourceName: nvidia.com/mig-1g.10gb

extraEnv:
  - name: ROS_FASTDDS_PROFILE
    value: shm

podAnnotations:
  owner: "alice"

ingress:
  annotations:
    nginx.ingress.kubernetes.io/proxy-read-timeout: "7200"
