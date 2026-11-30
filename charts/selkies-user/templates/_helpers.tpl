{{- define "selkies-user.name" -}}
{{- printf "selkies-%s" .Values.user.name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "selkies-user.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: selkies
app.kubernetes.io/user: {{ .Values.user.name }}
{{- end -}}

{{- define "selkies-user.selectorLabels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: selkies
app.kubernetes.io/user: {{ .Values.user.name }}
{{- end -}}

{{- define "selkies-user.flavor" -}}
{{- $f := (.Values.selkies.flavor | default "auto") -}}
{{- if eq $f "auto" -}}
  {{- if contains "egl" (lower (.Values.image.tag | default "")) -}}
egl
  {{- else -}}
selkies
  {{- end -}}
{{- else -}}
{{- $f -}}
{{- end -}}
{{- end -}}

{{- define "selkies-user.encoder" -}}
{{- $enc := (.Values.selkies.encoder | default "auto") -}}
{{- if or (eq $enc "auto") (eq $enc "") -}}
  {{- $flavor := include "selkies-user.flavor" . -}}
  {{- if eq $flavor "egl" -}}
    {{- if .Values.gpu.enabled -}}nvh264enc{{- else -}}x264enc{{- end -}}
  {{- else -}}
h264enc,h265enc,vp9enc,av1enc,h264enc-striped,jpeg
  {{- end -}}
{{- else -}}
{{- $enc -}}
{{- end -}}
{{- end -}}

{{- define "selkies-user.useAirGapRtc" -}}
{{- $mode := .Values.transport.mode -}}
{{- if and .Values.transport.airGappedNoExternalStun (or (eq $mode "webrtc-udp-mux") (eq $mode "webrtc-direct")) -}}
true
{{- end -}}
{{- end -}}
