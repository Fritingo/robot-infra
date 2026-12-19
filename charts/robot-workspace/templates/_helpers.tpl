{{- define "robot-workspace.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "robot-workspace.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "robot-workspace.selectorLabels" -}}
app.kubernetes.io/part-of: robot-infra
app.kubernetes.io/component: tenant
app.kubernetes.io/name: {{ include "robot-workspace.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/user: {{ required "tenant.user is required" .Values.tenant.user | quote }}
{{- end -}}

{{- define "robot-workspace.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "robot-workspace.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "robot-workspace.homeClaimName" -}}
{{- if .Values.storage.home.existingClaim -}}
{{- .Values.storage.home.existingClaim -}}
{{- else -}}
{{- printf "%s-home" (required "tenant.user is required" .Values.tenant.user) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "robot-workspace.containersClaimName" -}}
{{- if .Values.storage.containers.existingClaim -}}
{{- .Values.storage.containers.existingClaim -}}
{{- else -}}
{{- printf "%s-containers" (required "tenant.user is required" .Values.tenant.user) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
