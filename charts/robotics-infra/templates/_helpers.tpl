{{- define "robotics-infra.fullname" -}}
{{- printf "%s" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "robotics-infra.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: robotics-platform
{{- end -}}

{{- /*
判斷 child 是否為 parent 的嚴格子網段（IPv4 CIDR，且 parent prefixLen < child prefixLen）。
用於 NetworkPolicy ipBlock.except：Kubernetes 要求 except 必須為 cidr 的嚴格子集。
呼叫方式：include "robotics-infra.cidrIsStrictSubset" (dict "parent" $p "child" $c)
回傳 "true" 或 ""。
*/ -}}
{{- define "robotics-infra.cidrIsStrictSubset" -}}
{{- $pParts := splitList "/" (toString .parent) -}}
{{- $cParts := splitList "/" (toString .child) -}}
{{- if and (eq (len $pParts) 2) (eq (len $cParts) 2) -}}
  {{- $pLen := int (index $pParts 1) -}}
  {{- $cLen := int (index $cParts 1) -}}
  {{- $pOctets := splitList "." (index $pParts 0) -}}
  {{- $cOctets := splitList "." (index $cParts 0) -}}
  {{- if and (eq (len $pOctets) 4) (eq (len $cOctets) 4) (ge $pLen 0) (lt $pLen $cLen) (le $cLen 32) -}}
    {{- if eq $pLen 0 -}}true{{- else -}}
      {{- $pVal := add (add (mul (int64 (index $pOctets 0)) 16777216) (mul (int64 (index $pOctets 1)) 65536)) (add (mul (int64 (index $pOctets 2)) 256) (int64 (index $pOctets 3))) -}}
      {{- $cVal := add (add (mul (int64 (index $cOctets 0)) 16777216) (mul (int64 (index $cOctets 1)) 65536)) (add (mul (int64 (index $cOctets 2)) 256) (int64 (index $cOctets 3))) -}}
      {{- $shift := int (sub 32 $pLen) -}}
      {{- $d := dict "v" (int64 1) -}}
      {{- range until $shift -}}
        {{- $_ := set $d "v" (mul $d.v (int64 2)) -}}
      {{- end -}}
      {{- if eq (div $pVal $d.v) (div $cVal $d.v) -}}true{{- end -}}
    {{- end -}}
  {{- end -}}
{{- end -}}
{{- end -}}
