<script setup>
// Ten thousand agents around the Yang–Mills mass gap, each a point of light.
// The problem is drawn as lattice gauge theory sees it: a ball of space-time
// sites, lit by instantons, exact solutions of the Yang–Mills equations. Groups
// are made of smaller groups, and those of smaller ones. Signals travel within
// a group, between groups and to the problem. Some
// agents of every group then gather above it: a new direction. The dark page
// adds their light to the sky; the light page takes their ink from the paper.
// A drag turns the scene.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useData } from 'vitepress';

// Where the camera looks: the whole scene, or a closer part of it behind a
// demo, which is drawn complete and without the label.
const props = defineProps({
  zoom: { type: Number, default: 1 },
  x: { type: Number, default: 0 },
  y: { type: Number, default: -0.47 },
  backdrop: Boolean,
});
const canvas = ref(null);
const born = ref({ opacity: 0 });
const { isDark } = useData();
let stop = () => {};

const CORAL = [1, 0.5, 0.34];
const BLUE = [0.38, 0.6, 1];
const MINT = [0.25, 0.88, 0.68];
const GOLD = [1, 0.78, 0.32];
const TURQUOISE = [0.22, 0.76, 0.95];
const MODELS = [CORAL, BLUE, MINT, GOLD, TURQUOISE];

const GROUPS = [
  { at: [-2.6, 0.2, 1.7], hue: CORAL },
  { at: [-4.1, -0.15, -0.3], hue: BLUE },
  { at: [-2.5, 0.35, -2.4], hue: MINT },
  { at: [0.3, 0.5, -3.3], hue: CORAL },
  { at: [2.9, 0.1, -2.1], hue: GOLD },
  { at: [4.2, 0.3, 0.1], hue: MINT },
  { at: [2.5, -0.1, 1.9], hue: BLUE },
  { at: [-0.2, -0.25, 2.4], hue: TURQUOISE },
];
const SITES = 19;
const HALF = 1;
// The lattice is turned so that its rows do not line up with the view.
const TURN = 0.55;
// Each instanton: its center in space, then in Euclidean time, and its size.
const PERIOD = 3;
const INSTANTONS = [
  [-0.45, 0.35, 0.3, 0.0, 0.5],
  [0.45, -0.35, 0.4, 0.4, 0.44],
  [0.3, 0.5, -0.3, 0.9, 0.48],
  [-0.4, -0.45, -0.1, 1.35, 0.52],
  [0.55, 0.15, 0.1, 1.8, 0.42],
  [-0.1, 0.0, 0.5, 2.3, 0.5],
];
// The action density of one, up to a constant: rho^4 / (x^2 + rho^2)^4,
// scaled to 1 at its center.
const DENSITY = INSTANTONS.map(
  ([x, y, z, t, rho]) =>
    `+ density(vec4(a_offset - vec3(${x}, ${y}, ${z}), wrap(u_time * 0.16 - ${t.toFixed(2)})), ${rho * rho})`,
).join('\n      ');
const GROUP_POINTS = 1250;
// The new group: where it forms, and how many each group sends.
const NEW = [1.6, 1.35, 0.7];
const NEW_HUE = [1, 0.74, 0.28];
const RECRUITS = 13;
const TILT = 0.34;
const CAMERA = 8.2;

