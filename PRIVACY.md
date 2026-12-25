# Scenescribe Privacy Notice

Effective: 2026-12-22 · Copyright 2026 Scenescribe

Scenescribe is a desktop app. It has no Scenescribe account, no Scenescribe server,
no analytics, no telemetry and no crash reporting. It checks for updates only when you ask
or turn on "Check for Updates on Start" in Settings.
Scenescribe (the publisher) never receives your videos, subtitles, settings or keys.

## What stays on your computer

- Your videos, audio and subtitle projects. Transcribing with the built-in engines
  (Whisper, Parakeet), voice grouping and scene detection run on your computer.
- Settings, the recovery file and automatic backups, in the app's settings folder
  (Windows: `%APPDATA%\com.scenescribe`).
- Downloaded speech models, GPU libraries and working files such as preview videos and
  extracted audio (Windows: `%LOCALAPPDATA%\com.scenescribe`). Working files unused for
  30 days are deleted automatically, and Settings can delete them all.
- A log file of errors, which may include file paths (Help → Show Log Folder). It is
  never sent anywhere; you can attach it to a bug report yourself.
- API keys and service-account keys, in the operating system's secure storage
  (Windows Credential Manager, entries named `com.scenescribe`). They are never
  written to project or settings files.

Uninstalling always deletes the working files. Tick "Delete the application data" in the
uninstaller to also delete settings, backups and downloaded models. Keys stay in
Windows Credential Manager until you remove them there or with the Delete button next to each key in the app
(Tools → Translation Engines…, or the cloud speech key in the transcription step).
Your own project and subtitle files are never deleted.

## What is sent over the internet, and only when you ask

| When you… | What is sent | Sent to |
| --- | --- | --- |
| Check for updates | A normal request for the latest version number (your IP address) | GitHub (api.github.com) |
| Download a speech model | A normal download request (your IP address) | Hugging Face (huggingface.co) |
| Turn on NVIDIA GPU acceleration | A normal download request | NVIDIA (developer.download.nvidia.com) |
| Translate, review, assign speakers, shorten lines or use other AI features | The subtitle text involved, with your instructions, character list and glossary | The AI service you chose and set up with your own key (for example OpenAI, Anthropic, Google Gemini or Vertex AI, Groq, DeepSeek, OpenRouter, or another address you entered) |
| Look up reference information | The title and details you entered; the AI service may search the web | The AI service you chose |
| Use paid (cloud) transcription | The audio of the part being transcribed | The service you chose (OpenAI or Groq) |

Before anything is first sent to an AI or cloud service, Scenescribe asks for your
consent. What that service does with the data is governed by its own terms and privacy
policy, under your own account with it. Scenescribe has no access to that account.

## Children

Scenescribe is a general-purpose tool and does not knowingly collect any data,
from children or anyone else.

## Changes

Changes to this notice ship with new versions of the app and are listed with the
version they apply to.
