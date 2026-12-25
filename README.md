# Scenescribe

Windows app for subtitling foreign-language videos: transcribe on your PC, translate with AI, review against the video, export .srt, .vtt or .ass.

## Build

Requires Node.js 22+, Rust, CMake, the Vulkan SDK and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run ffmpeg
node scripts/build-whisper.mjs
node scripts/fetch-sherpa.mjs
node scripts/gen-notices.mjs
npm run tauri build
```

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md) · [Privacy](PRIVACY.md)