const VIEW = `
uniform float u_time, u_spin, u_focal, u_aspect, u_px, u_light, u_x, u_y, u_tilt;
varying vec4 v_color;
void project(vec3 p, float size, vec3 color, float alpha) {
  float c = cos(u_spin), s = sin(u_spin);
  p = vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
  float ct = cos(u_tilt), st = sin(u_tilt);
  p = vec3(p.x, ct * p.y - st * p.z, st * p.y + ct * p.z);
  float depth = ${CAMERA.toFixed(1)} - p.z;
  float blur = abs(depth - 6.8) * 0.42;
  gl_Position = vec4(p.x * u_focal / u_aspect + u_x * depth, p.y * u_focal + u_y * depth, 0.0, depth);
  gl_PointSize = max(1.5, (size + blur) * u_px / depth);
  v_color = vec4(color, alpha * size * size / ((size + blur) * (size + blur)));
}`;
const AGENTS = `
attribute vec3 a_center, a_offset, a_color, a_next;
attribute vec4 a_seed;
uniform float u_born;
${VIEW}
float wrap(float t) {
  return mod(t + ${(PERIOD / 2).toFixed(1)}, ${PERIOD.toFixed(1)}) - ${(PERIOD / 2).toFixed(1)};
}
float density(vec4 x, float rho2) {
  float f = rho2 / (dot(x, x) + rho2);
  return f * f * f * f;
}
void main() {
  if (a_seed.w > 0.5) {
    float s = min(1.0, 1.25 * (0.0
      ${DENSITY}));
    // The square root shows the faint outer part of each one.
    float glow = smoothstep(0.05, 0.7, sqrt(s));
    vec3 color = mix(
      mix(vec3(0.2, 0.36, 0.72), vec3(1.0, 0.84, 0.6), glow),
      mix(vec3(0.4, 0.54, 0.82), vec3(0.86, 0.6, 0.12), glow),
      u_light);
    project(a_offset, 1.6 + 3.2 * glow, color, 0.55 + 0.45 * glow);
    return;
  }
  vec3 drift = 0.02 * sin(u_time * (0.3 + a_seed.yzx * 0.5) + a_seed.xyz * 60.0);
  float think = pow(0.5 + 0.5 * sin(u_time * (0.5 + a_seed.x * 1.6) + a_seed.y * 60.0), 5.0);
  if (a_seed.w < -0.5) {
    float shown = a_seed.w < -1.5 ? smoothstep(0.35, 1.0, u_born) * 2.6 : 1.0;
    project(a_center + a_offset, 34.0 + 30.0 * a_seed.z, a_color, 0.018 * shown);
    return;
  }
vec3 place = a_center + a_offset;
  vec3 color = a_color;
  float joined = 0.0;
  if (dot(a_next, a_next) > 0.0) {
    float t = smoothstep(0.0, 1.0, clamp(u_born * 1.7 - a_seed.x * 0.7, 0.0, 1.0));
    joined = t;
    float turn = (1.0 - t) * 2.2;
    vec3 way = place - a_next;
    way.xz = mat2(cos(turn * t), sin(turn * t), -sin(turn * t), cos(turn * t)) * way.xz;
    place = a_next + way * (1.0 - t);
    place.y += 0.5 * sin(3.1416 * t);
    color = mix(color, vec3(1.0, 0.74, 0.28), 0.65 * t) + 0.5 * sin(3.1416 * t) * (1.0 - u_light);
  }
  project(place + drift, 1.0 + 3.2 * joined + a_seed.z * a_seed.z * 1.5 + think * 1.3, color + think * mix(0.3, -0.25, u_light), 0.42 + 0.4 * joined + think * 0.5);
}`;
const SIGNALS = `
attribute vec3 a_from, a_bend, a_to, a_color;
attribute vec4 a_seed;
uniform float u_show;
${VIEW}
void main() {
  float moving = a_seed.w;
  float t = moving > 0.0 ? fract(a_seed.x + u_time * moving - a_seed.y * 0.07) : a_seed.x;
  vec3 p = mix(mix(a_from, a_bend, t), mix(a_bend, a_to, t), t);
  float fade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
  float tail = (1.0 - a_seed.y) * (1.0 - a_seed.y);
  project(p, moving > 0.0 ? 0.9 + 1.7 * tail : 0.8, mix(a_color, vec3(1.0 - u_light), moving > 0.0 ? 0.45 * tail : 0.0), u_show * fade * (moving > 0.0 ? 0.9 * tail : 0.2));
}`;
const GLOW = `
precision highp float;
varying vec4 v_color;
uniform float u_light;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float g = exp(-d * d * 60.0) + 0.3 * exp(-d * d * 16.0) * smoothstep(0.5, 0.3, d);
  vec3 color = clamp(v_color.rgb, 0.0, 1.0);
  gl_FragColor = vec4(mix(v_color.rgb, (1.0 - color) * 1.25, u_light) * v_color.a * g, 1.0);
}`;

