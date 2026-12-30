FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates curl && rm -r /var/lib/apt/lists/*
COPY server.py /voice.py
COPY models.sha256 /models/models.sha256
RUN --mount=type=secret,id=ca set -e; cd /models; \
    if [ -f /run/secrets/ca ]; then export PIP_CERT=/run/secrets/ca CURL_CA_BUNDLE=/run/secrets/ca; fi; \
    pip install --no-cache-dir kokoro-onnx==0.4.9 faster-whisper==1.2.1; \
    mkdir whisper; \
    while read -r digest file; do \
      case "$file" in \
        whisper/*) url="https://huggingface.co/Systran/faster-whisper-base.en/resolve/main/${file#whisper/}" ;; \
        *) url="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$file" ;; \
      esac; curl -fsSL --retry 3 "$url" -o "$file"; \
    done < models.sha256 && sha256sum -c models.sha256
ENV VOICE_HOST=0.0.0.0 HF_HUB_OFFLINE=1 OMP_NUM_THREADS=4 PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
CMD ["python", "/voice.py"]
