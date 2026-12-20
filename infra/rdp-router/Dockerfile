FROM golang:1.26.12-bookworm AS builder
WORKDIR /src
COPY go.mod main.go main_test.go ./
ARG TARGETARCH
RUN CGO_ENABLED=0 go test -v ./... && \
    CGO_ENABLED=0 GOOS=linux GOARCH="${TARGETARCH:-amd64}" \
      go build -trimpath -ldflags="-s -w" -o /out/rdp-router .

FROM scratch
COPY --from=builder /out/rdp-router /rdp-router
USER 65532:65532
EXPOSE 3389 8081
ENTRYPOINT ["/rdp-router"]
