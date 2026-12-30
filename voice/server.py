"""Private, single-worker speech service. No files, external requests or transcript logs at runtime."""
import io
import json
import os
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import onnxruntime as ort
from faster_whisper import WhisperModel
from kokoro_onnx import Kokoro

models = Path(os.environ.get('MODELS', '/models'))
threads = max(1, int(os.environ.get('OMP_NUM_THREADS', '4')))
options = ort.SessionOptions()
options.intra_op_num_threads = threads
session = ort.InferenceSession(str(models / 'kokoro-v1.0.onnx'), options, providers=['CPUExecutionProvider'])
speaker = Kokoro.from_session(session, str(models / 'voices-v1.0.bin'))
listener = WhisperModel(str(models / 'whisper'), device='cpu', compute_type='int8',
                        cpu_threads=threads, local_files_only=True)


def transcribe(raw):
    samples = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768
    segments, _ = listener.transcribe(samples, language='en', beam_size=1, vad_filter=True,
                                     vad_parameters={'min_silence_duration_ms': 550},
                                     condition_on_previous_text=False)
    return json.dumps({'text': ' '.join(s.text.strip() for s in segments).strip()}).encode()


def speak(raw):
    data = json.loads(raw)
    text = data['text'].strip()
    voice = data['voice']
    speed = float(data['speed'])
    if not 0 < len(text) <= 4000 or voice not in speaker.get_voices() or not 0.7 <= speed <= 1.4:
        raise ValueError()
    samples, rate = speaker.create(text, voice=voice, speed=speed, lang='en-gb')
    out = io.BytesIO()
    with wave.open(out, 'wb') as wav:
        wav.setparams((1, 2, rate, 0, 'NONE', ''))
        wav.writeframes((np.clip(samples, -1, 1) * 32767).astype('<i2').tobytes())
    return out.getvalue()


class Voice(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, data, mime):
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == '/health':
            self.respond(b'ok', 'text/plain')
        else:
            self.send_error(404)

    def do_POST(self):
        self.connection.settimeout(10)
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 16000 * 2 * 45:
                return self.send_error(413)
            raw = self.rfile.read(length)
            if self.path == '/speak':
                self.respond(speak(raw), 'audio/wav')
            elif self.path == '/transcribe':
                self.respond(transcribe(raw), 'application/json')
            else:
                self.send_error(404)
        except (KeyError, ValueError, TypeError):
            self.send_error(400)
        except Exception:
            self.send_error(500)


if __name__ == '__main__':
    host = os.environ.get('VOICE_HOST', '127.0.0.1')
    port = int(os.environ.get('VOICE_PORT', '8091'))
    HTTPServer((host, port), Voice).serve_forever()