// A fixed seed, so every visit draws the same society.
function randomFrom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildScene() {
  const random = randomFrom(11);
  const normal = () =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(6.2832 * random());
  const near = (p, r) => p.map((v) => v + normal() * r);
  const add = (a, b) => a.map((v, i) => v + b[i]);
  const agents = [];
  const signals = [];

  const site = (i) => HALF * ((2 * i) / (SITES - 1) - 1);
  for (let x = 0; x < SITES; x++)
    for (let y = 0; y < SITES; y++)
      for (let z = 0; z < SITES; z++) {
        const [a, b] = [site(x), site(z)];
        if (Math.hypot(a, b, site(y)) > HALF) continue;
        agents.push(0, 0, 0);
        agents.push(a * Math.cos(TURN) + b * Math.sin(TURN), site(y));
        agents.push(b * Math.cos(TURN) - a * Math.sin(TURN));
        agents.push(1, 1, 1, 0, 0, 0);
        agents.push(random(), random(), random(), 1);
      }

  for (let i = 0; i < 5; i++)
    agents.push(
      0,
      0,
      0,
      ...near([0, 0, 0], 0.12),
      1,
      0.66,
      0.42,
      0,
      0,
      0,
      0,
      0,
      2.2,
      -1,
    );

  const wire = (from, to, lift, color, dust, packets, into = signals) => {
    const bend = from.map(
      (v, i) => (v + to[i]) / 2 + (i === 1 ? lift : normal() * 0.18),
    );
    for (let i = 0; i < dust; i++)
      into.push(...from, ...bend, ...to, ...color, i / dust, 0, 0, 0);
    for (let k = 0; k < packets; k++) {
      const phase = random();
      const speed = 0.06 + random() * 0.1;
      for (let i = 0; i < 16; i++)
        signals.push(
          ...from,
          ...bend,
          ...to,
          ...color,
          phase,
          i / 16,
          0,
          speed,
        );
    }
  };

  const newTeams = Array.from({ length: 7 }, () => near(NEW, 0.27));
  for (const team of newTeams)
    for (let i = 0; i < 4; i++)
      agents.push(
        0,
        0,
        0,
        ...near(team, 0.1),
        ...NEW_HUE,
        0,
        0,
        0,
        0,
        0,
        random() * 0.6,
        -2,
      );

  for (const { at, hue } of GROUPS) {
    const teams = Array.from({ length: 7 }, () =>
      near([0, 0, 0], 0.48).map((v, i) => (i === 1 ? v * 0.7 : v)),
    );
    const pairs = teams.map((team) =>
      Array.from({ length: 6 }, () => near(team, 0.17)),
    );
    for (let i = 0; i < GROUP_POINTS; i++) {
      const pair = pairs[i % 7][(i * 5) % 6];
      const color =
        random() < 0.62 ? hue : MODELS[Math.floor(random() * MODELS.length)];
      agents.push(
        ...at,
        ...near(pair, random() < 0.75 ? 0.045 : 0.2),
        ...color,
      );
      agents.push(...(i < RECRUITS ? near(newTeams[i % 7], 0.09) : [0, 0, 0]));
      agents.push(random(), random(), random(), 0);
    }
    // Haze, which gives a group its body.
    for (const team of teams)
      for (let i = 0; i < 5; i++)
        agents.push(
          ...at,
          ...near(team, 0.15),
          ...hue,
          0,
          0,
          0,
          random(),
          random(),
          random(),
          -1,
        );
    for (const team of teams) {
      wire(add(at, team), at, 0.1, hue, 14, 1);
      const surface = at.map(
        (v) => (v / Math.hypot(...at)) * 1.02 + normal() * 0.22,
      );
      wire(add(at, team), surface, 0.55 + random() * 0.5, hue, 70, 1);
    }
  }
  for (const [i, group] of GROUPS.entries()) {
    const next = GROUPS[(i + 1) % GROUPS.length];
    for (let k = 0; k < 4; k++)
      wire(
        near(group.at, 0.25),
        near(next.at, 0.25),
        0.25 + random() * 0.4,
        group.hue,
        80,
        1,
      );
  }
  const newSignals = [];
  for (const group of GROUPS)
    wire(
      near(group.at, 0.2),
      near(NEW, 0.12),
      0.7,
      group.hue,
      60,
      1,
      newSignals,
    );
  for (const team of newTeams)
    wire(near([0.45, 0.85, 0.2], 0.12), team, 0.15, NEW_HUE, 20, 1, newSignals);
  return {
    agents: new Float32Array(agents),
    signals: new Float32Array(signals),
    newSignals: new Float32Array(newSignals),
  };
}

