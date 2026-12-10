{{- define "robot-infra.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "robot-infra.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "robot-infra.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "robot-infra.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "robot-infra.selectorLabels" -}}
app.kubernetes.io/name: {{ include "robot-infra.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "robot-infra.authSecretName" -}}
{{- if .Values.user.auth.existingSecret }}
{{- .Values.user.auth.existingSecret }}
{{- else }}
{{- printf "%s-auth" (include "robot-infra.fullname" .) }}
{{- end }}
{{- end }}

{{- define "robot-infra.userFullname" -}}
{{- $fullName := include "robot-infra.fullname" .root -}}
{{- printf "%s-%s" $fullName .userName | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{- define "robot-infra.userSelectorLabels" -}}
{{ include "robot-infra.selectorLabels" .root }}
app.kubernetes.io/user: {{ .userName | quote }}
{{- end }}

{{- define "robot-infra.userLabels" -}}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "robot-infra.userSelectorLabels" . }}
app.kubernetes.io/version: {{ .root.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
{{- end }}

{{- define "robot-infra.userAuthSecretName" -}}
{{- if .cfg.user.auth.existingSecret }}
{{- .cfg.user.auth.existingSecret }}
{{- else }}
{{- printf "%s-auth" (include "robot-infra.userFullname" (dict "root" .root "userName" .userName)) }}
{{- end }}
{{- end }}
