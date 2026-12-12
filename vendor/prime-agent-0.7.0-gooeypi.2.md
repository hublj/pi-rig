# prime-agent 0.7.0-gooeypi.2

This artifact is a GooeyPi-maintained patch of the previously trusted
`prime-agent-0.7.0.tgz` vendor archive.

- Base SHA-256: `88b6578518c72cd51a825bc80f28e0fef9a64c67de4a7d6fd7afd7ca1b34da0b`
- Patched SHA-256: `2abac2c0c1ac8c541fe8ebb70a93236b090ebadb22689960f09b3d2799fe495e`
  (the enforced SHA-512 pin lives in `scripts/release/dependency-pins.json`)
- Patched files: `dist/bundle/chunk-ALQBG3TN.js`,
  `dist/core/tools/output-accumulator.js`, and `package.json` (prerelease
  version plus the `./auth-storage`, `./config`, and `./model-registry`
  exports)

The reviewable source diff is
`vendor/patches/prime-agent-0.7.0-gooeypi.2.patch`. Run
`npm run vendor:verify-patches` to verify the trusted base checksum, apply that
diff, and compare every rebuilt package file with this reviewed archive.

## Change 1: MCP OAuth confidential clients

The Prime Agent CLI bundle embeds the same MCP OAuth implementation shipped by
`prime-agent-ai`. This patch mirrors GooeyPi's confidential-client support so
Prime sessions retain the dynamically registered `client_secret` and selected
token authentication method during authorization-code and refresh-token
requests.

## Change 2: OEM code page output decoding

`OutputAccumulator` decoded every command output stream as UTF-8. A Windows
shell that reports the console OEM code page — `cmd /c dir` on a CP936 system,
for instance — emits GBK bytes, so a Chinese filename such as
`雪儿写的验证文件.txt` reached the transcript as `ѩ��д����֤�ļ�.txt`. The
replacement characters carry no recoverable byte information, so no renderer
fix can undo it: the loss happens at decode time.

The accumulator now holds back the head of a stream (4 KB) and picks one
encoding for the whole run. Bytes decide it: an all-ASCII head is UTF-8 either
way, and a strict UTF-8 probe that throws means the stream is not UTF-8, so it
is decoded as `gb18030` (falling back to `gbk`). Streaming mode holds back a
partial trailing character instead of throwing, so a chunk boundary can never
be mistaken for an encoding mismatch. The fallback is Windows-only; other
platforms keep the previous UTF-8 behavior.

## Provenance

The dependency-pin release tests bind the archive to its reviewed SHA-512
digest. The end-to-end token behavior is covered by
`tests/backend/mcp-oauth.test.ts` against the unbundled implementation shared
with the desktop host.
