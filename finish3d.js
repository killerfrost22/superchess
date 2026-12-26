// The checkmate finisher in 3D (SPEC §3): the whole board as a solid model, drawn with plain WebGL and no library.
// Finish3D(canvas) returns the scene, or null where the browser has no WebGL (the page then plays its flat finisher):
//   load(o)  one checkmate: the pieces, the mated king, the pieces giving check, the colours and the timing (see below)
//   draw(t)  the picture `t` ms from the start; any time in any order, so whatever moves the clock moves the scene
//   size(px) the canvas in pixels, each way
//   settle() waits until the picture is drawn
// Like engine.js it is ONE self-contained function (build.js inlines it into index.html): nothing here reads the page or
// changes the game. Units are squares: x to the right, y up, z towards the viewer, with the middle of the board at 0, 0, 0 and
// the squares' tops at y = 0.
function Finish3D(canvas) {
  'use strict';
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, stencil: true, powerPreference: 'high-performance' });
<<<<<<< HEAD
  if (!gl) return null;
=======
  if (!gl?.getContextAttributes()?.stencil) return null; // the reflections need the squares' stencil
>>>>>>> origin/feature/finish-3d

  /* ---------- numbers ---------- */
  const { PI, sin, cos, tan, atan2, abs, min, max, exp, hypot, round, floor } = Math;
  const clamp = (x, a, b) => min(b, max(a, x)), mix = (a, b, k) => a + (b - a) * k;
  // how far `t` is from a to b, 0 to 1, then eased
  const span = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
  const soft = (k) => k * k * (3 - 2 * k), easeOut = (k) => 1 - (1 - k) ** 3, easeIn = (k) => k * k * k;
  const smooth = (t, a, b) => soft(span(t, a, b));
  // the value at `t` of keys [ms, value, ease to it]
  const keyed = (t, ks) => {
    if (t <= ks[0][0]) return ks[0][1];
    for (let i = 1; i < ks.length; i++) if (t < ks[i][0]) return mix(ks[i - 1][1], ks[i][1], (ks[i][2] || soft)(span(t, ks[i - 1][0], ks[i][0])));
    return ks[ks.length - 1][1];
  };
  // the same "random" number for the same i each time
  const rnd = (i) => { const v = sin(i * 12.9898 + 4.1) * 43758.5453; return v - floor(v); };
  const norm = (a) => { const l = hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // 4 by 4 matrices, column by column as WebGL takes them
  const mul = (a, b) => {
    const o = new Float32Array(16);
    for (let c = 0; c < 16; c += 4) for (let r = 0; r < 4; r++) o[c + r] = a[r] * b[c] + a[r + 4] * b[c + 1] + a[r + 8] * b[c + 2] + a[r + 12] * b[c + 3];
    return o;
  };
  const shift = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  const turn = ([x, y, z], a) => {
    const c = cos(a), s = sin(a), k = 1 - c;
    return new Float32Array([x * x * k + c, x * y * k + z * s, x * z * k - y * s, 0, x * y * k - z * s, y * y * k + c, y * z * k + x * s, 0, x * z * k + y * s, y * z * k - x * s, z * z * k + c, 0, 0, 0, 0, 1]);
  };
  const chain = (...m) => m.reduce(mul);
  // the view from `eye` along its own right, up and back
  const look = (eye, r, u, b) => new Float32Array([r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0, -dot(r, eye), -dot(u, eye), -dot(b, eye), 1]);
  const UP = [0, 1, 0];

  /* ---------- shapes ---------- */
  // A shape is a list of corners (place, normal, how open to the light it is, material) and the triangles between them.
  // Materials: 0 the piece's own, 1 dark (an eye, the bishop's cut), 2 the felt under its foot; on the board, the square's
  // number, 64 the frame, 65 brass.
  const shape = () => ({ v: [], i: [] });
  const corner = (m, p, n, ao, mat) => { m.v.push(p[0], p[1], p[2], n[0], n[1], n[2], ao, mat); return m.v.length / 8 - 1; };
  // triangles between rows of `w` corners each, starting at corner `at`
  const weave = (m, at, rows, w) => {
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < w - 1; c++) { const a = at + r * w + c, b = a + w; m.i.push(a, b, a + 1, a + 1, b, b + 1); }
  };
  // A smooth curve through points [a, b], split where a point is marked as a crease ([a, b, 1])
  const curve = (pts, k = 2) => {
    const runs = [];
    let run = [];
    for (const p of pts) { run.push(p); if (p.length === 3 && p[2] && run.length > 1) { runs.push(run); run = [p]; } }
    if (run.length > 1) runs.push(run);
    return runs.map((q) => {
      if (q.length < 3) return q;
      const out = [];
      for (let i = 0; i < q.length - 1; i++) {
        const a = q[max(0, i - 1)], b = q[i], c = q[i + 1], d = q[min(q.length - 1, i + 2)];
        for (let j = 0; j < k; j++) {
          const t = j / k;
          out.push(b.map((_, n) => .5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t)));
        }
      }
      out.push(q[q.length - 1]);
      return out;
    });
  };
  // An outline [radius, height] carried round a loop: a turned piece round a circle, the frame round a rounded square.
  // Each stop of the loop is [how a radius becomes x, z, and the direction it faces].
  const sweep = (m, runs, loop, mat, near = []) => {
    for (const run of runs) {
      const at = m.v.length / 8;
      run.forEach((p, j) => {
        const a = run[max(0, j - 1)], b = run[min(run.length - 1, j + 1)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const n = [(b[1] - a[1]) / l, (a[0] - b[0]) / l];
        // how much of the light the rest of the outline hides, above and below: a groove is darker than a rim
        let hi = 0, lo = 0;
        for (const q of near) {
          const dy = q[1] - p[1];
          if (dy > .004 && dy < .5) hi = max(hi, atan2(q[0] - p[0], dy)); else if (dy < -.004 && dy > -.5) lo = max(lo, atan2(q[0] - p[0], -dy));
        }
        for (const s of loop) { const [x, z] = s.at(max(0, p[0])); corner(m, [x, p[1], z], [s.n[0] * n[0], n[1], s.n[1] * n[0]], 1 - .36 * (hi + lo), mat); }
      });
      weave(m, at, run.length, loop.length);
    }
  };
  const circle = (n, x = 0, z = 0) => Array.from({ length: n + 1 }, (_, i) => { const a = i / n * 2 * PI, c = cos(a), s = sin(a); return { at: (r) => [x + r * c, z + r * s], n: [c, s] }; });
  const turned = (m, pts, n = 26) => curve(pts).forEach((run, i) => sweep(m, [run], circle(n), i ? 0 : 2, i ? pts : []));
  const ball = (m, x, y, z, r, mat = 0, n = 12) => sweep(m, [Array.from({ length: 7 }, (_, i) => { const a = i / 6 * PI; return [r * sin(a), y - r * cos(a)]; })], circle(n, x, z), mat);
  // a block with rounded edges
  const block = (m, c, h, b, mat, ao = 1) => {
    for (let f = 0; f < 6; f++) {
      const ax = f >> 1, u = (ax + 1) % 3, w = (ax + 2) % 3, at = m.v.length / 8;
      for (let i = 0; i < 16; i++) {
        const p = [0, 0, 0], g = (h2, k) => [-h2, b - h2, h2 - b, h2][k];
        p[ax] = f & 1 ? h[ax] : -h[ax]; p[u] = g(h[u], i & 3); p[w] = g(h[w], i >> 2);
        const inn = p.map((v, k) => clamp(v, b - h[k], h[k] - b)), n = norm(p.map((v, k) => v - inn[k]));
        corner(m, inn.map((v, k) => c[k] + v + b * n[k]), n, ao, mat);
      }
      weave(m, at, 4, 4);
    }
  };
  // A body shaped round a spine, for the knight: each stop [front x, y, back x, y, half its width], rounded between them
  const body = (m, stops, z = 0, n = 18) => {
    const rows = curve(stops, 3)[0], at = m.v.length / 8, P = [];
    for (const [fx, fy, bx, by, w] of rows) for (let i = 0; i <= n; i++) {
      const a = i / n * 2 * PI, c = cos(a), s = sin(a), k = Math.sign(c) * abs(c) ** .85;
      P.push([(fx + bx) / 2 + (fx - bx) / 2 * k, (fy + by) / 2 + (fy - by) / 2 * k, z + max(.002, w) * Math.sign(s) * abs(s) ** .8]);
    }
    const W = n + 1;
    rows.forEach((s, r) => {
      const mid = [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2, z];
      for (let i = 0; i <= n; i++) {
        const p = P[r * W + i], a = P[r * W + (i + n - 1) % n], b = P[r * W + (i + 1) % n], c = P[max(0, r - 1) * W + i], d = P[min(rows.length - 1, r + 1) * W + i];
        let q = norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - c[0], d[1] - c[1], d[2] - c[2]]));
        if (dot(q, [p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]]) < 0) q = q.map((v) => -v);
        corner(m, p, q, 1, 0);
      }
    });
    weave(m, at, rows.length, W);
  };

  const FOOT = [[0, 0, 1], [.335, 0, 1], [.366, .014], [.37, .068], [.35, .096, 1], [.322, .102], [.332, .132], [.32, .168], [.284, .19, 1]];
  const PIECES = {
    P(m) {
      turned(m, [...FOOT.map(([r, y, c]) => [r * .86, y * .9, c]), [.226, .178], [.176, .25], [.126, .37], [.106, .5], [.11, .55, 1], [.168, .562], [.18, .584], [.168, .606, 1], [.1, .614, 1],
        [.128, .66], [.15, .735], [.139, .81], [.1, .862], [.05, .888], [0, .894]], 24);
    },
    R(m) {
      turned(m, [...FOOT, [.262, .196], [.226, .26], [.196, .42], [.186, .56], [.194, .64], [.236, .686, 1], [.262, .7], [.27, .72], [.27, .89, 1], [.196, .89, 1], [.19, .82, 1], [0, .82]]);
      // the battlements
      for (let k = 0; k < 6; k++) {
        const a0 = (k + .17) / 6 * 2 * PI, a1 = (k + .83) / 6 * 2 * PI, arc = Array.from({ length: 6 }, (_, i) => mix(a0, a1, i / 5));
        const wall = (r, y0, y1, f) => { const at = m.v.length / 8; for (const y of [y0, y1]) for (const a of arc) corner(m, [r * cos(a), y, r * sin(a)], [f * cos(a), 0, f * sin(a)], 1, 0); weave(m, at, 2, 6); };
        wall(.27, .885, .985, 1); wall(.196, .885, .985, -1);
        const top = m.v.length / 8;
        for (const r of [.196, .27]) for (const a of arc) corner(m, [r * cos(a), .985, r * sin(a)], UP, 1, 0);
        weave(m, top, 2, 6);
        for (const [a, f] of [[a0, -1], [a1, 1]]) {
          const at = m.v.length / 8;
          for (const y of [.885, .985]) for (const r of [.196, .27]) corner(m, [r * cos(a), y, r * sin(a)], [-f * sin(a), 0, f * cos(a)], .8, 0);
          weave(m, at, 2, 2);
        }
      }
    },
    N(m) {
      turned(m, [...FOOT, [.262, .196], [.25, .225], [.235, .24, 1], [0, .245]]);
      const X = (x) => (50 - x) * .0125, Y = (y) => .2 + (74 - y) * .0163;
      const S = (fx, fy, bx, by, w) => [X(fx), Y(fy), X(bx), Y(by), w];
      body(m, [S(32, 76, 70, 76, .19), S(32.4, 70, 71.5, 69, .178), S(34, 63, 73.4, 60, .158), S(38.6, 57, 73.4, 49, .142), S(41.6, 53.4, 70.6, 38.6, .13), S(41, 52.6, 64, 28.6, .122), S(38.6, 53.6, 55, 22.4, .118),
        S(35, 55.6, 45, 20.6, .116), S(31, 57.6, 36.6, 25.6, .112), S(27, 59, 31.6, 33, .1), S(23, 58.8, 26.6, 39.6, .088), S(19.4, 57, 21.8, 44, .08), S(17, 53.6, 18.4, 47.4, .062), S(16.8, 51.6, 17, 50, .02)]);
      // the mane, a scalloped crest down the back
      body(m, [[46, 19.6], [53, 20], [59.6, 23.4], [65.4, 28.8], [70, 35.6], [73, 43], [74.8, 51], [74.8, 59], [73.4, 67], [71.4, 73]].map(([x, y], i) => {
        const a = atan2(y - 52, x - 46), o = i % 2 ? 3 : .4;
        return S(x - 9 * cos(a), y - 9 * sin(a), x + o * cos(a), y + o * sin(a), i ? .042 : .02);
      }), 0, 12);
      for (const s of [-1, 1]) {
        body(m, [S(36.4, 27, 46, 23.6, .045), S(36.4, 21, 43.4, 20, .034), S(37.8, 13.6, 39, 13.4, .004)], s * .062, 10); // the ears
        ball(m, X(34), Y(35.6), s * .1, .021, 1, 8);
        ball(m, X(20.4), Y(49.6), s * .066, .012, 1, 8);
      }
    },
    B(m) {
      const top = [[.102, .782], [.136, .832], [.162, .91], [.158, .985], [.126, 1.07], [.078, 1.14], [.034, 1.182], [.026, 1.19, 1]];
      turned(m, [...FOOT, [.262, .196], [.216, .26], [.15, .4], [.116, .56], [.108, .67], [.116, .71, 1], [.176, .722], [.188, .742], [.176, .762, 1], [.1, .772, 1], ...top, [0, 1.192]]);
      ball(m, 0, 1.222, 0, .038);
      // the cut in the mitre: a dark band just over its surface, where a slanting plane meets it
      const line = curve(top)[0], R = (y) => { for (let i = 1; i < line.length; i++) if (y <= line[i][1]) return mix(line[i - 1][0], line[i][0], span(y, line[i - 1][1], line[i][1])); return 0; };
      const at = m.v.length / 8;
      for (const o of [-.017, .017]) for (let i = 0; i <= 14; i++) {
        const a = mix(-1.25, 1.25, i / 14);
        let y = .95;
        for (let j = 0; j < 12; j++) y = .925 + o + .85 * R(y) * cos(a) * .9;
        const r = R(y) + .003;
        corner(m, [r * cos(a + .5), y, r * sin(a + .5)], [cos(a + .5), .2, sin(a + .5)], 1, 1);
      }
      weave(m, at, 2, 15);
    },
    Q(m) {
      turned(m, [...FOOT, [.262, .196], [.222, .262], [.164, .4], [.128, .58], [.114, .76], [.12, .84, 1], [.19, .853], [.204, .876], [.19, .899, 1], [.146, .906], [.154, .93], [.14, .95, 1],
        [.124, .96], [.14, 1.04], [.186, 1.15], [.222, 1.206], [.224, 1.222, 1], [.196, 1.226, 1], [.15, 1.19], [.1, 1.205], [.05, 1.24], [0, 1.25]]);
      for (let k = 0; k < 9; k++) ball(m, .208 * cos(k / 9 * 2 * PI), 1.238, .208 * sin(k / 9 * 2 * PI), .034, 0, 8);
      ball(m, 0, 1.278, 0, .052);
    },
    K(m) {
      turned(m, [...FOOT, [.262, .196], [.228, .262], [.172, .4], [.136, .6], [.122, .8], [.13, .9, 1], [.2, .914], [.214, .938], [.2, .962, 1], [.152, .97], [.162, .994], [.148, 1.016, 1],
        [.13, 1.026], [.144, 1.1], [.186, 1.22], [.214, 1.284], [.212, 1.31, 1], [.19, 1.318], [.13, 1.352], [.06, 1.376], [0, 1.382]]);
      ball(m, 0, 1.392, 0, .042);
      block(m, [0, 1.5, 0], [.031, .105, .027], .01, 0);
      block(m, [0, 1.516, 0], [.09, .031, .027], .01, 0);
    }
  };

  /* ---------- drawing programs ---------- */
  const build = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, 'precision highp float;\n' + src); gl.compileShader(s); return s; };
  const program = (vs, fs) => {
    const p = gl.createProgram(), v = build(gl.VERTEX_SHADER, vs), f = build(gl.FRAGMENT_SHADER, fs), u = {};
    gl.attachShader(p, v); gl.attachShader(p, f);
    ['aP', 'aN', 'aX'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn('Finish3D:', gl.getShaderInfoLog(v), gl.getShaderInfoLog(f), gl.getProgramInfoLog(p)); return null; }
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  };
  const SUN = norm([-.52, .9, .34]), SHADOW = 1024;
  const vec = (a) => 'vec3(' + a.map((x) => x.toFixed(4)).join() + ')';
  // The light: a warm lamp up to the left with shadows, a cooler one behind for the pieces' edges, the room's glow mirrored in
  // the polish, the flash of the blow, and the dark that closes in round the king. uLit fades from the page's flat colours to it.
  const LIGHT = `
uniform vec3 uEye, uFlashC, uKing; uniform sampler2D uShade; uniform float uLit, uFlash, uDark;
float depthOf(vec4 c) { return dot(c, vec4(1., 1. / 255., 1. / 65025., 1. / 16581375.)); }
float sunlight(vec3 s) {
  float n = 0.;
  for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) n += step(s.z, depthOf(texture2D(uShade, s.xy + vec2(x, y) * 1.25 / ${SHADOW}.)));
  return n / 9.;
}
vec3 room(vec3 r) {
  vec3 c = mix(vec3(.045, .012, .016), vec3(.2, .14, .13), smoothstep(-.35, .9, r.y));
  c += vec3(2.1, 1.85, 1.5) * smoothstep(.8, .9, dot(r, normalize(vec3(-.62, .7, .35))));
<<<<<<< HEAD
  return c + vec3(.55, .62, .8) * smoothstep(.16, .04, abs(r.x - .62)) * smoothstep(.02, .3, r.y) * smoothstep(.2, -.2, r.z);
=======
  return c + vec3(.55, .62, .8) * (1. - smoothstep(.04, .16, abs(r.x - .62))) * smoothstep(.02, .3, r.y) * (1. - smoothstep(-.2, .2, r.z));
>>>>>>> origin/feature/finish-3d
}
vec3 light(vec3 base, vec3 n, vec3 p, float rough, float shine, float metal, float ao, float sun) {
  const vec3 L = ${vec(SUN)}, B = ${vec(norm([.6, .5, -.72]))};
  vec3 v = normalize(uEye - p), h = normalize(L + v), f0 = mix(vec3(.045), base, metal);
<<<<<<< HEAD
  float nv = max(dot(n, v), .001), nl = dot(n, L), nh = max(dot(n, h), 0.), a = rough * rough, a2 = a * a;
=======
  float nv = clamp(dot(n, v), .001, 1.), nl = dot(n, L), nh = max(dot(n, h), 0.), a = rough * rough, a2 = a * a;
>>>>>>> origin/feature/finish-3d
  float fr = pow(1. - nv, 5.);
  float d = nh * nh * (a2 - 1.) + 1., spec = a2 / (3.14 * d * d) * .25 / max(.1, mix(nv, 1., a) * mix(max(nl, 0.), 1., a));
  vec3 lamp = vec3(2.05, 1.74, 1.36) * sun * max(nl, 0.);
  vec3 sky = mix(vec3(.16, .1, .09), vec3(.5, .44, .4), n.y * .5 + .5) * ao;
  float back = max(dot(n, B), 0.);
  vec3 c = base * (1. - metal) * (lamp + sky + vec3(.5, .56, .72) * back * .55 * ao);
  c += f0 * spec * lamp * shine + (f0 + (1. - f0) * fr) * room(reflect(-v, n)) * shine * ao * (metal > .5 ? 2.2 : 1.);
  c += vec3(.75, .8, 1.) * pow(1. - nv, 3.) * back * .5 * shine;
  float far = length(p.xz - uKing.xz);
  c *= mix(1., .2 + 1.15 * exp(-far * far / 10.), uDark);
  vec3 to = uKing + vec3(0., .55, 0.) - p;
  float r2 = dot(to, to);
  return c + (base + .12) * uFlashC * uFlash * (.35 + .65 * max(dot(n, normalize(to)), 0.)) / (.35 + r2);
}
vec3 film(vec3 c) { c *= .92; c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
`;
  const PIECE = program(`
attribute vec3 aP, aN; attribute vec2 aX; uniform mat4 uVP, uM, uSun; uniform float uMirror; varying vec3 vP, vN, vS; varying vec2 vX; varying float vY;
void main() {
  vec4 p = uM * vec4(aP, 1.);
  vP = p.xyz; vN = mat3(uM[0].xyz, uM[1].xyz, uM[2].xyz) * aN; vX = aX; vY = aP.y;
  vS = (uSun * vec4(vP + normalize(vN) * .02, 1.)).xyz * .5 + .5; vS.z -= .0015;
  if (uMirror > -9.) p.y = 2. * uMirror - p.y;
  gl_Position = uVP * p;
}`, LIGHT + `
uniform vec3 uBase, uFlat, uGlowC; uniform float uMirror, uRough, uGlow; varying vec3 vP, vN, vS; varying vec2 vX; varying float vY;
void main() {
  // in the polish only a piece's foot is clear, and it needs no shadows
  bool glass = uMirror > -9.;
  if (glass && (vP.y < uMirror || vP.y > uMirror + .9)) discard;
  vec3 n = normalize(vN), v = normalize(uEye - vP);
  vec3 base = vX.y > 1.5 ? vec3(.2, .012, .03) : vX.y > .5 ? uBase * .06 : uBase;
  float ao = vX.x * mix(.42, 1., smoothstep(-.05, .42, vP.y + .3 * n.y));
  vec3 c = light(base, n, vP, uRough, vX.y > 1.5 ? .1 : 1., 0., vX.y > 1.5 ? 1. : ao, glass ? 1. : sunlight(vS));
<<<<<<< HEAD
  c += uGlowC * uGlow * (.07 + .95 * pow(1. - max(dot(n, v), 0.), 2.));
=======
  float rim = 1. - clamp(dot(n, v), 0., 1.);
  c += uGlowC * uGlow * (.07 + .95 * rim * rim);
>>>>>>> origin/feature/finish-3d
  gl_FragColor = vec4(mix(uFlat, film(c), uLit) * (glass ? exp(-2.6 * (vP.y - uMirror)) : 1.), 1.);
}`);
  const BOARD = program(`
attribute vec3 aP, aN; attribute vec2 aX; uniform mat4 uVP, uSun; uniform float uY[64]; varying vec3 vP, vN, vS, vQ; varying float vM;
void main() {
  vec3 p = aP;
  if (aX.y < 63.5) p.y += uY[int(aX.y)];
  vP = p; vQ = aP; vN = aN; vM = aX.y;
  vS = (uSun * vec4(p + aN * .03, 1.)).xyz * .5 + .5; vS.z -= .0015;
  gl_Position = uVP * vec4(p, 1.);
}`, LIGHT + `
uniform sampler2D uTop, uCracks; uniform float uHalf, uFront, uHeat, uRing, uRingA, uMirrorA, uPart; uniform vec3 uGlowC; varying vec3 vP, vN, vS, vQ; varying float vM;
float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  // the squares' tops first (1 plain, 2 painted), then the rest (3): what lies under a polished top never shows through it
  vec3 n = normalize(vN);
  if ((vM < 63.5 && n.y > .9) == (uPart > 2.5)) discard;
  if (uPart < 1.5) { gl_FragColor = vec4(0., 0., 0., 1.); return; }
  vec3 tex = texture2D(uTop, vQ.xz / uHalf * .5 + .5).rgb, base = pow(tex, vec3(2.2));
  bool wood = vM < 63.5, brass = vM > 64.5;
  float rough = .5, shine = .5, far = length(vQ.xz - uKing.xz), alpha = 1.;
  vec3 hot = vec3(0.);
  if (wood) {
    // the grain, along the rows, each square cut from its own piece
    vec2 g = vQ.xz * vec2(1.1, 15.) + vec2(vM * 7.31, vM * 3.7) + noise(vQ.xz * 2.3 + vM) * 2.4;
    float line = noise(g) * .6 + noise(g * vec2(2., 3.7)) * .4;
    base *= 1. + (line - .5) * (tex.g > .5 ? .2 : .62);
    base = mix(vec3(dot(base, vec3(.3, .59, .11))), base, .84) * (n.y > .5 ? tex.g > .5 ? .68 : .78 : .4);
    rough = .3; shine = n.y > .5 ? .8 : .3;
    vec4 k = texture2D(uCracks, (vQ.xz - uKing.xz) / 5. + .5);
<<<<<<< HEAD
    float open = n.y > .5 ? smoothstep(uFront, uFront - .25, far) : 0.;
=======
    float open = n.y > .5 ? 1. - smoothstep(uFront - .25, uFront, far) : 0.;
>>>>>>> origin/feature/finish-3d
    base *= 1. - .93 * k.r * open; shine *= 1. - k.r * open;
    hot = (vec3(1., .55, .16) * k.g * 3.2 + vec3(1., .3, .08) * k.b * .55) * open * uHeat;
    // how much of the pieces upside down below it shows in a top
    if (n.y > .9 && uMirrorA > 0.) alpha = uMirrorA * (1. - k.r * open) * (.5 + .5 * pow(1. - normalize(uEye - vP).y, 2.));
<<<<<<< HEAD
    hot += uGlowC * uRingA * exp(-pow((far - uRing) / .28, 2.));
=======
    float band = (far - uRing) / .28;
    hot += uGlowC * uRingA * exp(-band * band);
>>>>>>> origin/feature/finish-3d
  } else if (brass) { base = vec3(.8, .55, .22); rough = .28; shine = 1.; }
  else { rough = .62; shine = .35; base *= .92 + .16 * noise(vQ.xz * 60. + vQ.y * 60.); }
  vec3 c = light(base, n, vP, rough, shine, brass ? 1. : 0., wood && n.y < .5 ? .5 : 1., sunlight(vS)) + hot;
  gl_FragColor = vec4(mix(tex, film(c), uLit), alpha);
}`);
  const DEPTH = program('attribute vec3 aP; uniform mat4 uVP, uM; varying float vZ; void main() { gl_Position = uVP * uM * vec4(aP, 1.); vZ = gl_Position.z * .5 + .5; }',
    'varying float vZ; void main() { vec4 c = fract(vZ * vec4(1., 255., 65025., 16581375.)); gl_FragColor = c - c.yzww * vec4(1. / 255., 1. / 255., 1. / 255., 0.); }');
  // everything that only adds light, and the soft shadow under the board: aN is where across the shape (z: 0 a streak, 1 round, 2 the shadow)
  const GLOW = program('attribute vec3 aP, aN; attribute vec4 aX; uniform mat4 uVP; varying vec3 vU; varying vec4 vC; void main() { vU = aN; vC = aX; gl_Position = uVP * vec4(aP, 1.); }', `
varying vec3 vU; varying vec4 vC; uniform float uHalf;
void main() {
  if (vU.z > 1.5) { vec2 q = max(abs(vU.xy) - uHalf + .6, 0.); gl_FragColor = vec4(0., 0., 0., vC.a * exp(-pow(length(q), 1.4) * .75)); return; }
  float f = vU.z > .5 ? pow(max(0., 1. - length(vU.xy)), 2.2) : pow(max(0., 1. - abs(vU.y)), 1.8);
  gl_FragColor = vec4(vC.rgb * vC.a * f, 0.);
}`);
  if (!PIECE || !BOARD || !DEPTH || !GLOW) return null;

  /* ---------- buffers and pictures ---------- */
  const store = (m) => {
    const o = { v: gl.createBuffer(), i: gl.createBuffer(), n: m.i.length };
    gl.bindBuffer(gl.ARRAY_BUFFER, o.v); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.i), gl.STATIC_DRAW);
    return o;
  };
  const put = (o) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, o.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.i);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  };
  const draw3 = (o) => gl.drawElements(gl.TRIANGLES, o.n, gl.UNSIGNED_SHORT, 0);
  for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
  const meshes = {};
  for (const k in PIECES) { const m = shape(); PIECES[k](m); meshes[k] = store(m); }
  { const m = shape(); block(m, [0, 0, 0], [1, .22, .6], .06, 0); meshes.chip = store(m); }
  let board = null;
  const light = gl.createBuffer(); // the glows, written anew for each picture
  const picture = (c, unit) => {
    const t = gl.createTexture(), wide = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (wide) gl.texParameteri(gl.TEXTURE_2D, wide.TEXTURE_MAX_ANISOTROPY_EXT, min(8, gl.getParameter(wide.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return t;
  };
  // what the lamp sees, for the shadows
  const shade = gl.createTexture(), shadeTo = gl.createFramebuffer(), shadeZ = gl.createRenderbuffer();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, shade);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW, SHADOW, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindRenderbuffer(gl.RENDERBUFFER, shadeZ);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW, SHADOW);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadeTo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shade, 0);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadeZ);
