// Pure WebGL GLSL shaders and natural motion controller for the Property Maestro 3D studio bust.
// Uses a continuous smooth base sculpture shaped with soft Gaussian anatomical contours (no harsh cutouts),
// lit with soft three-point studio clay shading on a dark obsidian vignette backdrop.

export const MAESTRO_VERT_SRC = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const MAESTRO_FRAG_SRC = `
precision highp float;

uniform vec2 uRes;
uniform float uTime;
uniform float uYaw;
uniform float uPitch;
uniform float uRoll;
uniform float uBreath;
uniform float uGlow;
uniform float uZoom;

const float MAX_DIST = 7.0;
const float EPS = 0.0014;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * h * k * (1.0 / 6.0);
}

float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-4);
}

float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a;
  float l2 = dot(ba, ba);
  float rr = r1 - r2;
  float a2 = l2 - rr * rr;
  float il2 = 1.0 / l2;
  vec3 pa = p - a;
  float y = dot(pa, ba);
  float z = y - l2;
  vec3 x = pa * l2 - ba * y;
  float x2 = dot(x, x);
  float y2 = y * y * l2;
  float z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

float gauss(vec3 p, vec3 c, vec3 invR) {
  vec3 d = (p - c) * invR;
  return exp(-dot(d, d));
}

float gaussSeg(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  vec3 d = pa - ba * h;
  return exp(-dot(d, d) / (r * r));
}

// Fast outer bounding sphere check for raymarch skipping
float sdBounds(vec3 p) {
  return sdEllipsoid(p - vec3(0.0, -0.18, -0.02), vec3(1.22, 1.18, 0.80));
}

// Returns vec2(distance, cavityHint)
// Sculpted with continuous smooth base forms + gentle Gaussian displacement for organic clay transitions.
vec2 mapBust(vec3 p) {
  vec3 t = p;
  // Subtle natural breathing: gentle shoulder/upper-chest rise & slight forward expansion.
  float breathIn = 0.5 + 0.5 * uBreath;
  float chestRiseMask = smoothstep(-0.26, -0.84, p.y);
  float chestExpandMask = smoothstep(-0.56, -1.04, p.y) * smoothstep(-0.14, 0.24, p.z);
  t.y -= breathIn * 0.020 * chestRiseMask;
  t.z -= breathIn * 0.015 * chestExpandMask;
  // Slight shoulder flare on inhale so the whole torso feels gently alive behind the glass.
  t.x *= 1.0 - breathIn * 0.012 * chestRiseMask;

  // C1-smooth symmetry avoids any hairline crease along x = 0 on neck/chest/face.
  float sabs = sqrt(t.x * t.x + 0.0030);
  vec3 sx = vec3(sabs, t.y, t.z);

  // --- Torso, shoulders & sloping trapezius ---
  float torso = sdEllipsoid(t - vec3(0.0, -1.12, -0.052), vec3(0.79, 0.45, 0.33));
  float deltoid = sdEllipsoid(sx - vec3(0.70, -0.96, -0.02), vec3(0.29, 0.26, 0.24));
  torso = smin(torso, deltoid, 0.25);

  // Broad natural sloping trapezius from thicker neck sides down to shoulder caps
  float trap = sdRoundCone(
    sx,
    vec3(0.145, -0.45, -0.072),
    vec3(0.655, -0.80, -0.032),
    0.135,
    0.148
  );
  torso = smin(torso, trap, 0.22);

  // Gentle organic collarbone contour (soft ridge emerging smoothly from chest)
  float clavRidge = gaussSeg(sx, vec3(0.105, -0.688, 0.205), vec3(0.34, -0.712, 0.182), 0.095)
                  + 0.85 * gaussSeg(sx, vec3(0.34, -0.712, 0.182), vec3(0.60, -0.772, 0.068), 0.102);
  torso -= 0.020 * clamp(clavRidge, 0.0, 1.0) * smoothstep(-0.92, -0.58, t.y);

  // Soft suprasternal notch depression & gentle supraclavicular sweep
  float notch = gauss(t, vec3(0.0, -0.672, 0.215), vec3(10.0, 13.0, 9.5));
  float supraClav = gauss(sx, vec3(0.285, -0.638, 0.112), vec3(5.8, 12.0, 8.0));
  float sternumDip = gauss(t, vec3(0.0, -0.84, 0.268), vec3(9.5, 7.6, 8.5));
  torso += 0.017 * notch + 0.015 * supraClav + 0.005 * sternumDip;

  // --- Organic twisting head + upper neck pivot ---
  float twist = smoothstep(-0.74, -0.06, p.y);
  vec3 pivot = vec3(0.0, -0.18, -0.02);
  vec3 hp = p - pivot;
  // Subtle head rise accompanying inhale
  hp.y -= breathIn * 0.008 * smoothstep(-0.56, -0.10, p.y);
  hp.xz = rot2(-uYaw * twist) * hp.xz;
  float pf = smoothstep(-0.66, -0.06, p.y);
  hp.yz = rot2(uPitch * pf) * hp.yz;
  float rf = smoothstep(-0.68, -0.06, p.y);
  hp.xy = rot2(-uRoll * rf) * hp.xy;
  hp += pivot;
  float hsabs = sqrt(hp.x * hp.x + 0.0024);
  vec3 hsx = vec3(hsabs, hp.y, hp.z);

  // --- Thicker, grounded human neck column ---
  float neck = sdRoundCone(
    hp,
    vec3(0.0, -0.71, -0.025),
    vec3(0.0, -0.02, 0.008),
    0.246,
    0.214
  );
  // Subtle natural neck waist (gentle, strong — never skinny)
  neck += 0.010 * exp(-pow((hp.y + 0.37) / 0.22, 2.0));

  // Soft sternocleidomastoid (SCM) muscles blending naturally into thicker neck
  vec3 sp = p - pivot;
  sp.xz = rot2(-uYaw * smoothstep(-0.74, -0.22, p.y) * 0.62) * sp.xz;
  sp += pivot;
  vec3 ssx = vec3(sqrt(sp.x * sp.x + 0.0042), sp.y, sp.z);
  float scm = gaussSeg(ssx, vec3(0.205, -0.20, -0.042), vec3(0.088, -0.67, 0.19), 0.105);
  neck -= 0.015 * scm * smoothstep(0.0, 0.08, p.z + 0.10);

  // Subtle front larynx contour
  neck -= 0.006 * gauss(hp, vec3(0.0, -0.35, 0.18), vec3(11.5, 10.0, 10.0));

  float body = smin(torso, neck, 0.16);

  // --- Classic balanced human head — 100% smooth featureless face ---
  // Balanced cranial proportions (slightly lower, fuller temples, less alien/tall dome)
  float cranium = sdEllipsoid(hp - vec3(0.0, 0.265, -0.048), vec3(0.362, 0.388, 0.415));

  // Rounded occiput for natural 3/4 and profile skull silhouette
  float occiput = sdEllipsoid(hp - vec3(0.0, 0.245, -0.145), vec3(0.320, 0.335, 0.325));
  float head = smin(cranium, occiput, 0.15);

  // Natural human lower face: full balanced width from cheeks through jaw to rounded chin
  // (Eliminates the narrow pinched V-shape / alien chin completely.)
  float face = sdEllipsoid(hp - vec3(0.0, 0.035, 0.055), vec3(0.312, 0.275, 0.305));
  float jaw = sdRoundCone(
    hp,
    vec3(0.0, 0.075, 0.035),
    vec3(0.0, -0.145, 0.118),
    0.292,
    0.192
  );
  // Subtle rounded mandibular corners giving grounded human jaw width
  float jawCorner = sdCapsule(
    hsx,
    vec3(0.205, -0.025, -0.008),
    vec3(0.085, -0.165, 0.128),
    0.122
  );
  // Soft full chin rounded seamlessly into the smooth front face plane
  float chin = sdEllipsoid(hp - vec3(0.0, -0.158, 0.152), vec3(0.158, 0.128, 0.158));

  float lowerFace = smin(face, jaw, 0.13);
  lowerFace = smin(lowerFace, jawCorner, 0.12);
  lowerFace = smin(lowerFace, chin, 0.13);

  // Unify cranium & lower face into one serene, completely smooth human egg form
  head = smin(head, lowerFace, 0.14);

  // NO eye sockets, NO nose, NO brow ridge, NO lips — face stays completely smooth & sculptural.

  // Minimalist tucked ears so head silhouette reads naturally human when turning side to side
  vec3 ep = hsx - vec3(0.348, 0.108, -0.052);
  ep.yz = rot2(0.16) * ep.yz;
  ep.xz = rot2(-0.20) * ep.xz;
  float ear = sdEllipsoid(ep, vec3(0.036, 0.115, 0.062));
  head = smin(head, ear, 0.052);

  // Clean smooth chin-to-neck union (tighter underneath chin for a crisp soft jaw shadow)
  float jawAngle = smoothstep(-0.08, 0.18, hp.z);
  float d = smin(body, head, mix(0.11, 0.062, jawAngle));

  // Soft cavity AO strictly underneath chin & in throat hollow (clean smooth face!)
  float cChin = gauss(hp, vec3(0.0, -0.245, 0.145), vec3(5.6, 10.5, 7.2));
  float cNotch = notch;
  float cavity = clamp(cChin * 0.44 + cNotch * 0.28, 0.0, 1.0);

  return vec2(d, cavity);
}

float mapDist(vec3 p) {
  return mapBust(p).x;
}

vec3 calcNormal(vec3 p) {
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapDist(p + k.xyy * EPS) +
    k.yyx * mapDist(p + k.yyx * EPS) +
    k.yxy * mapDist(p + k.yxy * EPS) +
    k.xxx * mapDist(p + k.xxx * EPS)
  );
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 0; i < 4; i++) {
    float h = 0.04 + 0.085 * float(i);
    float d = mapDist(p + n * h);
    occ += (h - d) * sca;
    sca *= 0.65;
  }
  return clamp(1.0 - 2.1 * occ, 0.0, 1.0);
}

float softShadow(vec3 ro, vec3 rd) {
  float res = 1.0;
  float t = 0.04;
  for (int i = 0; i < 16; i++) {
    float h = mapDist(ro + rd * t);
    if (h < 0.001) return 0.24;
    res = min(res, 5.5 * h / t);
    t += clamp(h, 0.035, 0.22);
    if (t > 1.35) break;
  }
  return clamp(0.24 + 0.76 * res, 0.24, 1.0);
}

vec3 studioBackdrop(vec2 uv) {
  float r = length((uv - vec2(0.0, 0.02)) * vec2(0.86, 1.18));
  float halo = exp(-r * r * 2.55);
  float glow = exp(-r * r * 5.0) * (0.016 + uGlow * 0.032);
  vec3 outer = vec3(0.0025, 0.0028, 0.0034);
  vec3 inner = vec3(0.058, 0.062, 0.069);
  vec3 col = mix(outer, inner, halo) + vec3(glow);
  return col;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = (frag - 0.5 * uRes) / uRes.y;
  float aspect = uRes.x / max(uRes.y, 1.0);
  // Ensure full crown + shoulders breathe nicely on both tall cards and wide modal stages
  float aspectScale = mix(1.0, 1.06, clamp((aspect - 1.7) / 1.4, 0.0, 1.0));
  vec2 p = (uv / max(uZoom, 0.45)) * aspectScale;

  vec3 col = studioBackdrop(frag / uRes - 0.5);

  vec3 ro = vec3(0.0, -0.02, 4.10);
  vec3 ta = vec3(0.0, -0.04, 0.0);
  vec3 cw = normalize(ta - ro);
  vec3 cu = normalize(cross(cw, vec3(0.0, 1.0, 0.0)));
  vec3 cv = cross(cu, cw);
  vec3 rd = normalize(p.x * cu + p.y * cv + 2.24 * cw);

  float t = 1.95;
  bool hit = false;
  float cavity = 0.0;

  if (sdBounds(ro + rd * 4.05) < 0.78) {
    for (int i = 0; i < 64; i++) {
      vec3 pos = ro + rd * t;
      vec2 res = mapBust(pos);
      float d = res.x;
      if (d < EPS) {
        hit = true;
        cavity = res.y;
        break;
      }
      t += d * 0.85;
      if (t > MAX_DIST) break;
    }
  }

  if (hit) {
    vec3 pos = ro + rd * t;
    vec3 n = calcNormal(pos);
    vec3 v = -rd;

    // Fine satin polymer/clay micro-grain (resembles studio ceramic render, zero pixelation)
    float grain1 = noise3(pos * 52.0);
    float grain2 = noise3(pos * 120.0);
    float micro = grain1 * 0.65 + grain2 * 0.35 - 0.5;
    vec3 nBump = normalize(n + vec3(
      noise3(pos * 60.0 + 3.1) - 0.5,
      noise3(pos * 60.0 + 7.7) - 0.5,
      noise3(pos * 60.0 + 13.3) - 0.5
    ) * 0.011);

    // Rich cool neutral satin grey matching NectarOS logo & approved reference bust
    vec3 albedo = vec3(0.30, 0.312, 0.328) * (1.0 + micro * 0.028);

    // Three-point studio softbox lighting matching maestro_bust_front reference
    vec3 keyDir = normalize(vec3(0.60, 0.52, 0.60));
    vec3 rimLeftDir = normalize(vec3(-0.84, 0.28, -0.46));
    vec3 rimTopDir = normalize(vec3(0.14, 0.88, -0.45));
    vec3 fillDir = normalize(vec3(-0.64, -0.10, 0.76));

    float ao = calcAO(pos, n) * (1.0 - cavity * 0.48);
    float sh = softShadow(pos + n * 0.015, keyDir);

    // Velvety wrapped softbox diffuse with sculpted shadow falloff
    float keyN = dot(nBump, keyDir);
    float keyDiff = smoothstep(-0.18, 0.96, keyN) * (0.30 + 0.70 * sh);
    float fillDiff = smoothstep(-0.18, 1.0, dot(nBump, fillDir)) * 0.11;
    float hemi = (n.y * 0.5 + 0.5) * 0.13 + 0.055;

    // Soft satin sheen highlights on forehead, nose bridge, cheekbones & collarbones
    vec3 hKey = normalize(keyDir + v);
    float specWide = pow(max(dot(nBump, hKey), 0.0), 15.0) * 0.155 * sh;
    float specTight = pow(max(dot(nBump, hKey), 0.0), 50.0) * 0.072 * sh;

    // Subtle cool studio rim wrapping crown & left temple/shoulder
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    float rimL = fres * smoothstep(-0.18, 0.82, dot(n, rimLeftDir) + 0.35) * (0.26 + uGlow * 0.16);
    float rimT = fres * smoothstep(0.05, 0.90, dot(n, rimTopDir) + 0.25) * 0.22;

    vec3 surf = albedo * (hemi * ao + keyDiff * vec3(1.01, 1.00, 0.99) + fillDiff * vec3(0.84, 0.87, 0.92));
    surf *= (0.38 + 0.62 * ao);
    surf += (specWide + specTight) * vec3(0.92, 0.94, 0.98);
    surf += rimL * vec3(0.72, 0.76, 0.82);
    surf += rimT * vec3(0.80, 0.83, 0.88);

    // Subtle fade at lower edge of bust
    float bottomFade = smoothstep(-1.14, -0.76, pos.y);
    col = mix(col * 0.78, surf, 0.42 + 0.58 * bottomFade);

    // Refined studio tone mapping (preserves velvety greys without chalky blowout)
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  } else {
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
    col *= 0.54;
  }

  // Photographic anti-banding dither
  col += (hash21(frag + fract(uTime) * 7.3) - 0.5) * (1.1 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Compute smooth, natural living head motion (in radians) and subtle breathing phase.
 * Maestro holds calm centre gaze, drifts organically, and periodically looks left/right and back.
 */
export function sampleMaestroPose(timeSec, mode = 'idle') {
  const t = Number(timeSec) || 0;
  // Calm ~5.5s breathing cycle (slightly quicker when speaking or listening).
  const breathSpeed = mode === 'speaking' ? 1.42 : mode === 'listening' ? 1.24 : 1.12;
  const breath = Math.sin(t * breathSpeed);

  const cycle = ((t % 24) + 24) % 24;
  const smoothWindow = (x, a, b, c, d) => {
    const up = Math.min(1, Math.max(0, (x - a) / (b - a)));
    const dn = Math.min(1, Math.max(0, (d - x) / (d - c)));
    const sUp = up * up * (3 - 2 * up);
    const sDn = dn * dn * (3 - 2 * dn);
    return sUp * sDn;
  };

  const rightLook = smoothWindow(cycle, 2.2, 5.2, 7.6, 10.6);
  const leftLook = smoothWindow(cycle, 13.0, 16.0, 18.6, 21.6);

  const microYaw = Math.sin(t * 0.41) * 0.035 + Math.sin(t * 0.19 + 1.2) * 0.025;
  const microPitch = Math.sin(t * 0.33 + 0.4) * 0.020 + Math.cos(t * 0.17) * 0.014;
  const microRoll = Math.sin(t * 0.27 + 2.1) * 0.02;

  const activeScale = mode === 'speaking' ? 1.12 : mode === 'thinking' ? 0.65 : mode === 'listening' ? 0.72 : 1.0;
  const yaw = (rightLook * 0.44 - leftLook * 0.42) * activeScale + microYaw;
  const pitch =
    (rightLook * 0.032 - leftLook * 0.018) +
    (mode === 'thinking' ? 0.065 : mode === 'listening' ? -0.025 : 0) +
    (mode === 'speaking' ? Math.sin(t * 2.1) * 0.018 : 0) +
    breath * -0.012 + // very subtle lift on inhale
    microPitch;
  const roll = (rightLook * 0.030 - leftLook * 0.028) + microRoll;
  const glow =
    mode === 'speaking' ? 0.55 + Math.sin(t * 5.2) * 0.18 :
    mode === 'listening' ? 0.42 + Math.sin(t * 3.0) * 0.12 :
    mode === 'thinking' ? 0.3 + Math.sin(t * 2.0) * 0.14 :
    0.0;

  return { yaw, pitch, roll, breath, glow };
}
