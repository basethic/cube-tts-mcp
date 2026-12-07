# Third-party components

Cube Local TTS Generator installs and uses these pinned open-source components:

| Component | Version / model | Purpose | License |
| --- | --- | --- | --- |
| `sherpa-onnx` | 1.10.42 | Local WASM inference runtime | Apache-2.0 |
| Kokoro English model | `kokoro-en-v0_19` int8 | Speech model and voices | Apache-2.0 |
| `n8n-nodes-ttsbro` | 0.1.6 | Versioned distribution containing the model assets | Apache-2.0 |
| eSpeak NG data | supplied with the model package | Text normalization and phonemization data | GPL-3.0 |
| `@modelcontextprotocol/sdk` | 1.30.0 | MCP server implementation | MIT |
| Express | 5.2.1 | Local HTTP server | MIT |
| Zod | 4.4.3 | Input and output validation | MIT |

The installed npm packages contain their applicable license files and notices. Preserve them with every installed copy. This project does not modify the model weights or third-party runtime code.
