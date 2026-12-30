# Property Maestro local speech

Enable this optional service on the NectarOS host. It uses Kokoro for a British voice and Faster Whisper base.en with Silero speech detection for English dictation. It requires no speech API key. The existing avatar, Hermes agent and approval flow stay in place.

## Installation on Proxmox LXC (Debian, no Docker)

Run inside the Debian LXC that runs NectarOS. Allow at least **2 GB free disk** (for Python packages and ~500 MB of verified model files) and **2 GB+ RAM** alongside NectarOS and PostgreSQL.

```sh
cd /opt/nectaros
sudo bash deploy/setup-voice-lxc.sh
```

The script:
1. Installs `python3-venv`, `libgomp1`, `curl` and `ca-certificates` if missing.
2. Creates `/opt/nectaros-voice/venv` and installs `kokoro-onnx==0.4.9` and `faster-whisper==1.2.1`.
3. Downloads the ~500 MB model files into `/opt/nectaros-voice/models` and verifies every checksum against `voice/models.sha256`.
4. Installs and starts `nectaros-voice.service` (see `deploy/nectaros-voice.service`), bound strictly to loopback `127.0.0.1:8091` so it is never exposed on the LAN.
5. Wires `MAESTRO_LOCAL_URL=http://127.0.0.1:8091` into your NectarOS service via a systemd drop-in (`/etc/systemd/system/nectaros.service.d/60-maestro-voice.conf`), leaving `/etc/nectaros/nectaros.env` untouched, and restarts NectarOS.

Overrides (if your service or port differs): `NECTAROS_SERVICE=name`, `VOICE_PORT=8091`, `VOICE_THREADS=4`.

Check status or disable it again:

```sh
sudo systemctl status nectaros-voice
curl -fsS http://127.0.0.1:8091/health
sudo bash deploy/setup-voice-lxc.sh --off
```

### Manual systemd setup

If you prefer not to run the script, copy `deploy/nectaros-voice.service` to `/etc/systemd/system/`, adjust `User`, `Group` and paths if needed, download and check `voice/models.sha256` into `/opt/nectaros-voice/models`, add `MAESTRO_LOCAL_URL=http://127.0.0.1:8091` to `/etc/nectaros/nectaros.env` (or a drop-in), then run `systemctl daemon-reload && systemctl enable --now nectaros-voice && systemctl restart nectaros`.

By default `voice/server.py` binds to `127.0.0.1:8091` (`VOICE_HOST` and `VOICE_PORT` override it). Keep the unauthenticated worker inaccessible to other clients.

## Installation with Docker Compose (optional)

From the deployed repository with the existing production environment, build the optional service and updated app. The Dockerfile sets `VOICE_HOST=0.0.0.0` for the isolated internal `voice` network.

```sh
docker compose -f docker-compose.yml -f docker-compose.voice.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.voice.yml ps speech
```

Keep both Compose files in subsequent deployments. The first build downloads around 500 MB of model files and verifies them against `voice/models.sha256`. Allow several GB for build layers. The service uses CPU, runs one request at a time, has no published ports and joins only the internal voice network. No model files belong in Git.

## Using local voice

1. Open **Talk to Property Maestro**. The selector shows the current voice. When the worker is configured, installations still using the original browser default start with George. Existing choices made in the voice settings are preserved.
2. Pick George, Lewis, Daniel or Fable. This changes the shared Maestro setting. Use **Preview voice** in Settings → AI and Hermes → Property Maestro to test the saved voice and speed. If local choices are disabled, check the service status commands above. If speech fails, the popup shows an error and leaves the text visible.
3. Open Maestro over HTTPS or localhost. Allow the microphone and tap **Talk**. A pause of about 0.7 seconds ends the turn. Tap **Interrupt & talk** during playback to take over. Hands-free auto-listen reopens the microphone after an answer. Stop or close the modal to end it.
4. To return to the previous setup, select the previous engine. The existing provider key and settings are retained.

## Costs and privacy

Audio travels to your NectarOS server as mono 16 kHz PCM, capped at 45 seconds per turn. The worker processes audio in memory. Silero checks speech before transcription. There is no automatic fallback to browser speech or a paid voice service in local mode.

**Read briefing locally** plays the existing snapshot. You can also say “How many unread emails?”, “How many overdue tasks?”, “How many overdue agent promises?” or “How many rent issues?”. Other quick questions include “How many pending approvals?”, “How many tasks are due today?” and “How many open projects?”. Local and browser voices can answer these from the snapshot dated in the popup. The snapshot uses total counts even when it only lists a few examples. They do not request a new AI answer or create a Hermes chat turn.

Other questions send the transcript and usual context to the configured Maestro agent, which may charge for reasoning. Existing scheduled AI summaries and manual refreshes can also consume credits. Disable AI synthesis in Maestro settings for rule-based summaries. Check the selected agent and speech permissions before using hands-free mode. Speech recognition can mishear names, amounts and instructions.

Model sources are [Kokoro ONNX v1.0](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) and [Systran Faster Whisper base.en](https://huggingface.co/Systran/faster-whisper-base.en). Model downloads are only needed once at setup time.