<<<<<<< HEAD
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
=======
  const ready = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ready) return null;
>>>>>>> origin/feature/finish-3d
  const SUNVIEW = (() => {
    const r = norm(cross(UP, SUN)), u = cross(SUN, r), s = 1 / 6.7;
    return mul(new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, -1 / 9, 0, 0, 0, 0, 1]), look([0, 0, 0], r, u, SUN));
  })();

  /* ---------- one checkmate ---------- */
  // o: { pieces: [{ x, z, type: 'K', white }] with x, z the column and row on the screen (0 to 7), king: its index in pieces,
  //      by: the indexes of the pieces giving check, dir: which way the king lies on the flat board afterwards (1 right, -1 left),
  //      power: a power gave the mate, half: half the frame's width in squares, round: its corners' radius in squares,
  //      time: the moments of the finisher in ms (FINISH3D in ui.html), hill: King of the hill's frame is on,
  //      marks: [{ x, z, color }] tinted squares, files, ranks: the labels round the board as the screen shows them,
  //      look: CSS colours { light, dark, crimson, crimsonHi, crimsonLo, brass, label } and the labels' `font` }
  let S = null;
  const old = [];
  function load(o) {
    for (const t of old.splice(0)) gl.deleteTexture(t);
    const T = o.time, H = o.half, ps = o.pieces.map((p, i) => ({ ...p, i, px: p.x - 3.5, pz: p.z - 3.5 }));
    const king = ps[o.king], by = o.by.map((i) => ps[i]);
    for (const p of ps) p.far = hypot(p.px - king.px, p.pz - king.pz);
    // the blow comes along these directions; the king falls away from it, where he has room to lie
    let bx = 0, bz = 0;
    for (const p of by) { p.dx = (king.px - p.px) / p.far; p.dz = (king.pz - p.pz) / p.far; bx += p.dx; bz += p.dz; }
    if (hypot(bx, bz) < .2) { bx = o.dir; bz = 0; }
    const bl = hypot(bx, bz), LONG = 1.95;
    let best = -9, fall = [o.dir, 0];
    for (let k = 0; k < 32; k++) {
      const a = k / 32 * 2 * PI, f = [cos(a), sin(a)];
      let v = (f[0] * bx + f[1] * bz) / bl + .12 * f[0] * o.dir + .06 * f[1];
      for (const p of ps) {
        if (p === king) continue;
        const x = p.px - king.px, z = p.pz - king.pz, l = clamp(x * f[0] + z * f[1], .3, LONG), d = hypot(x - l * f[0], z - l * f[1]);
        if (d < .66) v -= 2.2 * (.66 - d) / .66 + .35;
      }
      const ex = abs(king.px + f[0] * LONG), ez = abs(king.pz + f[1] * LONG);
      v -= .5 * max(0, max(ex, ez) - H);
      if (v > best) { best = v; fall = f; }
    }
    king.fall = fall;
    // a piece still in his way is shoved aside as he lands
    for (const p of ps) {
      if (p === king) continue;
      const x = p.px - king.px, z = p.pz - king.pz, l = clamp(x * fall[0] + z * fall[1], .3, LONG), ox = x - l * fall[0], oz = z - l * fall[1], d = hypot(ox, oz);
      if (d < .6) { const k = (.6 - d) / (d || 1); p.shove = d > .02 ? [ox * k, oz * k] : [-fall[1] * .6, fall[0] * .6]; }
    }
    for (const p of ps) {
      // knights look across the board, a little towards the other side; the others face the viewer
      p.yaw = p.type !== 'N' ? 0 : p.white ? PI - .5 : .5;
      p.rise = T.rise * (.38 * (1 - min(1, p.far / 9)) + .06 * rnd(p.i));
      p.axis = norm([rnd(p.i + 40) - .5, 0, rnd(p.i + 60) - .5]);
    }
    // the camera goes round to the side the king stands on, further when the blow runs up or down the board, to see it from the side
    const side = abs(king.px) > .6 ? Math.sign(king.px) : -o.dir, steep = abs(bz / bl);
    S = { ...o, T, H, ps, king, by, side, yaw: side * (.26 + .2 * steep), hot: o.power ? [.3, 1.5, 1.7] : [1.6, 1.05, .4] };
    // the frame and the 64 squares
    const m = shape(), R = o.round, loop = [];
    for (let q = 0; q < 4; q++) for (let i = 0; i <= 6; i++) {
      const a = (q + i / 6) * PI / 2, c = cos(a), s = sin(a), sx = [1, -1, -1, 1][q], sz = [1, 1, -1, -1][q];
      loop.push({ n: [c, s], at: (h) => { const r = max(0, R - (H - h)); return [sx * (h - r) + r * c, sz * (h - r) + r * s]; } });
    }
    loop.push(loop[0]);
    const lip = 4 + max(.05, (H - 4) * .12);
    sweep(m, curve([[H - .05, -.62, 1], [H, -.55, 1], [H, -.05], [H - .012, -.012], [H - .05, .012, 1], [lip + .02, .012, 1]]), loop, 64);
    sweep(m, curve([[lip + .02, .012, 1], [lip + .01, .035], [(lip + 4) / 2, .05], [4.005, .03, 1], [4.005, -.3, 1]]), loop, 65);
    for (let q = 0; q < 64; q++) block(m, [(q & 7) - 3.5, -.2, (q >> 3) - 3.5], [.4995, .2, .4995], .014, q);
    if (board) { gl.deleteBuffer(board.v); gl.deleteBuffer(board.i); }
    board = store(m);
    const sheet = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; return [c, c.getContext('2d')]; };
    // the top of the board as the page paints it: seen from straight above it is the flat board
    {
      const N = 1024, [c, x] = sheet(N), k = N / 2 / H, L = o.look, at = (v) => (v + H) * k;
      let g = x.createRadialGradient(N / 2, N * .35, 0, N / 2, N * .35, N * .78);
      g.addColorStop(0, L.crimsonHi); g.addColorStop(.48, L.crimson); g.addColorStop(1, L.crimsonLo);
      x.fillStyle = g; x.fillRect(0, 0, N, N);
      x.fillStyle = L.brass; x.fillRect(at(-lip), at(-lip), 2 * lip * k, 2 * lip * k);
      for (let q = 0; q < 64; q++) { x.fillStyle = (q + (q >> 3)) % 2 ? L.dark : L.light; x.fillRect(at((q & 7) - 4), at((q >> 3) - 4), k + .5, k + .5); }
      for (const s of o.marks) { x.fillStyle = s.color; x.fillRect(at(s.x - 4), at(s.z - 4), k, k); }
      g = x.createRadialGradient(at(king.px), at(king.pz), 0, at(king.px), at(king.pz), k * .55);
      g.addColorStop(0, 'rgba(255,80,80,.95)'); g.addColorStop(.4, 'rgba(230,28,52,.72)'); g.addColorStop(1, 'rgba(200,20,40,0)');
      x.fillStyle = g; x.fillRect(at(king.px - .5), at(king.pz - .5), k, k);
      if (o.hill) { x.strokeStyle = L.brass; x.lineWidth = k * .05; x.strokeRect(at(-1) + k * .03, at(-1) + k * .03, 2 * k - k * .06, 2 * k - k * .06); }
      x.fillStyle = L.label; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = L.font.replace('SIZE', round(o.label * k) + 'px');
      const mid = (H + 4) / 2 + .02;
      for (let i = 0; i < 8; i++) { x.fillText(o.files[i], at(i - 3.5), at(mid)); x.fillText(o.ranks[i], at(-mid), at(i - 3.5)); }
      old.push(picture(c, 0));
    }
    // the cracks the blow opens round the king: red the dark gap, green its burning edge, blue the glow round it
    {
      const N = 1024, [c, x] = sheet(N), k = N / 5;
      x.fillStyle = '#000'; x.fillRect(0, 0, N, N);
      x.lineCap = x.lineJoin = 'round';
      x.globalCompositeOperation = 'lighter';
      const lines = [];
      const crack = (px, py, a, len, w, i) => {
        const pts = [[px, py, w]];
        for (let d = 0, j = 0; d < len; j++) {
          const step = .14 + .16 * rnd(i + j * 3);
          a += (rnd(i + j * 7 + 1) - .5) * 1.1;
          px += cos(a) * step; py += sin(a) * step; d += step;
          pts.push([px, py, w * (1 - d / len * .85)]);
          if (w > .02 && rnd(i + j * 5 + 2) > .45) crack(px, py, a + (rnd(i + j) > .5 ? 1 : -1) * (.5 + .6 * rnd(j + i)), len * .42, w * .55, i * 3 + j + 11);
        }
        lines.push(pts);
      };
      for (let i = 0; i < 9; i++) crack(.06 * cos(i * .7), .06 * sin(i * .7), (i + rnd(i + o.king) * .6) / 9 * 2 * PI, 1.1 + 1.2 * rnd(i + 5), .034, i * 13 + o.king);
      for (const [color, wide, more] of [['#000018', 0, .17], ['#000028', 0, .09], ['#000040', 0, .045], ['#ff0000', 1, 0], ['#005000', .7, 0], ['#00ff00', .28, 0]]) {
        x.strokeStyle = color;
        for (const l of lines) for (let j = 1; j < l.length; j++) {
          x.lineWidth = max(1, (l[j][2] * wide + more) * k);
          x.beginPath(); x.moveTo((l[j - 1][0] + 2.5) * k, (l[j - 1][1] + 2.5) * k); x.lineTo((l[j][0] + 2.5) * k, (l[j][1] + 2.5) * k); x.stroke();
        }
      }
      old.push(picture(c, 1));
    }
  }

  /* ---------- one picture ---------- */
  const tiles = new Float32Array(64);
  const FOV = 30 * PI / 180, lens = 1 / tan(FOV / 2);
  let px = 0;
  const size = (n) => { if (n !== px) { px = n; canvas.width = canvas.height = n; } };
  // a square's height as the blow's wave runs out from the king: up, a little under, still
  const swell = (far, t, t0, amp) => {
    const k = (t - t0 - far * 62) / 470;
    return k <= 0 || k >= 1 ? 0 : amp * exp(-far * .16) * sin(k * 2 * PI * .92) * (1 - k) * 1.5;
  };
  // a piece thrown up by that wave, and the way it rocks as it comes down
  const toss = (far, t, t0, amp) => { const k = (t - t0 - far * 62) / 400; return k <= 0 || k >= 1 ? 0 : amp * exp(-far * .15) * 4 * k * (1 - k); };
  const rock = (far, t, t0, amp) => { const k = (t - t0 - far * 62) / 1000; return k <= 0 ? 0 : amp * exp(-far * .15) * exp(-k * 4.5) * sin(k * 21); };

  function camera(t) {
    const { T, H, king } = S, on = smooth(t, T.fade * .6, T.in) * (1 - smooth(t, T.out, T.ms - 220));
    // in to the king for the blow, then back out to the whole board
    const near = keyed(t, [[T.wind - 250, 0], [T.hit, 1], [T.hit + 300, 1], [T.land + 250, 0]]) * on;
    const pitch = mix(PI / 2, mix(.84, .66, near), on), yaw = on * S.yaw * mix(.45, 1.12, span(t, T.in * .4, T.out));
    const b = [sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch)], u = [-sin(yaw) * sin(pitch), cos(pitch), -cos(yaw) * sin(pitch)], r = cross(u, b);
    // far enough back for the whole frame, and for the tallest pieces at its far side
    const pts = [];
    for (const x of [-1, 1]) for (const z of [-1, 1]) pts.push([x * H, 0, z * H], [x * 3.6, 1.45 * on, z * 3.6]);
    const fit = mix(1, .965, on);
    let d = 0;
    for (const p of pts) d = max(d, abs(dot(p, r)) * lens / fit + dot(p, b));
    let lo = 9, hi = -9;
    for (const p of pts) { const y = dot(p, u) * lens / (d - dot(p, b)); lo = min(lo, y); hi = max(hi, y); }
    d *= max(1, (hi - lo) / mix(2, 1.9, on));
    // the board low in the picture, the word's room above it
    const drop = mix(0, clamp(-.95 - lo, -.5, .5), on) * (1 - near);
    const c = [king.px * .9 * near, .75 * near, king.pz * .9 * near], dist = mix(d, d * .64, near);
    // the blow and the king's fall shake it
    const shake = (t0, a) => { const k = (t - t0) / 420; return k <= 0 || k >= 1 ? 0 : a * (1 - k) ** 2; };
    const q = shake(T.hit, .13) + shake(T.land, .06), sx = q * sin(t * .071), sy = q * cos(t * .093);
    const eye = [0, 1, 2].map((i) => c[i] + b[i] * dist + r[i] * sx + u[i] * sy), n = dist * .3, f = dist * 2.4;
    const lensM = new Float32Array([lens, 0, 0, 0, 0, lens, 0, 0, 0, -drop, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
    return { eye, r, u, b, on, vp: mul(lensM, look(eye, r, u, b)) };
  }

  // where each piece is: p.m its matrix, p.floor the height of what it stands on, p.glow
  function place(t) {
    const { T, king } = S;
    for (let q = 0; q < 64; q++) {
      const far = hypot((q & 7) - 3.5 - king.px, (q >> 3) - 3.5 - king.pz);
      tiles[q] = swell(far, t, T.hit, .3) + swell(far, t, T.land, .1);
    }
    const kq = king.z * 8 + king.x, dent = -.05 * smooth(t, T.hit, T.hit + 60) * (1 - smooth(t, T.out, T.out + 500));
    tiles[kq] = dent;
    for (const p of S.ps) {
      const up = easeOut(span(t, p.rise, p.rise + T.rise * .55)), sink = easeIn(span(t, T.out + 260 + 160 * rnd(p.i), T.ms - 230));
      p.floor = tiles[p.z * 8 + p.x];
      let x = p.px, y = p.floor - 1.75 * (1 - up + sink), z = p.pz, m = null;
      p.glow = 0;
      if (p === king) {
        const [fx, fz] = p.fall, REST = 1.7, rim = .34;
        const a = keyed(t, [[T.hit, 0], [T.hit + 110, .4, easeOut], [T.hit + 300, .12], [T.fall, .3], [T.land, REST, (k) => k ** 2.4], [T.land + 120, REST - .2, easeOut], [T.land + 250, REST, easeIn], [T.land + 320, REST - .05, easeOut], [T.land + 390, REST, easeIn]]);
        const slide = .16 * easeOut(span(t, T.hit, T.hit + 200)), hop = .16 * max(0, sin(span(t, T.hit, T.hit + 230) * PI));
        x += fx * slide; z += fz * slide;
        m = chain(shift(x + fx * rim, y + hop, z + fz * rim), turn([fz, 0, -fx], a), shift(-fx * rim, 0, -fz * rim));
      } else {
        const lift = toss(p.far, t, T.hit, .42) + toss(p.far, t, T.land, .12), wob = rock(p.far, t, T.hit + 260, .13) + rock(p.far, t, T.land + 200, .04);
        let lean = 0, lx = 0, lz = 0;
        y += lift;
        if (p.shove) { const k = easeOut(span(t, mix(T.fall, T.land, .7), T.land + 120)) * (1 - smooth(t, T.out, T.out + 600)); x += p.shove[0] * k; z += p.shove[1] * k; }
        if (p.dx !== undefined) {
          // it draws back, rushes the king, and goes home once he is down
          const go = p.far - .62, late = 70 * S.by.indexOf(p), t0 = T.wind + late * .5;
          if (p.type === 'N') {
            const k = keyed(t, [[T.in * .8, 0], [t0, 0], [T.hit, 1, (v) => v ** 1.3]]), back = smooth(t, T.hit, T.hit + 640), w = smooth(t, T.in * .8, t0) * (1 - span(t, t0, t0 + 90));
            const s = k * (1 - back);
            x += p.dx * go * s; z += p.dz * go * s;
            y += t < T.hit ? 1.5 * 4 * k * (1 - k) * .8 + .55 * k : .55 * (1 - back) + 3.4 * back * (1 - back);
            lean = -.18 * w + .5 * k * (1 - back); lx = p.dx; lz = p.dz;
          } else {
            const s = keyed(t, [[T.in * .8, 0], [t0, -.2], [T.hit, go, (v) => v ** 2.2], [T.hit + 170, go - .16, easeOut], [T.back, go - .16], [T.back + 720, 0]]);
            lean = keyed(t, [[T.in * .8, 0], [t0, -.2], [t0 + (T.hit - t0) * .6, .26], [T.hit, .3], [T.hit + 130, -.1, easeOut], [T.hit + 300, .03], [T.hit + 420, 0]]);
            x += p.dx * s; z += p.dz * s; lx = p.dx; lz = p.dz;
            y -= lift * (t < T.back ? 1 : 0);
          }
          p.glow = smooth(t, T.in * .75, t0) * (1 - smooth(t, T.hit + 80, T.hit + 700));
        }
        m = shift(x, y, z);
        if (lean) m = chain(m, shift(lx * .3 * Math.sign(lean), 0, lz * .3 * Math.sign(lean)), turn([lz, 0, -lx], lean), shift(-lx * .3 * Math.sign(lean), 0, -lz * .3 * Math.sign(lean)));
        if (wob && p.dx === undefined) m = chain(m, turn(p.axis, wob));
      }
      p.at = [x, y, z];
      p.m = p.yaw ? mul(m, turn(UP, p.yaw)) : m;
      p.show = up > 0 && sink < 1;
    }
  }

  // splinters of the king's square: each thrown out, bounced once and left lying until the board settles
  const CHIPS = Array.from({ length: 22 }, (_, i) => {
    const a = (i + rnd(i + 200)) / 22 * 2 * PI, v = 1.1 + 2.2 * rnd(i + 230), s = .035 + .055 * rnd(i + 260) ** 2;
    return { vx: cos(a) * v, vz: sin(a) * v, vy: 2.6 + 3.2 * rnd(i + 290), s, axis: norm([rnd(i) - .5, rnd(i + 1) - .5, rnd(i + 2) - .5]), w: 7 + 9 * rnd(i + 320), tint: i % 3 };
  });
  const G = 11;
  function chips(t) {
    const { T, king } = S, s = (t - T.hit) / 1000, out = [];
    if (s <= 0) return out;
    const gone = smooth(t, T.out, T.out + 450);
    for (const c of CHIPS) {
      const t1 = 2 * c.vy / G, v2 = c.vy * .34, t2 = 2 * v2 / G, k = min(s, t1 + t2), run = min(s, t1) + .45 * max(0, k - t1);
      const y = s < t1 ? c.vy * s - G / 2 * s * s : s < t1 + t2 ? v2 * (s - t1) - G / 2 * (s - t1) ** 2 : 0;
      const x = king.px + c.vx * run, z = king.pz + c.vz * run, still = smooth(s, t1, t1 + t2);
      if (max(abs(x), abs(z)) > S.H - .1) continue;
      const w = c.s * (1 - gone);
      if (w <= 0) continue;
      const m = chain(shift(x, y + w * .3 + .01, z), turn(UP, c.w), turn(c.axis, c.w * run * (1 - still)));
      for (let i = 0; i < 12; i++) m[i] *= w;
      out.push({ m, tint: c.tint });
    }
    return out;
  }

  // the light that is only added: streaks, the flash, sparks, dust in the lamp's light
  const buf = [];
  const quad = (a, b, c, d, kind, col, al, al2 = al) => {
    const P = [[a, -1, -1, al], [b, 1, -1, al2], [c, -1, 1, al], [d, 1, 1, al2]];
    for (const i of [0, 1, 2, 2, 1, 3]) { const [p, u, v, k] = P[i]; buf.push(p[0], p[1], p[2], u, v, kind, col[0], col[1], col[2], k); }
  };
  const add = (p, q, k) => [p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k];
  function glows(t, cam) {
    const { T, king, hot } = S, { r, u, b } = cam;
    buf.length = 0;
    const dab = (p, s, col, a) => quad(add(add(p, r, -s), u, -s), add(add(p, r, s), u, -s), add(add(p, r, -s), u, s), add(add(p, r, s), u, s), 1, col, a);
    const streak = (p, q, w, col, a, a2) => {
      const d = add(q, p, -1), s = norm(cross(d, b));
      quad(add(p, s, -w), add(q, s, -w), add(p, s, w), add(q, s, w), 0, col, a, a2);
    };
    // behind each piece as it rushes the king
    for (const p of S.by) {
      const home = [p.px, 0, p.pz], a = p.glow * smooth(t, T.wind, T.wind + 120) * (1 - span(t, T.hit, T.hit + 420));
      if (p.glow > 0) dab([p.at[0], p.at[1] + .5, p.at[2]], 1.1, hot, .3 * p.glow);
      if (a <= .01) continue;
      if (p.type === 'N') {
        const go = p.far - .62, end = span(t, T.wind, T.hit) ** 1.3, at = (k) => [p.px + p.dx * go * k, .5 + 1.5 * 4 * k * (1 - k) * .8 + .55 * k, p.pz + p.dz * go * k];
        let last = null;
        for (let i = 0; i <= 14; i++) {
          const k = end * i / 14, q = at(k), s = norm(cross(add(at(k + .02), q, -1), b)), now = [add(q, s, -.26), add(q, s, .26), a * .9 * i / 14];
          if (last) quad(last[0], now[0], last[1], now[1], 0, hot, last[2], now[2]);
          last = now;
        }
      } else {
<<<<<<< HEAD
        const tip = [min(p.far - .5, (p.at[0] - p.px) * p.dx + (p.at[2] - p.pz) * p.dz)].map((k) => max(0, t > T.hit ? p.far - .62 : k)).map((k) => [p.px + p.dx * k, 0, p.pz + p.dz * k])[0];
=======
        const reach = t > T.hit ? p.far - .62 : clamp((p.at[0] - p.px) * p.dx + (p.at[2] - p.pz) * p.dz, 0, p.far - .5);
        const tip = [p.px + p.dx * reach, 0, p.pz + p.dz * reach];
>>>>>>> origin/feature/finish-3d
        for (const [y, w, k] of [[.12, .3, .9], [.45, .2, .55], [.78, .13, .4]]) streak(add(home, UP, y), add(tip, UP, y), w, hot, 0, a * k);
        // and a sheet of light on the squares
        const s = [-p.dz * .42, 0, p.dx * .42];
        quad(add(add(home, UP, .02), s, -1), add(add(tip, UP, .02), s, -1), add(add(home, UP, .02), s, 1), add(add(tip, UP, .02), s, 1), 0, hot, 0, a * .8);
      }
    }
    const heart = [king.px, .6, king.pz], blow = t - T.hit;
    if (blow > 0) {
      const k = blow / 520;
      if (k < 1) { dab(heart, 1 + 2.4 * easeOut(k), [1.4, 1.2, .85], (1 - k) ** 2.5); dab(heart, .8 + 1.5 * k, hot, (1 - k) ** 2); }
      // sparks
      for (let i = 0; i < 80; i++) {
        const life = .35 + .75 * rnd(i + 500), s = blow / 1000;
        if (s > life) continue;
        const a = 2 * PI * rnd(i + 600), v = 1.4 + 5.2 * rnd(i + 700) ** 1.5, vy = .6 + 5.4 * rnd(i + 800), drag = (1 - exp(-2.2 * s)) / 2.2;
        const p = [heart[0] + cos(a) * v * drag, heart[1] + vy * drag - 3.2 * s * s, heart[2] + sin(a) * v * drag], sp = exp(-2.2 * s) * .06;
        if (p[1] < .02) continue;
        streak([p[0] - cos(a) * v * sp, p[1] - (vy * exp(-2.2 * s) - 6.4 * s) * .06, p[2] - sin(a) * v * sp], p, .016 + .014 * rnd(i), i % 4 ? [2.2, 1.35, .5] : hot.map((c) => c * 1.5), 0, 1.6 * (1 - s / life));
      }
    }
    // the dust the king throws up as he lands
    const dust = (t - T.land) / 900;
    if (dust > 0 && dust < 1) for (let i = 0; i < 18; i++) {
      const l = .3 + 1.4 * rnd(i + 900), s = (rnd(i + 910) > .5 ? 1 : -1) * (.2 + .75 * rnd(i + 920)) * easeOut(dust), [fx, fz] = king.fall;
      dab([king.px + fx * l - fz * s, .1 + .3 * dust * rnd(i + 930), king.pz + fz * l + fx * s], .2 + .35 * dust, [.55, .42, .3], .3 * (1 - dust) ** 1.5);
    }
    const air = cam.on * smooth(t, T.in * .7, T.hit);
    if (air > .01) for (let i = 0; i < 34; i++) {
      const s = t / 1000, x = (rnd(i + 950) - .5) * 9 + sin(s * .5 + i) * .3, y = .3 + 2.6 * ((rnd(i + 960) + s * .035) % 1), z = (rnd(i + 970) - .5) * 9 + cos(s * .4 + i * 2) * .3;
      dab([x, y, z], .025 + .025 * rnd(i + 980), [1, .85, .6], .5 * air * (.5 + .5 * sin(s * 2 + i * 1.7)));
    }
    return buf;
  }

  const IVORY = [.86, .74, .54], EBONY = [.05, .031, .026];
  function draw(t) {
    if (!S || !px || gl.isContextLost()) return;
    const { T, king, H } = S, cam = camera(t), lit = smooth(t, 60, T.in * .75) * (1 - smooth(t, T.out + 200, T.ms - 200));
    place(t);
    const bits = chips(t), shown = S.ps.filter((p) => p.show);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    // the lamp's view first, for the shadows
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadeTo);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(DEPTH.p);
    gl.uniformMatrix4fv(DEPTH.u.uVP, false, SUNVIEW);
    for (const p of shown) { gl.uniformMatrix4fv(DEPTH.u.uM, false, p.m); put(meshes[p.type]); draw3(meshes[p.type]); }
    if (bits.length) put(meshes.chip);
    for (const c of bits) { gl.uniformMatrix4fv(DEPTH.u.uM, false, c.m); draw3(meshes.chip); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, px, px);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    const flash = t < T.hit ? 0 : 3.4 * exp(-(t - T.hit) / 130) + .16 * exp(-(t - T.hit) / 900);
    const dark = smooth(t, T.in * .6, T.wind) * mix(1, .55, smooth(t, T.hit + 300, T.title + 500)) * (1 - smooth(t, T.out, T.out + 500));
    const common = (P) => {
      gl.useProgram(P.p);
      gl.uniformMatrix4fv(P.u.uVP, false, cam.vp); gl.uniformMatrix4fv(P.u.uSun, false, SUNVIEW);
      gl.uniform3fv(P.u.uEye, cam.eye); gl.uniform3f(P.u.uKing, king.px, 0, king.pz); gl.uniform1i(P.u.uShade, 2);
      gl.uniform1f(P.u.uLit, lit); gl.uniform1f(P.u.uFlash, flash); gl.uniform1f(P.u.uDark, dark);
      gl.uniform3fv(P.u.uFlashC, S.power ? [.75, 1.25, 1.35] : [1.35, 1.1, .75]);
      gl.uniform3fv(P.u.uGlowC, S.hot);
    };
    const light3 = (list) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, light);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
      gl.useProgram(GLOW.p);
      gl.uniformMatrix4fv(GLOW.u.uVP, false, cam.vp); gl.uniform1f(GLOW.u.uHalf, H);
      gl.drawArrays(gl.TRIANGLES, 0, list.length / 10);
    };
    // the shadow the board itself throws on what it stands on
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    { const e = 16, y = -.64, c = (x, z) => [x, y, z, x, z, 2, 0, 0, 0, .8 * cam.on]; light3([c(-e, -e), c(e, -e), c(-e, e), c(-e, e), c(e, -e), c(e, e)].flat()); }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    // the pieces upside down where the squares' polish shows them
    const mirror = .55 * lit * smooth(t, T.in * .5, T.in), polish = mirror > .01;
    const pieces = (flip) => {
      common(PIECE);
      for (const p of shown) {
        gl.uniformMatrix4fv(PIECE.u.uM, false, p.m);
        gl.uniform1f(PIECE.u.uMirror, flip ? p.floor : -99);
        gl.uniform3fv(PIECE.u.uBase, p.white ? IVORY : EBONY);
        gl.uniform3fv(PIECE.u.uFlat, p.white ? [.94, .88, .76] : [.17, .12, .11]);
        gl.uniform1f(PIECE.u.uRough, p.white ? .34 : .27);
        gl.uniform1f(PIECE.u.uGlow, p.glow);
        put(meshes[p.type]);
        draw3(meshes[p.type]);
      }
    };
    common(BOARD);
    gl.uniform1i(BOARD.u.uTop, 0); gl.uniform1i(BOARD.u.uCracks, 1);
    gl.uniform1fv(BOARD.u.uY, tiles);
    gl.uniform1f(BOARD.u.uHalf, H);
    gl.uniform1f(BOARD.u.uFront, 3.4 * easeOut(span(t, T.hit, T.hit + 420)) * (1 - smooth(t, T.out + 100, T.out + 700)));
    gl.uniform1f(BOARD.u.uHeat, t < T.hit ? 0 : .22 + 1.2 * exp(-(t - T.hit) / 650));
    const ring = (t - T.hit) / 62 - 1;
    gl.uniform1f(BOARD.u.uRing, ring); gl.uniform1f(BOARD.u.uRingA, ring > -1 && ring < 14 ? .3 * exp(-ring * .2) : 0);
    gl.uniform1f(BOARD.u.uMirrorA, polish ? mirror : 0);
    if (polish) {
      gl.uniform1f(BOARD.u.uPart, 1);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.depthMask(false);
      put(board); draw3(board);
      gl.depthMask(true);
      gl.stencilFunc(gl.EQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      pieces(true);
      gl.disable(gl.STENCIL_TEST);
      gl.useProgram(BOARD.p);
    }
    put(board);
    if (polish) gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(BOARD.u.uPart, 2); draw3(board);
    gl.disable(gl.BLEND);
    gl.uniform1f(BOARD.u.uPart, 3); draw3(board);
    pieces(false);
    if (bits.length) {
      put(meshes.chip);
      gl.uniform1f(PIECE.u.uGlow, 0); gl.uniform1f(PIECE.u.uRough, .6);
      for (const c of bits) { gl.uniformMatrix4fv(PIECE.u.uM, false, c.m); gl.uniform3fv(PIECE.u.uBase, c.tint === 2 ? [.75, .5, .2] : c.tint ? [.7, .56, .36] : [.2, .08, .035]); draw3(meshes.chip); }
    }
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE);
    glows(t, cam);
    if (buf.length) light3(buf);
    gl.depthMask(true);
  }

  // waits until the graphics have drawn what they were given
  const settle = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

  return { load, draw, size, settle };
}

if (typeof module !== 'undefined') module.exports = Finish3D;
