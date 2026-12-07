# Third-party components — v0.5.8 source edition
The project's original source is Apache-2.0. The dependency lock and downloaded inference assets have their own licenses. Model weights, phonemization data and installed dependencies are not redistributed in this repository.

| Component | Purpose | License |
| --- | --- | --- |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 1.10.42 | WASM inference runtime | Apache-2.0 project license; retain dependency-specific notices |
| [Kokoro v0.19](https://huggingface.co/hexgrad/kLegacy/tree/main/v0.19) | Model weights and voices | Apache-2.0 (see upstream model card/license) |
| [sherpa-onnx Kokoro export](https://github.com/k2-fsa/sherpa-onnx/blob/master/.github/workflows/export-kokoro.yaml) | INT8 model archive and voice mapping | Model's Apache-2.0 license; archive contains separately licensed eSpeak NG data |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) | Phonemization software/data | GPL-3.0-or-later; individual files may carry additional notices |
| MCP SDK 1.32.0 | MCP server | MIT |
| Express | HTTP server | MIT |
| Zod | Input validation | MIT |

Upstream model: https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-en-v0_19.tar.bz2

Historical model asset distribution: n8n-nodes-ttsbro 0.1.6 (used in baseline v0.5.8, removed from the source edition's runtime dependencies). The CI review confirmed all 358 inference assets are byte-identical to the original pinned tarball without installing the n8n package.

The upstream model is a legacy release. Do not treat the archive's model license as a license for eSpeak NG data. Keep all notices and consult the upstream corresponding source and redistribution obligations if shipping a combined binary or model bundle. This is a source-only distribution; it does not offer a bundled runtime. Exact eSpeak snapshot provenance remains open. On 2026-12-07 CI inspected 94 installed package manifests and standalone notice files: no license-metadata discrepancies were found; sherpa-onnx 1.10.42 lacked a standalone notice in its npm package (upstream project license: https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE). This was an inventory, not a complete legal audit of every bundled third-party component. See RELEASE-REVIEW.md. The npm lockfile reports Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC and MIT for installed packages; this metadata is not a substitute for inspecting actual bundled notices.

Voice IDs follow https://github.com/k2-fsa/sherpa/blob/master/docs/source/onnx/tts/pretrained_models/kokoro.rst (7–10, British English).

## Distribution boundary

This repository distributes only original project source and documentation, not the upstream model archive, eSpeak NG data or npm packages. Each operator obtains the fixed upstream archive and locked npm dependencies directly on their own system. The model archive's exact eSpeak NG source revision remains an open upstream provenance question ([sherpa-onnx issue #4002](https://github.com/k2-fsa/sherpa-onnx/issues/4002)); do not redistribute or relicense that combined archive as Apache-2.0. No external traffic or inference service is provided by Cube.bg. The release-compliance workflow produces an installed dependency license inventory and scans reachable history.
