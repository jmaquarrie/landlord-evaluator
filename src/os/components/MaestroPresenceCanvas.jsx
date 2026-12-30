// Real-time GPU-rendered 3D Property Maestro studio bust (WebGL SDF raymarcher).
// Zero external dependencies; renders smoothly at full DPR and falls back to front.webp if WebGL is unavailable.
import { memo, useEffect, useRef, useState } from 'react';
import frontUrl from '../../assets/maestro/front.webp';
import { MAESTRO_FRAG_SRC, MAESTRO_VERT_SRC, sampleMaestroPose } from './maestroBustShader.js';

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

export default memo(function MaestroPresenceCanvas({ mode = 'idle' }) {
  const canvasRef = useRef(null);
  const modeRef = useRef(mode);
  const [fallback, setFallback] = useState(false);

  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let gl = null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: true,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
      });
    } catch {
      gl = null;
    }

    if (!gl) {
      setFallback(true);
      return undefined;
    }

    const program = createProgram(gl, MAESTRO_VERT_SRC, MAESTRO_FRAG_SRC);
    if (!program) {
      setFallback(true);
      return undefined;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.useProgram(program);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uniforms = {
      res: gl.getUniformLocation(program, 'uRes'),
      time: gl.getUniformLocation(program, 'uTime'),
      yaw: gl.getUniformLocation(program, 'uYaw'),
      pitch: gl.getUniformLocation(program, 'uPitch'),
      roll: gl.getUniformLocation(program, 'uRoll'),
      breath: gl.getUniformLocation(program, 'uBreath'),
      glow: gl.getUniformLocation(program, 'uGlow'),
      zoom: gl.getUniformLocation(program, 'uZoom'),
    };

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const motionScale = reducedMotion ? 0.45 : 1.0;

    let width = 1;
    let height = 1;
    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextW = Math.max(1, Math.round(rect.width * dpr));
      const nextH = Math.max(1, Math.round(rect.height * dpr));
      if (nextW !== width || nextH !== height) {
        width = nextW;
        height = nextH;
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
    };

    syncSize();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncSize) : null;
    ro?.observe(canvas);

    let rafId = 0;
    let disposed = false;
    let contextLost = false;
    let lastMs = performance.now();
    let elapsed = 2.6; // Start near a subtle 3/4 drift so the first frame already feels alive

    // Smoothly damped pose state prevents jumps when switching idle/listening/thinking/speaking.
    const smooth = { yaw: 0, pitch: 0, roll: 0, breath: 0, glow: 0 };

    const draw = (nowMs) => {
      if (disposed || contextLost) return;
      rafId = requestAnimationFrame(draw);
      if (document.hidden) {
        lastMs = nowMs;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      elapsed += dt * motionScale;

      const target = sampleMaestroPose(elapsed, modeRef.current);
      const k = 1 - Math.exp(-dt * 4.5);
      smooth.yaw += (target.yaw * motionScale - smooth.yaw) * k;
      smooth.pitch += (target.pitch * motionScale - smooth.pitch) * k;
      smooth.roll += (target.roll * motionScale - smooth.roll) * k;
      smooth.breath += (target.breath - smooth.breath) * k;
      smooth.glow += (target.glow - smooth.glow) * k;

      gl.uniform2f(uniforms.res, width, height);
      gl.uniform1f(uniforms.time, elapsed);
      gl.uniform1f(uniforms.yaw, smooth.yaw);
      gl.uniform1f(uniforms.pitch, smooth.pitch);
      gl.uniform1f(uniforms.roll, smooth.roll);
      gl.uniform1f(uniforms.breath, smooth.breath);
      gl.uniform1f(uniforms.glow, smooth.glow);
      gl.uniform1f(uniforms.zoom, width / Math.max(height, 1) < 1.55 ? 1.06 : 1.02);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const onContextLost = (e) => {
      e.preventDefault();
      contextLost = true;
      cancelAnimationFrame(rafId);
      setFallback(true);
    };

    canvas.addEventListener('webglcontextlost', onContextLost, false);
    rafId = requestAnimationFrame(draw);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      ro?.disconnect();
      if (!contextLost) {
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
      }
    };
  }, []);

  if (fallback) {
    return (
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <img alt="" src={frontUrl} className="maestro-layer" />
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block h-full w-full"
    />
  );
});
