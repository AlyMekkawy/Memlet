# Built-in speech engine

This folder holds whisper.cpp with Vulkan support, its silence detector and the Microsoft runtime it needs. The installer packs everything in it. The files are built, not committed, because they are about 55 MB.

Build them once, before `npm run tauri build`:

```
powershell -NoProfile -ExecutionPolicy Bypass -File tools/build-engine.ps1 -Source <whisper.cpp> -VulkanSdk <sdk> -SpeechDetector <model> -Build <empty folder>
```

| Parameter | What it is |
|---|---|
| `Source` | The source of whisper.cpp tag `b5907`, from github.com/ggml-org/whisper.cpp |
| `VulkanSdk` | An unpacked LunarG Vulkan SDK (only needed to build) |
| `SpeechDetector` | `ggml-silero-v6.2.0.bin` from huggingface.co/ggml-org/whisper-vad |
| `Build` | A folder for the compiler's own files, about 1 GB |

It needs the Visual Studio C++ build tools with CMake. Keep the version the same as the CUDA download in `src-tauri/src/ai/parts.rs`: Memlet reads the speech times both of them write in their log.