function start(el) {
  const gl = el.getContext('webgl', { alpha: false, antialias: false });
  if (!gl) return () => {};
  const program = (vertex) => {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, `precision highp float;${vertex}`],
      [gl.FRAGMENT_SHADER, GLOW],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(p) || 'A shader failed to compile.');
    return p;
  };
  const scene = buildScene();
  const layer = (vertex, data, fields) => {
    const p = program(vertex);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = fields.reduce((sum, [, size]) => sum + size, 0);
    return (uniforms) => {
      gl.useProgram(p);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      let offset = 0;
      for (const [name, size] of fields) {
        const at = gl.getAttribLocation(p, name);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(
          at,
          size,
          gl.FLOAT,
          false,
          stride * 4,
          offset * 4,
        );
        offset += size;
      }
      for (const [name, value] of Object.entries(uniforms))
        gl.uniform1f(gl.getUniformLocation(p, name), value);
      gl.drawArrays(gl.POINTS, 0, data.length / stride);
    };
  };
  const drawAgents = layer(AGENTS, scene.agents, [
    ['a_center', 3],
    ['a_offset', 3],
    ['a_color', 3],
    ['a_next', 3],
    ['a_seed', 4],
  ]);
  const signalFields = [
    ['a_from', 3],
    ['a_bend', 3],
    ['a_to', 3],
    ['a_color', 3],
    ['a_seed', 4],
  ];
  const drawSignals = layer(SIGNALS, scene.signals, signalFields);
  const drawNewSignals = layer(SIGNALS, scene.newSignals, signalFields);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.disable(gl.DEPTH_TEST);

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const began = performance.now();
  let frame = 0;
  // How far the reader has turned the scene, and how fast it still turns.
  const turned = { spin: 0, tilt: 0, spinning: 0, tilting: 0 };
  let held = null;
  const grab = (event) => {
    held = { x: event.clientX, y: event.clientY };
    el.setPointerCapture(event.pointerId);
  };
  const drag = (event) => {
    if (!held) return;
    turned.spinning = (event.clientX - held.x) * 0.005;
    turned.tilting = (event.clientY - held.y) * 0.004;
    held = { x: event.clientX, y: event.clientY };
    turn();
    if (still) requestAnimationFrame(draw);
  };
  const turn = () => {
    turned.spin += turned.spinning;
    turned.tilt = Math.min(1.1, Math.max(-0.9, turned.tilt + turned.tilting));
  };
  const release = () => {
    held = null;
  };
  if (!props.backdrop) {
    el.addEventListener('pointerdown', grab);
    el.addEventListener('pointermove', drag);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }
  const draw = (now) => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const { clientWidth, clientHeight } = el;
    const width = Math.round(clientWidth * ratio);
    const height = Math.round(clientHeight * ratio);
    if (el.width !== width || el.height !== height) {
      el.width = width;
      el.height = height;
    }
    const elapsed = (now - began) / 1000;
    const time = still ? 24 : 14 + elapsed;
    const aspect = width / height;
    const focal = 2.05 * props.zoom * Math.min(1, Math.max(0.52, aspect / 1.5));
    if (held) {
      // A hand that rests before letting go leaves the scene at rest.
      turned.spinning *= 0.8;
      turned.tilting *= 0.8;
    } else if (!still) {
      turned.spinning *= 0.95;
      turned.tilting *= 0.95;
      turn();
    }
    const spin = time * 0.02 - 0.2 + turned.spin;
    const tilt = TILT + turned.tilt;
    gl.viewport(0, 0, width, height);
    const light = !isDark.value;
    gl.blendEquation(light ? gl.FUNC_REVERSE_SUBTRACT : gl.FUNC_ADD);
    if (light) gl.clearColor(0.984, 0.98, 0.973, 1);
    else gl.clearColor(0.043, 0.055, 0.11, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const uniforms = {
      u_time: time,
      u_light: light ? 1 : 0,
      u_spin: spin,
      u_tilt: tilt,
      u_focal: focal,
      u_aspect: aspect,
      u_x: props.x,
      u_y: props.y,
      u_px: height * 0.0135 * focal,
    };
    const progress =
      still || props.backdrop
        ? 1
        : Math.min(1, Math.max(0, (elapsed - 2.5) / 7));
    drawSignals({ ...uniforms, u_show: 1 });
    drawNewSignals({ ...uniforms, u_show: Math.max(0, progress * 2 - 1) });
    drawAgents({
      ...uniforms,
      u_born: progress,
    });
    // The label follows the new group.
    const [x, y, z] = NEW;
    const rx = Math.cos(spin) * x + Math.sin(spin) * z;
    const rz = Math.cos(spin) * z - Math.sin(spin) * x;
    const depth = CAMERA - (Math.sin(tilt) * y + Math.cos(tilt) * rz);
    const ry = Math.cos(tilt) * y - Math.sin(tilt) * rz;
    born.value = {
      left: `clamp(8.5rem, ${50 + (50 * rx * focal) / aspect / depth}%, 100% - 8.5rem)`,
      top: `${50 - 50 * ((ry * focal) / depth + props.y)}%`,
      opacity: Math.max(0, progress * 3 - 2),
    };
    if (!still) frame = requestAnimationFrame(draw);
  };
  const visible = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry.isIntersecting) frame = requestAnimationFrame(draw);
  });
  visible.observe(el);
  const resized = new ResizeObserver(
    () => still && requestAnimationFrame(draw),
  );
  resized.observe(el);
  const themed = watch(isDark, () => still && requestAnimationFrame(draw));
  return () => {
    themed();
    visible.disconnect();
    resized.disconnect();
    cancelAnimationFrame(frame);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

onMounted(() => {
  stop = start(canvas.value);
});
onBeforeUnmount(() => stop());
</script>

<template>
  <div
    class="field"
    :class="{ backdrop }"
    :aria-hidden="backdrop"
    role="img"
    aria-label="Ten thousand points of light, each an agent, in groups made of smaller groups. Signals pass between them and toward a lattice at the center, where instantons of the Yang–Mills field light up and fade. Some agents of every group gather above it into a new group."
  >
    <canvas ref="canvas"></canvas>
    <div class="grain"></div>
    <p v-if="!backdrop" class="new" :style="born">
      <strong>A new direction opens</strong>
      104 agents join it
    </p>
  </div>
</template>

<style scoped>
.field {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--sky);
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  touch-action: pan-y;
}
canvas:active {
  cursor: grabbing;
}
.backdrop canvas {
  cursor: auto;
}
.new,
.grain {
  pointer-events: none;
}
.new {
  position: absolute;
  width: 17rem;
  margin: 0;
  font-size: 0.85rem;
  line-height: 1.4;
  color: var(--new);
  text-align: center;
  text-shadow:
    0 0 6px var(--sky),
    0 0 14px var(--sky);
  transform: translate(-50%, calc(-100% - 7.25rem));
}
.new strong {
  display: block;
  font-size: 1.35rem;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.01em;
}
/* Film grain, and a darker edge behind the headline. */
.grain {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(var(--sky), transparent 42%),
    linear-gradient(transparent 82%, var(--sky) 97%);
}
.grain::after {
  position: absolute;
  inset: 0;
  content: '';
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .5 0'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23n)'/%3E%3C/svg%3E");
  filter: invert(1);
  mask-image: linear-gradient(transparent, #000 30%, #000 60%, transparent 95%);
  opacity: 0.035;
}
.dark .grain::after {
  filter: none;
  opacity: 0.1;
}
</style>
