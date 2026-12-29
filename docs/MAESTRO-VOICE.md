# Property Maestro local speech

Enable this optional service on the NectarOS host. It uses Kokoro for a British voice and Faster Whisper base.en with Silero speech detection for English dictation. It requires no speech API key. The existing avatar, Hermes agent and approval flow stay in place.

## Installation

From the deployed repository with the existing production environment, build the optional service and updated app.

```sh
docker compose -f docker-compose.yml -f docker-compose.voice.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.voice.yml ps speech
```

Keep both Compose files in subsequent deployments. The first build downloads around 500 MB of model files and verifies them against voice/models.sha256. Allow several GB for build layers. The service uses CPU, runs one request at a time, has no published ports and joins only the internal voice network. No model files belong in Git. Outside Compose, set MAESTRO_LOCAL_URL on the app server to the private worker address. Keep the unauthenticated worker inaccessible to other clients.

1. Open Settings → AI and Hermes → Property Maestro. Choose **Local · Kokoro and Whisper**.
2. Pick George, Lewis, Daniel or Fable. Use **Preview voice** to test the saved voice and speed.
3. Open Maestro over HTTPS or localhost. Allow the microphone and tap **Talk**. A pause of about a second ends the turn. Tap **Interrupt & talk** during playback to take over. Hands-free auto-listen reopens the microphone after an answer. Stop or close the modal to end it.
4. To return to the previous setup, select the previous engine. The existing provider key and settings are retained.

## Costs and privacy

Audio travels to your NectarOS server as mono 16 kHz PCM, capped at 45 seconds per turn. The worker processes audio in memory. Silero checks speech before transcription. There is no automatic fallback to browser speech or a paid voice service in local mode.

**Read briefing locally** plays the existing snapshot. You can also say “How many unread emails?”, “How many overdue tasks?”, “How many overdue agent promises?” or “How many rent issues?”. These quick answers use the displayed snapshot, including its last sync time. They do not request a new AI answer or create a Hermes chat turn.

Other questions send the transcript and usual context to the configured Maestro agent, which may charge for reasoning. Existing scheduled AI summaries and manual refreshes can also consume credits. Disable AI synthesis in Maestro settings for rule-based summaries. Check the selected agent and speech permissions before using hands-free mode. Speech recognition can mishear names, amounts and instructions.

Model sources are [Kokoro ONNX v1.0](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) and [Systran Faster Whisper base.en](https://huggingface.co/Systran/faster-whisper-base.en). Model downloads are only needed at image build time.
