// Live Textile stitch for the case study: the published shader's GPU passes (setup + render),
// generated from gothic-needlepoint/stitch/figma/main.ts. No Figma panel; settings are fixed below.

// Cross Stitch — a Figma shader effect.
// Two procedural materials stacked: black woven canvas, and full X stitches sitting on top of it.
// The layer beneath only decides each stitch's thread colour; the look of the thread is always generated.
//
// Probe   one number for the whole input: is it already a photo of stitches (thread with dark gaps in every stitch)?
// Pass A  averages the input over every stitch cell into a tiny grid texture (one texel per stitch).
// Pass A2 restores object definition on that grid for photos (flat chart blocks pass through untouched).
// Pass B  draws canvas + stitches per output pixel from the defined grid.
//
// Params beyond stitchSize (viewScale, viewOffsetX/Y, debugView) are only supplied by the browser lab;
// inside Figma they are undefined and fall back to identity view and the final render.



function setup(device, frame) {
  const st = frame.state

  st.quad = device.createBuffer({ size: 6 * 4 * 4, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true })
  new Float32Array(st.quad.getMappedRange()).set([
    -1, -1, 0, 1,  1, -1, 1, 1,  -1, 1, 0, 0,
    -1, 1, 0, 0,   1, -1, 1, 1,   1, 1, 1, 0,
  ])
  st.quad.unmap()

  st.sampler = device.createSampler({
    magFilter: "linear", minFilter: "linear",
    addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge",
  })
  st.cellUniforms = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  st.stitchUniforms = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })


  // ---------------------------------------------------------------- probe: is the source already a photo of stitches?
  // A photo of cross stitch has dark gaps inside every stitch, so its area mean is about two thirds of the thread's own
  // brightness. Pass B then draws each stitch over black canvas, which takes that two thirds away a second time and the
  // render comes out about 13 levels darker than the photo. Charts (16 px flat blocks) and paintings have no gaps.
  // The probe looks at 24 x 24 stitch-sized windows spread over the image: in each lit window it compares the mean of
  // its darker half with the mean of its brighter half. r = share of lit windows whose dark half is under ~0.35-0.6 of
  // the bright half (stitched photos 0.6-1.0, paintings and plain photos below 0.3); g = share of lit blocks that are
  // exactly flat (1 on a chart, also a resampled one; 0.01 or less on every photo tried), which vetoes the gain.
  // One fragment, about 46k texture reads per frame.
  st.probeUniforms = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  st.probeModule = device.createShaderModule({ code: `diagnostic(off,derivative_uniformity);
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs_main(@location(0) p: vec2f, @location(1) uv: vec2f) -> VOut {
  var o: VOut;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = uv;
  return o;
}
struct ProbeU { a: vec4f };   // probe cell px, inputW, inputH, probes per axis K
@group(0) @binding(0) var<uniform> pu: ProbeU;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var srcSmp: sampler;
fn lumaAt(p: vec2f, inSize: vec2f) -> f32 {
  let tap = textureSampleLevel(srcTex, srcSmp, clamp(p, vec2f(0.5), inSize - vec2f(0.5)) / inSize, 0.0);
  return dot(tap.rgb / max(tap.a, 0.0001), vec3f(0.299, 0.587, 0.114));
}
fn lumaTexel(t: vec2i) -> f32 {
  let tap = textureLoad(srcTex, t, 0);
  return dot(tap.rgb / max(tap.a, 0.0001), vec3f(0.299, 0.587, 0.114));
}
@fragment fn fs_main(v: VOut) -> @location(0) vec4f {
  let cell = pu.a.x;
  let inSize = pu.a.yz;
  let K = i32(pu.a.w);
  let grid = ceil(inSize / cell);
  var wsum = 0.0;
  var ssum = 0.0;
  var fsum = 0.0;
  var fw = 0.0;
  var tsum = 0.0;
  var tw = 0.0;
  var taps: array<f32, 64>;
  for (var py = 0; py < K; py++) {
    for (var px = 0; px < K; px++) {
      let ij = floor((vec2f(f32(px), f32(py)) + 0.5) * grid / f32(K));
      var lsum = 0.0;
      for (var t = 0; t < 64; t++) {
        let l = lumaAt((ij + (vec2f(f32(t % 8), f32(t / 8)) + 0.5) / 8.0) * cell, inSize);
        taps[t] = l;
        lsum = lsum + l;
      }
      let thr = lsum / 64.0 - 0.0005;
      var hi = 0.0;
      var nh = 0.0;
      var lo = 0.0;
      var nl = 0.0;
      for (var t = 0; t < 64; t++) {
        if (taps[t] >= thr) { hi = hi + taps[t]; nh = nh + 1.0; } else { lo = lo + taps[t]; nl = nl + 1.0; }
      }
      let lhi = hi / max(nh, 1.0);
      let llo = select(lhi, lo / max(nl, 1.0), nl > 0.5);
      let w = smoothstep(0.15, 0.25, lhi);
      wsum = wsum + w;
      ssum = ssum + w * (1.0 - smoothstep(0.35, 0.6, llo / max(lhi, 0.0001)));
      // chart veto: a chart of 16 px flat blocks is exactly flat inside each block (taps 8 px apart agree)
      let o = floor((ij + 0.5) * cell / 16.0) * 16.0;
      var bmin = 1e9;
      var bmax = -1e9;
      for (var b = 0; b < 4; b++) {
        let bl = lumaAt(o + vec2f(4.0 + 8.0 * f32(b % 2), 4.0 + 8.0 * f32(b / 2)), inSize);
        bmin = min(bmin, bl);
        bmax = max(bmax, bl);
      }
      let wb = smoothstep(0.15, 0.25, bmax);
      fsum = fsum + wb * (1.0 - step(0.002, bmax - bmin));
      fw = fw + wb;
      // the same veto at any scale (a chart that was resampled): four texels, each exactly equal to its right and lower
      // neighbour. Photos almost never repeat a lit texel exactly; flat blocks of 3 px or more nearly always do.
      let t0 = vec2i(floor(ij * cell));
      for (var b = 0; b < 4; b++) {
        let tp = clamp(t0 + vec2i(4 + 8 * (b % 2), 4 + 8 * (b / 2)), vec2i(0), vec2i(inSize) - vec2i(2));
        let v0 = lumaTexel(tp);
        let v1 = lumaTexel(tp + vec2i(1, 0));
        let v2 = lumaTexel(tp + vec2i(0, 1));
        let vmax = max(v0, max(v1, v2));
        let wt = smoothstep(0.15, 0.25, vmax);
        tsum = tsum + wt * (1.0 - step(0.002, vmax - min(v0, min(v1, v2))));
        tw = tw + wt;
      }
    }
  }
  return vec4f(ssum / max(wsum, 0.0001), max(fsum / max(fw, 0.0001), tsum / max(tw, 0.0001)), 0.0, 1.0);
}
` })

  // ---------------------------------------------------------------- pass A: one averaged colour per stitch
  st.cellModule = device.createShaderModule({ code: `diagnostic(off,derivative_uniformity);
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs_main(@location(0) p: vec2f, @location(1) uv: vec2f) -> VOut {
  var o: VOut;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = uv;
  return o;
}
struct CellU {
  a: vec4f,   // nominal stitch px (unused here), inputW, inputH, exposure (stops)
  b: vec4f,   // contrast, shadows, temperature, tint         (-1..1)
  c: vec4f,   // vibrance (-1..1), taps per axis n (8..20), fitted pitch x, fitted pitch y (input px per stitch)
};
@group(0) @binding(0) var<uniform> cu: CellU;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var srcSmp: sampler;

fn oklabFromLin(c: vec3f) -> vec3f {
  let l = pow(max(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b, 0.0), 1.0 / 3.0);
  let m = pow(max(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b, 0.0), 1.0 / 3.0);
  let q = pow(max(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b, 0.0), 1.0 / 3.0);
  return vec3f(0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * q,
               1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * q,
               0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * q);
}
fn linFromOklab(o: vec3f) -> vec3f {
  let l1 = o.x + 0.3963377774 * o.y + 0.2158037573 * o.z;
  let m1 = o.x - 0.1055613458 * o.y - 0.0638541728 * o.z;
  let q1 = o.x - 0.0894841775 * o.y - 1.2914855480 * o.z;
  let l = l1 * l1 * l1;
  let m = m1 * m1 * m1;
  let q = q1 * q1 * q1;
  return vec3f(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q,
              -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q,
              -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * q);
}

// Photo tone controls on perceptual lightness. Every control at 0 is the identity.
fn toneL(L0: f32) -> f32 {
  var L = clamp(L0, 0.0, 1.0);
  L = L + cu.b.y * 0.9 * L * (1.0 - L) * (1.0 - L);         // shadows, strongest around a third
  L = clamp(L, 0.0, 1.0);
  let pv = 0.57;                                            // mid grey
  let e = pow(1.6, cu.b.x);                                 // contrast: an S-curve that keeps black and white
  if (L < pv) { L = pv * pow(max(L / pv, 0.0), e); }
  else { L = 1.0 - (1.0 - pv) * pow(max((1.0 - L) / (1.0 - pv), 0.0), e); }
  return clamp(L, 0.0, 1.0);
}

// 1 near skin, ochre and orange hues, 0 far from them
fn warmHue(a: f32, b: f32) -> f32 {
  let h = atan2(b, a) * 57.2957795;
  let dh = ((h + 465.0) % 360.0) - 180.0;                    // signed distance from 75 degrees
  return exp(-(dh / 45.0) * (dh / 45.0));
}

@fragment fn fs_main(v: VOut) -> @location(0) vec4f {
  let cell = cu.c.zw;                                       // a whole number of stitches fits each axis exactly
  let inSize = vec2f(cu.a.y, cu.a.z);
  let ij = floor(v.pos.xy);
  var acc = vec4f(0.0);
  let n = i32(cu.c.y);                                      // ceil(max pitch / 2) clamped to 8..20, so big stitches are fully covered
  let nf = f32(n);
  for (var yy = 0; yy < n; yy++) {
    for (var xx = 0; xx < n; xx++) {
      let p = (ij + (vec2f(f32(xx), f32(yy)) + 0.5) / nf) * cell;
      let uvp = clamp(p, vec2f(0.5), inSize - vec2f(0.5)) / inSize;
      let tap = textureSampleLevel(srcTex, srcSmp, uvp, 0.0);
      let straight = tap.rgb / max(tap.a, 0.0001);
      acc = acc + vec4f(pow(straight, vec3f(2.5)) * tap.a, tap.a);
    }
  }
  // power mean (p = 2.5): a flat patch keeps its colour, but a patch that is thread plus dark gaps
  // reports the thread, not the gaps. Keeps already-stitched sources from going muddy.
  let alpha = max(acc.a / (nf * nf), 0.0001);
  var lin = pow(acc.rgb / (nf * nf) / alpha, vec3f(0.88));   // back to linear light (0.4 * 2.2)

  // white balance, luminance kept: temperature warms or cools, tint moves toward magenta or green
  let wb = vec3f(1.0 + 0.2 * cu.b.z + 0.07 * cu.b.w, 1.0 - 0.14 * cu.b.w, 1.0 - 0.2 * cu.b.z + 0.07 * cu.b.w);
  lin = lin * wb / max(dot(wb, vec3f(0.2126, 0.7152, 0.0722)), 0.001);
  lin = lin * pow(2.0, cu.a.w);                                                // exposure

  var o = oklabFromLin(lin);
  let L1 = toneL(o.x);
  let ab = o.yz * clamp(L1 / max(o.x, 0.0001), 0.0, 2.5);                     // saturation stays put when lightness moves
  let C = length(ab);
  let warm = warmHue(ab.x, ab.y);

  // Thread dye. A stitch shows its colour on a shaded strand over dark canvas, which reads duller than a flat
  // pixel, so each thread is dyed a little richer. Cool and green hues get the most; skin, ochre and orange
  // get very little (a painting must not turn orange); greys and already rich colours are left alone.
  var g = 1.0 + 0.34 * (1.0 - 0.85 * warm) * smoothstep(0.012, 0.035, C) * (1.0 - smoothstep(0.12, 0.24, C));
  let vib = cu.c.x;
  g = g * (1.0 + vib * 0.9 * (1.0 - smoothstep(0.03, 0.2, C)) * select(1.0, 1.0 - 0.6 * warm, vib > 0.0));   // vibrance

  // stay inside the display gamut by shrinking chroma, never by clipping channels (clipping shifts hue)
  var outLin = linFromOklab(vec3f(L1, ab * g));
  if (any(outLin < vec3f(-0.0005)) || any(outLin > vec3f(1.0005))) {
    var lo = 0.0;
    var hi = 1.0;
    for (var it = 0; it < 7; it++) {
      let mid = 0.5 * (lo + hi);
      let t = linFromOklab(vec3f(L1, ab * g * mid));
      if (any(t < vec3f(-0.0005)) || any(t > vec3f(1.0005))) { hi = mid; } else { lo = mid; }
    }
    outLin = linFromOklab(vec3f(L1, ab * g * lo));
  }
  let rgb = pow(clamp(outLin, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  return vec4f(rgb, alpha);
}
` })

  // ---------------------------------------------------------------- pass A2: definition (object clarity for photos)
  // A gentle luminance-only unsharp mask on the stitch grid, gated by how much the source varies inside each stitch.
  // Flat chart blocks have no variation, so they pass through untouched; photos get back the edge contrast that
  // averaging each stitch took away. Clamped to the 3x3 neighbourhood (no halos) and floored at the ghost ramp,
  // so a dim thread next to a bright one can never be sharpened into a ghost X.
  st.defUniforms = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  st.defModule = device.createShaderModule({ code: `diagnostic(off,derivative_uniformity);
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs_main(@location(0) p: vec2f, @location(1) uv: vec2f) -> VOut {
  var o: VOut;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = uv;
  return o;
}
struct DefU {
  a: vec4f,   // amount k (definition / 100), ghost floor Tg (linear), gridW, gridH
  b: vec4f,   // fitted pitch x, fitted pitch y, inputW, inputH
};
@group(0) @binding(0) var<uniform> du: DefU;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var srcSmp: sampler;
@group(0) @binding(3) var cellsIn: texture_2d<f32>;
@group(0) @binding(4) var probeTex: texture_2d<f32>;

fn yLin(c: vec3f) -> f32 {
  return dot(pow(max(c, vec3f(0.0)), vec3f(2.2)), vec3f(0.2126, 0.7152, 0.0722));
}

@fragment fn fs_main(v: VOut) -> @location(0) vec4f {
  let ijf = floor(v.pos.xy);
  let ij = vec2i(ijf);
  let hi = vec2i(i32(du.a.z) - 1, i32(du.a.w) - 1);
  let cell = du.b.xy;
  let inSize = du.b.zw;

  // gate: luma range of four source taps inside this stitch (0 on a flat chart block)
  var lo = 1e9;
  var hiL = -1e9;
  for (var ty = 0; ty < 2; ty++) {
    for (var tx = 0; tx < 2; tx++) {
      let p = (ijf + vec2f(0.25 + 0.5 * f32(tx), 0.25 + 0.5 * f32(ty))) * cell;
      let uvp = clamp(p, vec2f(0.5), inSize - vec2f(0.5)) / inSize;
      let tap = textureSampleLevel(srcTex, srcSmp, uvp, 0.0);
      let l = dot(tap.rgb / max(tap.a, 0.0001), vec3f(0.299, 0.587, 0.114));
      lo = min(lo, l);
      hiL = max(hiL, l);
    }
  }
  let g = smoothstep(0.02, 0.08, hiL - lo);
  // a stitched photo also gets 40% more definition: its brighter thread (pass B photo gain) rolls off a little in the
  // highlights, and this keeps its object edges at least as crisp as before
  let pr = textureLoad(probeTex, vec2i(0), 0);
  let kDef = du.a.x * (1.0 + 0.4 * smoothstep(0.4, 0.6, pr.r) * (1.0 - smoothstep(0.1, 0.3, pr.g)));

  let c = textureLoad(cellsIn, ij, 0);
  let x = pow(max(c.rgb, vec3f(0.0)), vec3f(2.2));
  let Y = dot(x, vec3f(0.2126, 0.7152, 0.0722));
  var yb = 0.0;
  var ymin = 1e9;
  var ymax = -1e9;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let yn = yLin(textureLoad(cellsIn, clamp(ij + vec2i(dx, dy), vec2i(0), hi), 0).rgb);
      yb = yb + yn;
      ymin = min(ymin, yn);
      ymax = max(ymax, yn);
    }
  }
  yb = yb / 9.0;
  var y2 = clamp(Y + kDef * g * (Y - yb), ymin, ymax);
  y2 = max(y2, min(Y, du.a.y));                                // never push a thread into the ghost ramp
  let outRgb = pow(clamp(x * (y2 / max(Y, 0.00001)), vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  return vec4f(outRgb, c.a);
}
` })

  // ---------------------------------------------------------------- pass B: canvas + stitches
  st.stitchModule = device.createShaderModule({ code: `diagnostic(off,derivative_uniformity);
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs_main(@location(0) p: vec2f, @location(1) uv: vec2f) -> VOut {
  var o: VOut;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = uv;
  return o;
}
struct StitchU {
  a: vec4f,   // outW, outH, inW, inH
  b: vec4f,   // nominal stitch size (artwork px), viewScale (output px per artwork px), offsetX, offsetY (artwork px)
  c: vec4f,   // fitted pitch x, fitted pitch y (artwork px per stitch), gridW, gridH
  d: vec4f,   // bareThreshold, seed, stitch type (0 cross, 1 quilt), debugView
  e: vec4f,   // cloth colour r, g, b (sRGB 0..1) and its opacity
};
@group(0) @binding(0) var<uniform> u: StitchU;
@group(0) @binding(1) var cellTex: texture_2d<f32>;
@group(0) @binding(2) var probeTex: texture_2d<f32>;

fn h21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(233.34, 851.73));
  q = q + dot(q, q + vec2f(23.45));
  return fract(q.x * q.y);
}
fn vn(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2f(1.0, 0.0)), w.x), mix(h21(i + vec2f(0.0, 1.0)), h21(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn toLin(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn toSrgb(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2)); }
fn hex3(r: f32, g: f32, b: f32) -> vec3f { return toLin(vec3f(r, g, b) / 255.0); }

// ---- black woven canvas ----------------------------------------------------------------
// Each cell is one block of cloth: a warp bundle and a weft bundle, four fine threads each, over and under
// in a checker. Needle holes are recessed at the cell corners. Differences stay tiny so it reads as black.
fn canvasColor(cf: vec2f, cellPx: f32, seed: f32, cloth: vec3f) -> vec3f {
  // The weave is built from the cloth colour itself. On dark cloth the raised threads and the sheen are a
  // multiple of it (which reproduces the original black canvas exactly); on light cloth a multiple would clip,
  // so they move toward white instead and the recess carries the weave. lift is 0 for black, 1 for white.
  let lift = smoothstep(0.06, 0.45, dot(cloth, vec3f(0.299, 0.587, 0.114)));
  let base   = toLin(cloth);
  let raised = toLin(mix(cloth * vec3f(2.200, 2.000, 2.000), cloth + (vec3f(1.0) - cloth) * 0.055, lift));
  let recess = toLin(mix(cloth * vec3f(0.400, 0.4286, 0.3333), cloth * 0.880, lift));
  let sheenC = toLin(mix(cloth * vec3f(3.400, 2.857, 2.833), cloth + (vec3f(1.0) - cloth) * 0.140, lift));

  let ci = floor(cf);
  let f = cf - ci;
  let nT = 4.0;
  let detail = smoothstep(1.2, 3.5, cellPx / nT);                     // fine threads need a few pixels each

  let sub = floor(f * 2.0);
  let weftOnTop = fract((sub.x + sub.y + ci.x + ci.y) * 0.5) < 0.25;
  let jitter = (h21(ci + vec2f(seed, 7.1)) - 0.5) * 0.03;              // tiny per-cell offset of the thread phase

  // weft threads run horizontally (profile across y), warp vertically (profile across x)
  let wy = fract(f.y * nT + jitter);
  let wx = fract(f.x * nT - jitter);
  let idxY = floor(f.y * nT + jitter) + ci.y * nT;
  let idxX = floor(f.x * nT - jitter) + ci.x * nT;
  let widthY = 0.40 + 0.08 * h21(vec2f(idxY, 3.3));                    // tiny thread-width variation
  let widthX = 0.40 + 0.08 * h21(vec2f(idxX, 9.7));
  let profY = smoothstep(0.5, 0.5 - widthY, abs(wy - 0.5));
  let profX = smoothstep(0.5, 0.5 - widthX, abs(wx - 0.5));
  // directional roughness: noise stretched along each thread
  let roughY = vn(vec2f(cf.x * 9.0, idxY * 1.7 + seed));
  let roughX = vn(vec2f(idxX * 1.7 + seed, cf.y * 9.0));

  var top = profX;
  var under = profY;
  var rough = roughX;
  if (weftOnTop) { top = profY; under = profX; rough = roughY; }
  let weave = mix(0.62, max(top, under * 0.55), detail);                 // fades to an average when tiny

  var col = mix(base, raised, weave * (0.85 + 0.3 * rough));
  col = mix(col, sheenC, smoothstep(0.8, 0.97, rough) * top * detail * 0.6);   // occasional sheen

  // block gutters between cells and recessed holes at the corners
  let edge = vec2f(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  let gutter = 1.0 - smoothstep(0.0, 0.08, min(edge.x, edge.y));
  let hole = 1.0 - smoothstep(0.05, 0.14, length(edge));
  col = mix(col, recess, gutter * 0.35 + hole * 0.9);

  col = col * (0.97 + 0.06 * vn(cf * 3.1 + vec2f(seed)));             // +-3% material noise
  return col;
}

fn rot2(v: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}
fn segDist(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.000001), 0.0, 1.0);
  return length(pa - ba * h);
}

// Thread gain: a stitch shows its colour on a round, shaded strand with dark canvas between, so the thread is
// dyed a little brighter than the flat pixel. Colour richness is decided once per stitch in pass A.
// gain: extra linear gain for a source that is already a photo of stitches (0 for charts and paintings), so the
// render keeps the photo's tone. It fades out below lit thread, so ghost stitches and the canvas stay as they are.
fn dye(srgb: vec3f, gain: f32) -> vec3f {
  return toLin(srgb) * 1.16 * (1.0 + gain * smoothstep(0.08, 0.2, dot(srgb, vec3f(0.299, 0.587, 0.114))));
}

// Highlight shoulder: bright crowns roll off instead of clipping, keeping the thread's hue.
fn shoulder(c: vec3f) -> vec3f {
  let m = max(c.r, max(c.g, c.b));
  if (m <= 0.82) { return c; }
  let mm = 0.82 + 0.18 * (1.0 - exp(-(m - 0.82) / 0.18));
  return mix(c * (mm / m), vec3f(mm), clamp((m - mm) * 0.6, 0.0, 0.18));
}

struct Leg { col: vec3f, cov: f32 };

// One leg of stranded floss. s: 0..1 along the leg, p: signed distance across (cell units),
// dirPerp: screen direction of +p, hw: half-width here. Built from many fine hairs so it reads soft, not rubber.
// artCell: artwork px per stitch (the hair count follows it, so the fibres hold still while zooming).
// ghostness: 1 on bare-canvas ghost stitches, which keep their original, flatter X.
fn floss(s: f32, p: f32, dirPerp: vec2f, hw: f32, thread: vec3f, hs: f32, detail: f32, boost: f32, cellPx: f32, artCell: f32, ghostness: f32) -> Leg {
  let L = normalize(vec3f(-0.42, -0.62, 0.66));
  let H = normalize(L + vec3f(0.0, 0.0, 1.0));
  let aa = 0.75 / cellPx;
  let e = min(s, 1.0 - s);

  // plush, irregular silhouette: low and high frequency wobble of the edge
  let wob = (vn(vec2f(s * 26.0, hs * 13.0)) - 0.5) * 0.16 + (vn(vec2f(s * 110.0, hs * 29.0)) - 0.5) * 0.12 * detail;
  let hwE = hw * (1.0 + wob);
  let ap = abs(p);
  let t = p / max(hw, 0.0001);
  let tc = clamp(t, -1.0, 1.0);
  let nF = clamp(floor(0.9 * 0.170 * artCell), 2.0, 28.0);
  let hairLen = h21(vec2f(floor((tc * 0.5 + 0.5) * nF + s * 7.84), hs * 17.0));
  // frayed tips: every hair stops at its own place; thread legs run right into the holes
  let cap = smoothstep(mix(0.0, 0.012, ghostness), mix(0.035, 0.075, ghostness) + aa, e + (hairLen - 0.5) * 0.04 * detail);

  // hairs across the leg, lying at a slight twist, wandering, each its own brightness, some broken
  let uF = (tc * 0.5 + 0.5) * nF + s * nF * 0.28 + 0.9 * sin(s * 7.0 + hs * 6.3) + 0.4 * sin(s * 23.0 + hs * 2.1);
  let idx = floor(uF);
  let fr = fract(uF);
  let fb = h21(vec2f(idx, hs * 91.0));
  let hairProfile = smoothstep(0.5, 0.08, abs(fr - 0.5));
  let brk = vn(vec2f(idx * 7.3, s * 16.0 + hs * 5.0));
  var hair = mix(0.8, 1.0, hairProfile) * (0.86 + 0.2 * fb) * (0.9 + 0.1 * brk);
  let fq = nF / (2.0 * max(hw * cellPx, 0.0001));                          // hair stripes per screen pixel: fade before they alias
  // finer fibres, four per hair and also fixed to the artwork: they only fade in once zoomed far enough to draw them
  // cleanly (off at 40 px per stitch and below) and take over from the coarse hair bands, so close-ups stay soft
  let nF2 = nF * 4.0;
  let uF2 = (tc * 0.5 + 0.5) * nF2 + s * nF2 * 0.28 + 0.3 * (0.9 * sin(s * 7.0 + hs * 6.3 + 3.7) + 0.4 * sin(s * 23.0 + hs * 2.1 + 3.7));
  let idx2 = floor(uF2);
  let fibre = mix(0.8, 1.0, smoothstep(0.5, 0.08, abs(fract(uF2) - 0.5))) * (0.86 + 0.2 * h21(vec2f(idx2, hs * 91.0 + 3.7)))
    * (0.9 + 0.1 * vn(vec2f(idx2 * 7.3, s * 16.0 + hs * 5.0 + 3.7)));
  let fibreAmt = detail * (1.0 - smoothstep(0.3, 0.5, nF2 / (2.0 * max(hw * cellPx, 0.0001))));
  hair = mix(1.0, mix(1.0, hair / 0.835, 1.8), detail * (1.0 - smoothstep(0.3, 0.5, fq)) * (1.0 - fibreAmt));   // averages to the thread colour
  hair = hair * mix(1.0, fibre / 0.835, fibreAmt);

  // two plies with a soft groove between them
  let ply = abs(fract((tc * 0.5 + 0.5) * 2.0 + s * 1.1 + hs) - 0.5) * 2.0;
  let plyShade = mix(mix(0.70, 0.84, ghostness), 1.0, smoothstep(1.0, 0.45, ply));

  // soft round body, wrapped light so it stays matte and plush
  let z = sqrt(max(0.0, 1.0 - tc * tc));
  let n = normalize(vec3f(dirPerp * tc, z));
  let wrap = clamp((dot(n, L) + 0.4) / 1.4, 0.0, 1.0);
  let lightAmt = mix(0.55, wrap, clamp(0.6 * boost, 0.0, 1.0));
  var shade = (0.62 + 0.72 * lightAmt) * mix(mix(0.50, 0.72, ghostness), 1.0, pow(max(z, 0.000001), mix(2.5, 1.0, ghostness)))
    * mix(mix(0.88, 0.66, ghostness), 1.0, smoothstep(0.0, 0.22, e));
  let sheen = pow(max(dot(n, H), 0.0), 7.0) * 0.1 * boost;
  let glint = step(0.972, h21(vec2f(idx, floor(s * 20.0) + hs * 3.0))) * 0.16 * detail * z;

  var col = thread * (shade * hair * plyShade + glint) + (thread * 0.6 + vec3f(0.015)) * sheen;
  var cov = (1.0 - smoothstep(hwE - aa, hwE + aa, ap)) * cap;

  // cashmere halo: a soft haze plus fine short hairs escaping the twist at random angles
  let out = ap - hwE;
  let haze = (1.0 - smoothstep(0.0, hw * 0.22, out)) * step(0.0, out) * 0.12 * detail * cap;
  col = mix(col, thread * (0.3 + 0.25 * wrap), clamp(haze * (1.0 - cov), 0.0, 1.0));
  cov = max(cov, haze);
  let side = sign(p + 0.000001);
  let along = s * 1.41421;
  let bins = 30.0;
  let k0 = floor(along * bins);
  for (var kk = -1; kk <= 1; kk++) {
    let k = k0 + f32(kk);
    let hk = h21(vec2f(k, hs * 13.0 + side * 3.0));
    if (hk < 0.45) { continue; }
    let root = vec2f((k + h21(vec2f(k, hs * 5.0 + side))) / bins, -hw * 0.08);
    let th = (0.3 + 0.9 * h21(vec2f(k + 7.0, hs * 11.0 + side))) * select(-1.0, 1.0, h21(vec2f(k, side + 19.0)) > 0.5);
    let len = hw * (0.25 + 0.5 * h21(vec2f(k + 3.0, hs * 23.0 + side)));
    let tip = root + vec2f(cos(th), abs(sin(th))) * len;
    let dHair = segDist(vec2f(along, out), root, tip);
    let hairW = 0.35 / cellPx + 0.0015;
    let ha = (1.0 - smoothstep(hairW * 0.5, hairW * 1.8, dHair)) * detail * cap * 0.55 * step(0.0, out + hw * 0.08);
    col = mix(col, thread * (0.55 + 0.3 * wrap), clamp(ha * (1.0 - cov * 0.6), 0.0, 1.0));
    cov = max(cov, ha);
  }
  return Leg(col, cov);
}

// ---- quilt stitch --------------------------------------------------------------------------------------------------
// A padded block per stitch (Figma reference: c3r2 mushroom cap, 9.9 x 10.1 px pitch).
// v2 (checkpoint 1): square, axis-aligned blocks with straight seams, soft and matte.
// v3 (round 3): the block stays square, but its thread is a set of parallel diagonal strands slanted lower-left to
// upper-right at the approved sideways slope (run 1.4 over rise 2, about 55 degrees), laid side by side over the
// padding like the Figma cap. Each strand is plush floss: fine hairs with a slight twist, a soft round profile and a
// shallow groove to its neighbour. A soft matte pillow dome lights the whole block; a haze and cloudy pile lie over
// the strands so crowns and grooves stay low in contrast. Seams run straight horizontally and vertically but are soft
// and padded: the block rolls gently into them, its edge is fuzzy (every strand ends at its own place) and the seam
// floor carries dark fuzz. Strand, hair and fibre contrast fade by screen frequency so the diagonals never alias.
// v4 (round 5): more space between blocks, like v2. The block half-size drops from 0.47 to 0.45 stitch and its corners
// round a little more (superellipse exponent 6), so a dark canvas groove about 2.5 px wide shows at 16 px per stitch
// (below 50% of the block plateau; v2 2.4 px, v3 1.5 px) and small dark diamonds open where four blocks meet. The contact
// shadow (0.55) and seam occlusion are back near v2 strength; the seam fill hugs the block edge and fringe hairs are
// denser but dimmer, so the gap stays soft and fuzzy rather than a hard black line. The dome is slightly flatter so the
// brighter tint the smaller block needs for tone parity does not blow out the crowns; gain and size tables recalibrated.
// v5 (round 6): the user asked for v4 with a 2.0 px gap. Only the block half-size changes, 0.45 -> 0.464 stitch (the ghost
// block keeps its 0.88 factor); the seam, contact shadow, fringe hairs, corner rounding and surface are v4's. Dark gap at
// 16 px per stitch (gap.py, below 50% of the block plateau, mean of the six ramp values) 2.03 px (v4 2.46), core below
// 35% 0.66 px (v4 1.22). Gain and size tables recalibrated with calib2.py.
//
// Stitch contract: stitch_quilt(cf, ci, f, thread, lum, cellPx, artCell, seed, under) -> vec4f
//   cf, ci, f   stitch-space position (y down), floor(cf), fract(cf)
//   thread      linear thread built exactly as the cross stitch branch does: dye(cellSample.rgb, photoGain), then
//               mix(ghost, thread, smoothstep(bare*0.5, bare*1.6, lum)), then * (0.95 + 0.1*hs3)
//   lum         the cell's sRGB luma, dot(cellSample.rgb, vec3f(0.299, 0.587, 0.114)) * cellSample.a
//   cellPx      screen px per stitch; artCell: artwork px per stitch (hair counts follow it, 16 for the series)
//   seed        u.d.y; under: canvasColor(cf, cellPx, seed) (linear)
//   returns     the final linear colour of the pixel, block + seam + contact shadow already composited over 'under',
//               with .a = 1 (a quilt block owns its whole cell): col = mix(col, q.rgb, q.a). The effect's stray-fibre
//               loop and the final shoulder()/toSrgb() then apply unchanged.
//
// Merge notes:
// - This file is a snippet, not a module (the pass B module already starts with diagnostic(off,derivative_uniformity);).
//   Paste it into the pass B stitch module after floss(). It calls the module's h21, vn and segDist; it declares
//   nothing at module scope. Loops: 8, 6 and 3 iterations, all constant-bounded.
// - Whole-image Quilt mode: call it for every present cell instead of the cross branch. A dark cell (lum under the
//   ghost ramp, bare = 0.07 -> 0.035..0.112) becomes a faint, flatter ghost block exactly where cross stitch draws the
//   ghost X, with the same area-mean luma.
// - Region mode: call it where the stitch map texel r*255 rounds to 1. Each block is self-contained in its cell, so no
//   neighbour cells are needed.
// - Texture reads: none of its own (0 per pixel). Only the caller's existing cellTex read for the cell (and its
//   mapTex read in region mode); the cross branch's neighbour read for the hole fill is not needed for quilt cells.
// - Tone: quilt_gain (per thread luma) x quilt_size (per screen px per stitch) hold the area-mean luma of a flat quilt
//   patch to the cross stitch patch at the same thread value; calibrated in harness.html against the real effect.

// thread gain so a flat quilt patch has the same area-mean luma as a flat cross stitch patch at the same thread value.
// A quilt block covers much more of the cell than an X, so it is dyed darker; piecewise linear in the cell's luma.
fn quilt_gain(lum: f32) -> f32 {
  let x = clamp(lum * 255.0, 10.0, 240.0);
  var kx = array<f32, 10>(10.0, 20.0, 29.0, 40.0, 60.0, 80.0, 120.0, 160.0, 200.0, 240.0);
  var kg = array<f32, 10>(1.856, 2.174, 2.060, 1.998, 1.915, 1.859, 1.861, 1.845, 1.886, 1.937);
  var i = 0;
  for (var k = 0; k < 8; k++) { if (x > kx[k + 1]) { i = k + 1; } }
  return mix(kg[i], kg[i + 1], clamp((x - kx[i]) / (kx[i + 1] - kx[i]), 0.0, 1.0));
}

// size term: point sampling at a given stitch size catches the seams, grooves and crests in slightly different
// proportions, and cross stitch drifts with size too, so parity is held by a small per-size factor. Rows: thread luma
// 120, 200, 240; columns: 8, 10, 12, 14, 16, 24, 32, 64 screen px per stitch (clamped outside). Calibrated in harness.html.
fn quilt_size(cellPx: f32, lum: f32) -> f32 {
  var kp = array<f32, 8>(8.0, 10.0, 12.0, 14.0, 16.0, 24.0, 32.0, 64.0);
  var kMid = array<f32, 8>(0.582, 0.698, 0.882, 0.980, 1.000, 0.936, 0.915, 0.927);
  var k200 = array<f32, 8>(0.578, 0.694, 0.882, 0.986, 1.000, 0.929, 0.906, 0.928);
  var k240 = array<f32, 8>(0.518, 0.626, 0.838, 0.969, 1.000, 0.896, 0.866, 0.890);
  let c = clamp(cellPx, 8.0, 64.0);
  var i = 0;
  for (var k = 0; k < 6; k++) { if (c > kp[k + 1]) { i = k + 1; } }
  let t = clamp((c - kp[i]) / (kp[i + 1] - kp[i]), 0.0, 1.0);
  let m = mix(kMid[i], kMid[i + 1], t);
  let a = mix(k200[i], k200[i + 1], t);
  let b = mix(k240[i], k240[i + 1], t);
  let x = lum * 255.0;
  return select(mix(a, b, clamp((x - 200.0) / 40.0, 0.0, 1.0)), mix(m, a, clamp((x - 120.0) / 80.0, 0.0, 1.0)), x < 200.0);
}

// pillow height at p (cell-centred, stitch units) for a block of half size h: a rounded dome whose contours go from
// round at the crown to squarish at the shoulders, easing gently toward the seam. 1 at the crown, 0 at the edge.
fn quilt_height(p: vec2f, h: f32) -> f32 {
  let u = abs(p / h);
  let u2 = u * u;
  let r4 = pow(u2.x * u2.x + u2.y * u2.y + 0.000001, 0.25);
  let r2 = length(u);
  let r = mix(r2, r4, smoothstep(0.25, 1.0, r4));
  let rc = min(r, 1.0);
  return max(1.0 - rc * rc, 0.0) * (0.8 + 0.2 * (1.0 - rc * rc * rc * rc));
}

fn stitch_quilt(cf: vec2f, ci: vec2f, f: vec2f, thread: vec3f, lum: f32, cellPx: f32, artCell: f32, seed: f32, under: vec3f) -> vec4f {
  let L = normalize(vec3f(-0.42, -0.62, 0.66));
  let aa = 0.75 / cellPx;
  let ghostness = 1.0 - smoothstep(0.035, 0.112, lum);
  let detail = smoothstep(4.0, 14.0, cellPx);
  let ghostDetail = smoothstep(12.0, 48.0, cellPx);
  let dtl = mix(detail, ghostDetail, ghostness);
  let big = smoothstep(7.0, 13.0, cellPx);                                  // seams and relief fade to their mean when tiny
  let hs = h21(ci + vec2f(seed, 0.37));
  let tint = thread * quilt_gain(lum) * quilt_size(cellPx, lum);

  // square, axis-aligned block centred in its stitch
  let p = f - vec2f(0.5);
  let hb = 0.464 * mix(1.0, 0.88, ghostness);                              // v5: 2.0 px canvas gap at 16 px (v4 0.45: 2.5 px)
  let q = abs(p) / hb;

  // diagonal strands: along = lower-left to upper-right at the sideways slope (1.4 across, 2 up; y points down),
  // across = perpendicular. Strands are fixed to the block, with a small per-block phase so blocks are not clones.
  let dirS = vec2f(0.573462, -0.819288);
  let nrmS = vec2f(0.819288, 0.573462);
  let pitch = 0.44;                                                          // strand spacing across, in stitches
  let along = dot(p, dirS);
  let acrossRaw = dot(p, nrmS);
  let uS = acrossRaw / pitch + 0.5 + (hs - 0.5) * 0.3
    + 0.05 * sin(along * 3.0 + hs * 6.3) + 0.025 * sin(along * 9.0 + hs * 11.7);    // strands wander a little
  let sIdx = floor(uS);
  let sfr = fract(uS);
  let tS = sfr * 2.0 - 1.0;                                                  // -1..1 across one strand
  let sh = h21(vec2f(sIdx + ci.x * 7.0, ci.y * 13.0 + hs * 37.0));          // per-strand variation
  let fqS = 1.0 / (pitch * cellPx);                                          // strands per screen px
  let strandAmt = (1.0 - smoothstep(0.16, 0.36, fqS)) * mix(1.0, 0.45, ghostness);

  // plush silhouette: a rounded square (superellipse, exponent 6); the edge wobbles softly and every strand ends at
  // its own place, so the square reads padded and fuzzy rather than cut
  let wob = (vn(cf * 9.0 + vec2f(seed * 1.3, 4.1)) - 0.5) * 0.05
    + (sh - 0.5) * 0.035 * strandAmt
    + (vn(cf * 37.0 + vec2f(2.7, seed)) - 0.5) * 0.03 * dtl * smoothstep(20.0, 40.0, cellPx);
  let q3 = q * q * q;
  let r8 = pow(q3.x * q3.x + q3.y * q3.y + 0.000001, 1.0 / 6.0);
  let d = (r8 - 1.0) * hb - wob;                                            // ~ signed distance to the block edge
  let feather = mix(0.012, 0.045, dtl) + 0.03 * smoothstep(20.0, 48.0, cellPx);
  let cov = 1.0 - smoothstep(-0.9 * aa - feather, 0.6 * aa + 0.3 * feather, d);

  // pillow dome normal from the height field (central differences: 4 evaluations, plus 1 for the occlusion)
  let e = 0.012;
  let gx = (quilt_height(p - vec2f(e, 0.0), hb) - quilt_height(p + vec2f(e, 0.0), hb)) / (2.0 * e);
  let gy = (quilt_height(p - vec2f(0.0, e), hb) - quilt_height(p + vec2f(0.0, e), hb)) / (2.0 * e);
  let relief = 0.36 * mix(1.0, 0.35, ghostness) * mix(0.5, 1.0, big);
  let hgt = quilt_height(p, hb);
  // each strand is a soft round cord: its normal tilts across the strand
  // (the tilt eases back to flat in the groove, so neighbouring cords meet softly instead of at a lit/unlit kink)
  let tilt = sin(3.14159 * tS) * 0.5 * strandAmt;
  let n = normalize(vec3f(clamp(vec2f(gx, gy) * relief, vec2f(-2.0), vec2f(2.0)) + nrmS * tilt, 1.0));
  let n0 = normalize(vec3f(clamp(vec2f(gx, gy) * relief, vec2f(-2.0), vec2f(2.0)), 1.0));
  let wrap = clamp((dot(n, L) + 0.75) / 1.75, 0.0, 1.0);
  let wrap0 = clamp((dot(n0, L) + 0.75) / 1.75, 0.0, 1.0);
  // gentle occlusion: the pad eases down into the seam
  let ao = mix(1.0, mix(mix(0.30, 0.66, ghostness), 1.0, pow(smoothstep(0.0, 1.0, hgt) + 0.000001, 0.75)), mix(0.35, 1.0, big));

  // shallow groove between strands; fades to its own mean (0.675 of the way up) when strands get too fine to draw
  let grooveDepth = 0.46;
  let groove = mix(grooveDepth, 1.0, pow(max(0.5 + 0.5 * cos(3.14159 * tS), 0.0) + 0.000001, 0.8));   // broad round cord, soft groove
  let grooveMean = grooveDepth + (1.0 - grooveDepth) * 0.5436;
  let grooveF = mix(grooveMean, groove, strandAmt);
  // each strand's crown is broken into soft tufts along its length, so it reads as fluffy floss rather than a glossy rib
  let tuft = 0.84 + 0.32 * vn(vec2f(along * 6.5 + sh * 17.0, sIdx * 3.1 + hs * 7.0));
  let strandTone = mix(1.0, (0.9 + 0.2 * sh) * mix(1.0, tuft, detail), strandAmt);

  // hairs along each strand with a slight twist, fixed to the artwork; finer fibres fade in at close zoom
  let nH = clamp(floor(0.45 * artCell * pitch) + 1.0, 2.0, 24.0);
  let uH = uS * nH + along * 0.6 + 0.06 * sin(along * 13.0 + sh * 9.0);
  let idx = floor(uH);
  let fb = h21(vec2f(idx + ci.y * 17.0, hs * 91.0 + ci.x));
  let fq = nH / (pitch * cellPx);
  var hair = mix(0.8, 1.0, smoothstep(0.5, 0.08, abs(fract(uH) - 0.5))) * (0.86 + 0.2 * fb)
    * (0.88 + 0.12 * vn(vec2f(idx * 7.3, along * 16.0 + hs * 5.0)));
  let nF2 = nH * 4.0;
  let uF2 = uS * nF2 + along * 2.4 + 0.3 * sin(along * 13.0 + sh * 9.0 + 3.7);
  let idx2 = floor(uF2);
  let fibre = mix(0.8, 1.0, smoothstep(0.5, 0.08, abs(fract(uF2) - 0.5))) * (0.86 + 0.2 * h21(vec2f(idx2 + ci.y * 17.0, hs * 91.0 + 3.7)))
    * (0.88 + 0.12 * vn(vec2f(idx2 * 7.3, along * 16.0 + hs * 5.0 + 3.7)));
  let fibreAmt = dtl * (1.0 - smoothstep(0.3, 0.5, nF2 / (pitch * cellPx)));
  hair = mix(1.0, mix(1.0, hair / 0.82, 0.7), dtl * (1.0 - smoothstep(0.3, 0.5, fq)) * (1.0 - fibreAmt));
  hair = hair * mix(1.0, fibre / 0.81, fibreAmt * 0.8);
  // cloudy pile, stretched along the strands, so the surface reads as fluffy floss
  let pv = vec2f(along, acrossRaw);
  let fineFuzz = (vn(vec2f(pv.x * 30.0 + 3.3, pv.y * 48.0 + seed * 2.0)) - 0.5) * 0.16 * smoothstep(20.0, 44.0, cellPx);
  let fuzz = 1.0 + (0.34 * vn(vec2f(pv.x * 5.0 + seed * 3.1, pv.y * 9.0)) + 0.22 * vn(vec2f(pv.x * 11.0 + 7.7, pv.y * 26.0 + seed)) - 0.28 + fineFuzz)
    * mix(1.0, 0.5, ghostness);

  // matte: wrapped diffuse only. A haze of loose fibre over the strands pulls crowns and grooves toward the smooth dome.
  let shade = (0.40 + 0.68 * wrap * wrap) * ao;
  let shade0 = (0.40 + 0.68 * wrap0 * wrap0) * ao;
  let strandy = tint * shade * hair * fuzz * grooveF * strandTone;
  let smooth0 = tint * shade0 * fuzz * grooveMean;
  let bcol = mix(strandy, smooth0, 0.36);

  // canvas in the seams: a soft contact shadow under the padding and dark fuzz from the pads either side
  var col = under * (1.0 - 0.55 * (1.0 - smoothstep(-0.02, 0.10, d)));
  let small = 1.0 - smoothstep(9.0, 16.0, cellPx);
  let seamFuzz = mix(1.0, 0.45 + 1.1 * vn(cf * 23.0 + vec2f(seed, 1.7)), smoothstep(16.0, 32.0, cellPx));
  col = mix(col, tint * mix(0.06, 0.26, small), clamp(mix(0.30, 0.45, small) * seamFuzz, 0.0, 1.0) * (1.0 - smoothstep(0.0, mix(0.10, 0.18, small), d)));

  // cashmere halo: haze just outside the silhouette, plus a few short hairs escaping over the seams
  let haze = (1.0 - smoothstep(0.0, 0.08, d)) * step(0.0, d) * 0.14 * dtl * smoothstep(16.0, 32.0, cellPx);
  col = mix(col, tint * (0.24 + 0.15 * wrap0), clamp(haze * (1.0 - cov), 0.0, 1.0));
  let sideEdge = q.x > q.y;                                                 // nearest edge: left/right or top/bottom
  let sgn = select(select(-1.0, 1.0, p.y > 0.0), select(-1.0, 1.0, p.x > 0.0), sideEdge);
  let side = sgn + select(0.0, 5.0, sideEdge);
  let bins = 12.0;
  let alongE = select(f.x, f.y, sideEdge);
  let k0 = floor(alongE * bins);
  var hairA = 0.0;
  for (var kk = -1; kk <= 1; kk++) {
    let k = k0 + f32(kk);
    if (k < 0.0 || k >= bins) { continue; }
    let hk = h21(vec2f(k, hs * 13.0 + side * 3.0));
    if (hk < 0.66) { continue; }
    let root = vec2f((k + h21(vec2f(k, hs * 5.0 + side))) / bins, -0.015);
    let th = (0.25 + 0.9 * h21(vec2f(k + 7.0, hs * 11.0 + side))) * select(-1.0, 1.0, h21(vec2f(k, side + 19.0)) > 0.5);
    let len = 0.03 + 0.05 * h21(vec2f(k + 3.0, hs * 23.0 + side));
    let tip = root + vec2f(cos(th), abs(sin(th))) * len;
    let dHair = segDist(vec2f(alongE, d), root, tip);
    let hairW = 0.35 / cellPx + 0.0015;
    let ha = (1.0 - smoothstep(hairW * 0.5, hairW * 1.8, dHair)) * dtl * 0.26 * step(-0.015, d) * smoothstep(14.0, 28.0, cellPx);
    hairA = max(hairA, ha);
  }
  col = mix(col, tint * (0.30 + 0.15 * wrap0), clamp(hairA * (1.0 - cov), 0.0, 1.0));

  col = mix(col, bcol, cov);
  return vec4f(max(col, vec3f(0.00003)), 1.0);                             // the seam floor stays a hair above pure black
}

@fragment fn fs_main(v: VOut) -> @location(0) vec4f {
  let outSize = u.a.xy;
  let inSize = u.a.zw;
  let cell = max(u.b.x, 1.0);                                             // nominal size: hair counts follow it
  let pitch = max(u.c.xy, vec2f(1.0));                                    // fitted pitch: whole stitches meet every edge
  let scale = max(u.b.y, 0.0001);
  let view = u.d.w;
  let grid = u.c.zw;
  let seed = u.d.y;
  let pr = textureLoad(probeTex, vec2i(0), 0);
  let photoGain = 0.46 * smoothstep(0.4, 0.6, pr.r) * (1.0 - smoothstep(0.1, 0.3, pr.g));   // x1.46 on stitched photos

  var cf = (v.pos.xy / scale + u.b.zw) / pitch;
  var cellPx = min(pitch.x, pitch.y) * scale;
  let oneX = view > 2.5 && view < 3.5;
  if (oneX) {
    let side = min(outSize.x, outSize.y) / 3.2;
    cf = (v.pos.xy - outSize * 0.5) / side + vec2f(1.5);
    cellPx = side;
  }
  let boost = select(1.0, 2.4, view > 3.5 && view < 4.5);
  let ci = floor(cf);
  let f = cf - ci;

  let insideGrid = all(ci >= vec2f(0.0)) && all(ci < grid);
  let texel = vec2i(clamp(ci, vec2f(0.0), grid - vec2f(1.0)));
  let cellSample = textureLoad(cellTex, texel, 0);
  let centreInImage = all((ci + vec2f(0.5)) * pitch <= inSize);          // always true on the fitted grid; kept as a bound

  if (view > 4.5 && view < 5.5) {
    let checker = select(0.0, 0.35, fract((ci.x + ci.y) * 0.5) < 0.25);
    return vec4f(f.x, f.y, checker, 1.0);
  }
  if (view > 5.5) {
    return vec4f(select(vec3f(0.0), cellSample.rgb, insideGrid), 1.0);
  }

  let cloth = clamp(u.e.rgb, vec3f(0.0), vec3f(1.0));                    // the cloth colour, sRGB
  let clothA = clamp(u.e.w, 0.0, 1.0);                                   // its opacity: 0 = stitches with no fabric
  let lift = smoothstep(0.06, 0.45, dot(cloth, vec3f(0.299, 0.587, 0.114)));
  var col = canvasColor(cf, cellPx, seed, cloth) * clothA;
  if (view > 1.5 && view < 2.5) { col = toLin(vec3f(0.18)); }

  // the faint ghost X in the negative space: a touch above the cloth on dark fabric, and on light fabric
  // bright enough that the floss shading lands it just under the weave
  var ghost = toLin(mix(vec3f(0.066, 0.073, 0.063) * (cloth / max(vec3f(0.0196, 0.0275, 0.0235), vec3f(0.0001))),
                        cloth * 1.08, lift));
  let detail = select(smoothstep(4.0, 14.0, cellPx), 1.0, boost > 1.5);  // fibres, haze and glints are on from ~14 px per stitch
  let ghostDetail = select(smoothstep(12.0, 48.0, cellPx), 1.0, boost > 1.5);
  let strayDetail = select(smoothstep(8.0, 16.0, cellPx), 1.0, boost > 1.5);

  var present = insideGrid && centreInImage;
  if (view > 0.5 && view < 1.5) { present = false; }

  // whole-image stitch type: u.d.z 0 = cross stitch, 1 = quilt
  if (present && u.d.z > 0.5) {
    let lumQ = dot(cellSample.rgb, vec3f(0.299, 0.587, 0.114)) * cellSample.a;
    let hs3Q = h21(ci * 3.17 + vec2f(seed, 8.9));
    var threadQ = dye(cellSample.rgb, photoGain);
    threadQ = mix(ghost, threadQ, smoothstep(u.d.x * 0.5, u.d.x * 1.6, lumQ));
    threadQ = threadQ * (0.95 + 0.1 * hs3Q);
    let qb = stitch_quilt(cf, ci, f, threadQ, lumQ, cellPx, cell, seed, col);
    col = mix(col, qb.rgb, qb.a);
  } else if (present) {
    let lum = dot(cellSample.rgb, vec3f(0.299, 0.587, 0.114)) * cellSample.a;
    let hs = h21(ci + vec2f(seed, 0.37));
    let hs2 = h21(ci * 1.93 + vec2f(5.1, seed));
    let hs3 = h21(ci * 3.17 + vec2f(seed, 8.9));
    var thread = dye(cellSample.rgb, photoGain);
    thread = mix(ghost, thread, smoothstep(u.d.x * 0.5, u.d.x * 1.6, lum));   // dark cells become the ghost thread
    var ghostness = 1.0 - smoothstep(u.d.x * 0.5, u.d.x * 1.6, lum);
    if (oneX) { thread = toLin(vec3f(0.91, 0.88, 0.84)); ghostness = 0.0; }
    thread = thread * (0.95 + 0.1 * hs3);                                   // dye lot and tension variation
    let legDetail = mix(detail, ghostDetail, ghostness);                     // the ghost X keeps its original, quiet surface

    // hand imperfections: slight rotation, offset, uneven width, a little bow in each leg, the odd slack leg
    let slack = step(0.95, hs3);
    let q = rot2(f - vec2f(0.5) - (vec2f(hs, hs2) - 0.5) * 0.03, (hs2 - 0.5) * 0.07) + vec2f(0.5);
    let aa = 0.75 / cellPx;
    // thread legs about 6 px wide at 16 px (one full ply); ghost legs stay about as narrow as they always were
    let hwBase = 0.170 * (0.93 + 0.14 * hs2) * (1.0 + 0.1 * slack) * mix(1.0, 0.80, ghostness);

    let s1 = (q.x + q.y) * 0.5;
    let s2 = (q.x - q.y + 1.0) * 0.5;
    let bow1 = (hs - 0.5) * (0.022 + 0.03 * slack) * (1.0 - (2.0 * s1 - 1.0) * (2.0 * s1 - 1.0));
    let bow2 = (hs3 - 0.5) * (0.022 + 0.03 * slack) * (1.0 - (2.0 * s2 - 1.0) * (2.0 * s2 - 1.0));
    let p1 = (q.x - q.y) * 0.70710678 + bow1;
    let p2 = (q.x + q.y - 1.0) * 0.70710678 + bow2;
    let taper = mix(0.85, 0.55, ghostness);
    let hw1 = hwBase * mix(taper, 1.0, smoothstep(0.0, 0.24, min(s1, 1.0 - s1)));
    let hw2 = hwBase * mix(taper, 1.0, smoothstep(0.0, 0.24, min(s2, 1.0 - s2)));

    let bottom = floss(s2, p2, vec2f(0.70710678, 0.70710678), hw2, thread * 0.94, hs2 * 7.0, legDetail, boost, cellPx, cell, ghostness);
    let top = floss(s1, p1, vec2f(0.70710678, -0.70710678), hw1, thread, hs * 7.0, legDetail, boost, cellPx, cell, ghostness);

    // contact shadow in the cloth around the stitch
    let gap = min(abs(p1) - hw1, abs(p2) - hw2);
    let capBoth = max(smoothstep(0.015, 0.08, min(s1, 1.0 - s1)), smoothstep(0.015, 0.08, min(s2, 1.0 - s2)));
    col = col * (1.0 - 0.72 * (1.0 - smoothstep(0.0, 0.09, gap)) * capBoth);

    // hole fill: loose fibres of a lit stitch soften the canvas showing between its legs, as in the photos.
    // Near a cell edge the fill leans to the brighter neighbour across that edge and is measured from a nominal
    // leg width, so it runs continuously from stitch to stitch and fades out into bare canvas without a step.
    let ex = min(f.x, 1.0 - f.x);
    let ey = min(f.y, 1.0 - f.y);
    let nbStep = select(vec2f(0.0, select(-1.0, 1.0, f.y > 0.5)), vec2f(select(-1.0, 1.0, f.x > 0.5), 0.0), ex < ey);
    let nbCell = clamp(ci + nbStep, vec2f(0.0), grid - vec2f(1.0));
    let nbSample = textureLoad(cellTex, vec2i(nbCell), 0);
    let nbLum = dot(nbSample.rgb, vec3f(0.299, 0.587, 0.114)) * nbSample.a;
    let nbRamp = smoothstep(u.d.x * 0.5, u.d.x * 1.6, nbLum);
    let fillOwn = smoothstep(0.08, 0.45, lum) * (1.0 - ghostness);
    let fillNb = smoothstep(0.08, 0.45, nbLum) * nbRamp;
    let lean = (1.0 - smoothstep(0.0, 0.15, min(ex, ey))) * step(fillOwn, fillNb);
    let fillGap = min(abs(p1) - 0.170 * mix(0.85, 1.0, smoothstep(0.0, 0.24, min(s1, 1.0 - s1))),
                      abs(p2) - 0.170 * mix(0.85, 1.0, smoothstep(0.0, 0.24, min(s2, 1.0 - s2))));
    let halo = 0.12 * (1.0 - smoothstep(0.0, 0.30, fillGap)) * capBoth * mix(fillOwn, fillNb, lean);
    let nbThread = mix(ghost, dye(nbSample.rgb, photoGain), nbRamp) * (0.95 + 0.1 * h21(nbCell * 3.17 + vec2f(seed, 8.9)));
    col = mix(col, mix(thread, nbThread, lean) * 0.12, halo);

    // bottom strand, shaded where the top strand lies across it
    var bcol = bottom.col * (1.0 - 0.5 * (1.0 - smoothstep(hw1 * 0.85, hw1 * 1.9, abs(p1))) * smoothstep(0.02, 0.08, min(s1, 1.0 - s1)));
    col = mix(col, bcol, bottom.cov);
    col = mix(col, top.col, top.cov);

    // needle holes darken only the canvas that is still exposed, not thread lying over them
    let holeD = length(vec2f(ex, ey));
    col = col * (1.0 - 0.55 * mix(1.0, 0.45, lift) * (1.0 - smoothstep(0.03, 0.11, holeD)) * (1.0 - max(top.cov, bottom.cov)));
  }

  // stray fibres: a few long loose hairs lifting off lit stitches and wandering over their neighbours
  if (strayDetail > 0.001 && !(view > 0.5 && view < 1.5)) {
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        let nc = ci + vec2f(f32(dx), f32(dy));
        if (!(all(nc >= vec2f(0.0)) && all(nc < grid) && all((nc + vec2f(0.5)) * pitch <= inSize)) && !oneX) { continue; }
        let hsn = h21(nc * 2.71 + vec2f(seed, 4.4));
        if (hsn >= 0.05) { continue; }
        let ns = textureLoad(cellTex, vec2i(clamp(nc, vec2f(0.0), grid - vec2f(1.0))), 0);
        let nl = dot(ns.rgb, vec3f(0.299, 0.587, 0.114));
        if (nl <= 0.45 && !oneX) { continue; }                             // only lit stitches shed; nothing starts on canvas
        var sc = dye(ns.rgb, photoGain);
        if (oneX) { sc = toLin(vec3f(0.91, 0.88, 0.84)); }
        let ang = h21(nc + vec2f(9.1, seed)) * 6.2832;
        let len = 1.0 + 1.3 * h21(nc + vec2f(2.3, 7.7));                    // 1 to 2.3 stitches, inside the 5x5 search
        let dir = vec2f(cos(ang), sin(ang));
        let perp = vec2f(-dir.y, dir.x);
        let curl = (h21(nc + vec2f(5.5, 1.3)) - 0.5) * 1.1;
        let p0 = nc + vec2f(0.5) + (vec2f(h21(nc + vec2f(3.0)), h21(nc + vec2f(6.0))) - 0.5) * 0.4;
        let p1s = p0 + dir * len * 0.34 + perp * curl * 0.35;
        let p2s = p0 + dir * len * 0.68 + perp * curl * 0.9;
        let p3s = p0 + dir * len + perp * curl * 1.25;
        let d = min(segDist(cf, p0, p1s), min(segDist(cf, p1s, p2s), segDist(cf, p2s, p3s)));
        let width = max(0.35 / cellPx + 0.002, 1.2 / cellPx);                // never thinner than ~1.2 screen px, so it cannot alias
        let tipFade = 1.0 - smoothstep(len * 0.6, len * 1.02, length(cf - p0));
        let hairA = (1.0 - smoothstep(width * 0.4, width * 1.7, d)) * 0.55 * strayDetail * tipFade;
        col = mix(col, sc * 0.95, hairA);
      }
    }
  }
  // The cloth is only where the layer has something on it: an opaque layer is covered edge to edge (unchanged),
  // and a cut-out keeps its transparency instead of being filled in. With no cloth, only stitched cells remain.
  let lumCell = dot(cellSample.rgb, vec3f(0.299, 0.587, 0.114)) * cellSample.a;
  let litCell = smoothstep(u.d.x * 0.5, u.d.x * 1.6, lumCell);
  let here = select(0.0, 1.0, insideGrid && centreInImage);
  let outA = clamp(cellSample.a * 1.2, 0.0, 1.0) * here * mix(litCell, 1.0, clothA);
  return vec4f(toSrgb(shoulder(col)) * outA, outA);                      // premultiplied, as Figma effects expect
}
` })

  st.cellPipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: {
      module: st.cellModule,
      entryPoint: "vs_main",
      buffers: [{ arrayStride: 16, attributes: [
        { shaderLocation: 0, format: "float32x2", offset: 0 },
        { shaderLocation: 1, format: "float32x2", offset: 8 },
      ] }],
    },
    fragment: { module: st.cellModule, entryPoint: "fs_main", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  })

  st.defPipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: {
      module: st.defModule,
      entryPoint: "vs_main",
      buffers: [{ arrayStride: 16, attributes: [
        { shaderLocation: 0, format: "float32x2", offset: 0 },
        { shaderLocation: 1, format: "float32x2", offset: 8 },
      ] }],
    },
    fragment: { module: st.defModule, entryPoint: "fs_main", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  })

  st.probePipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: {
      module: st.probeModule,
      entryPoint: "vs_main",
      buffers: [{ arrayStride: 16, attributes: [
        { shaderLocation: 0, format: "float32x2", offset: 0 },
        { shaderLocation: 1, format: "float32x2", offset: 8 },
      ] }],
    },
    fragment: { module: st.probeModule, entryPoint: "fs_main", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  })
  st.probe = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING })
}

function render(device, frame) {
  const st = frame.state
  if (frame.input == null) {
    const enc0 = device.createCommandEncoder()
    const p0 = enc0.beginRenderPass({ colorAttachments: [{ view: frame.output.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }] })
    p0.end()
    device.queue.submit([enc0.finish()])
    return
  }
  const params = frame.params || {}
  const inW = frame.input.width
  const inH = frame.input.height
  const outW = frame.output.width
  const outH = frame.output.height
  const cell = Math.max(2, Number(params.stitchSize) || 16)
  const viewScale = params.viewScale == null ? outW / inW : Number(params.viewScale)
  const offX = params.viewOffsetX == null ? 0 : Number(params.viewOffsetX)
  const offY = params.viewOffsetY == null ? 0 : Number(params.viewOffsetY)
  const debugView = params.debugView == null ? 0 : Number(params.debugView)
  // The cloth is always this black. It is a fixed constant, not a property: any `cloth` value saved by an
  // older file is ignored, so those files render exactly as they do now.
  // (Case study only: the canvas-color demo passes demoCloth to show what a picker would have done.)
  const cloth = params.demoCloth || { r: 5 / 255, g: 7 / 255, b: 6 / 255, a: 1 }
  // fit a whole number of stitches on each axis, so the last column and row end exactly on the layer edge
  // (a partial stitch there showed bare canvas as a dark rim). The pitch stretches by at most 1 / (2 n).
  const gridW = Math.max(1, Math.round(inW / cell))
  const gridH = Math.max(1, Math.round(inH / cell))
  const cellX = inW / gridW
  const cellY = inH / gridH

  if (!st.cells || st.cellsW !== gridW || st.cellsH !== gridH) {
    if (st.cells) st.cells.destroy()
    if (st.cellsSharp) st.cellsSharp.destroy()
    st.cells = device.createTexture({
      size: [gridW, gridH],
      format: "rgba8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    })
    st.cellsSharp = device.createTexture({
      size: [gridW, gridH],
      format: "rgba8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    })
    st.cellsW = gridW
    st.cellsH = gridH
  }

  if (st.stitchFormat !== frame.output.format) {
    st.stitchPipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: {
        module: st.stitchModule,
        entryPoint: "vs_main",
        buffers: [{ arrayStride: 16, attributes: [
          { shaderLocation: 0, format: "float32x2", offset: 0 },
          { shaderLocation: 1, format: "float32x2", offset: 8 },
        ] }],
      },
      fragment: { module: st.stitchModule, entryPoint: "fs_main", targets: [{ format: frame.output.format }] },
      primitive: { topology: "triangle-list" },
    })
    st.stitchFormat = frame.output.format
  }

  const adj = (name, scale) => {
    const v = Number(params[name])
    return Number.isFinite(v) ? v / scale : 0
  }
  device.queue.writeBuffer(st.cellUniforms, 0, new Float32Array([
    cell, inW, inH, adj("exposure", 1),
    adj("contrast", 100), adj("shadows", 100), adj("temperature", 100), adj("tint", 100),
    adj("vibrance", 100), Math.min(20, Math.max(8, Math.ceil(Math.max(cellX, cellY) / 2))), cellX, cellY,
  ]))
  const bare = 0.07
  // Definition is fixed at its calibrated amount (50); it is not a user control
  const definition = 50
  device.queue.writeBuffer(st.defUniforms, 0, new Float32Array([
    Number.isFinite(definition) ? definition / 100 : 0.5, Math.pow(bare * 1.6, 2.2), gridW, gridH,
    cellX, cellY, inW, inH,
  ]))
  device.queue.writeBuffer(st.stitchUniforms, 0, new Float32Array([
    outW, outH, inW, inH,
    cell, viewScale, offX, offY,
    cellX, cellY, gridW, gridH,
    bare, 0.0, Number(params.stitchType) === 1 ? 1 : 0, debugView,
    cloth.r, cloth.g, cloth.b, cloth.a,
  ]))

  // probe windows are at least 16 px, so small stitch sizes still see whole source stitches with their gaps
  device.queue.writeBuffer(st.probeUniforms, 0, new Float32Array([Math.max(cell, 16), inW, inH, 24]))

  const encoder = device.createCommandEncoder()

  const probeBind = device.createBindGroup({
    layout: st.probePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: st.probeUniforms } },
      { binding: 1, resource: frame.input.createView() },
      { binding: 2, resource: st.sampler },
    ],
  })
  const passP = encoder.beginRenderPass({
    colorAttachments: [{ view: st.probe.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
  })
  passP.setPipeline(st.probePipeline)
  passP.setVertexBuffer(0, st.quad)
  passP.setBindGroup(0, probeBind)
  passP.draw(6)
  passP.end()

  const cellBind = device.createBindGroup({
    layout: st.cellPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: st.cellUniforms } },
      { binding: 1, resource: frame.input.createView() },
      { binding: 2, resource: st.sampler },
    ],
  })
  const passA = encoder.beginRenderPass({
    colorAttachments: [{ view: st.cells.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
  })
  passA.setPipeline(st.cellPipeline)
  passA.setVertexBuffer(0, st.quad)
  passA.setBindGroup(0, cellBind)
  passA.draw(6)
  passA.end()

  const defBind = device.createBindGroup({
    layout: st.defPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: st.defUniforms } },
      { binding: 1, resource: frame.input.createView() },
      { binding: 2, resource: st.sampler },
      { binding: 3, resource: st.cells.createView() },
      { binding: 4, resource: st.probe.createView() },
    ],
  })
  const passA2 = encoder.beginRenderPass({
    colorAttachments: [{ view: st.cellsSharp.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
  })
  passA2.setPipeline(st.defPipeline)
  passA2.setVertexBuffer(0, st.quad)
  passA2.setBindGroup(0, defBind)
  passA2.draw(6)
  passA2.end()

  const stitchBind = device.createBindGroup({
    layout: st.stitchPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: st.stitchUniforms } },
      { binding: 1, resource: st.cellsSharp.createView() },
      { binding: 2, resource: st.probe.createView() },
    ],
  })
  const passB = encoder.beginRenderPass({
    colorAttachments: [{ view: frame.output.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
  })
  passB.setPipeline(st.stitchPipeline)
  passB.setVertexBuffer(0, st.quad)
  passB.setBindGroup(0, stitchBind)
  passB.draw(6)
  passB.end()

  device.queue.submit([encoder.finish()])
}


export const PRESET = { exposure: 0, contrast: 0, shadows: 0, temperature: 0, tint: 0, vibrance: 0 };
export async function mountLiveStitch(canvases, imageUrl) {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter(); if (!adapter) return null;
  const device = await adapter.requestDevice();
  const bmp = await createImageBitmap(await (await fetch(imageUrl)).blob());
  const W = bmp.width, H = bmp.height;
  const tex = device.createTexture({ size: [W, H], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex, premultipliedAlpha: true }, [W, H]);
  const format = navigator.gpu.getPreferredCanvasFormat();
  // Stitch sizes are given as px on a 1200 px wide picture (as in the case study renders); the source is
  // sharper, so sizes scale up to match. Each canvas draws at its on-screen device pixels, so the shader's
  // own anti-aliasing does the work and nothing is resampled by the browser.
  const k = W / 1200;
  // Large stitches carry fine hair and quilting detail, so they draw at 2x and let the browser average it down;
  // small stitches draw 1:1, since supersampling them makes the cross pattern shimmer.
  const fit = (c, ss = 1) => { const w = Math.max(1, Math.round(c.clientWidth * (devicePixelRatio || 1) * ss));
    const h = Math.round(w * H / W); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; } return false; };
  const views = canvases.map(c => {
    fit(c);
    const ctx = c.getContext('webgpu'); ctx.configure({ device, format, alphaMode: 'premultiplied' });
    const frame = { state: {}, params: {}, input: tex, output: null, time: 0, deltaTime: 0, frame: 0 };
    setup(device, frame);
    return { c, ctx, frame, type: Number(c.dataset.stitchType) || 0, cloth: null };
  });
  const pending = views.map(() => null); let raf = 0;
  const draw = () => { raf = 0;
    views.forEach((v, i) => { if (pending[i] == null) return; const size = pending[i]; pending[i] = null;
      fit(v.c, size >= 45 ? 2 : 1);
      v.frame.output = v.ctx.getCurrentTexture();
      v.frame.params = Object.assign({ stitchSize: size * k, stitchType: v.type, demoCloth: v.cloth }, PRESET); render(device, v.frame); v.last = size; }); };
  new ResizeObserver(() => { let any = false; views.forEach((v, i) => { if (fit(v.c, v.last >= 45 ? 2 : 1) && v.last != null) { pending[i] = v.last; any = true; } });
    if (any && !raf) raf = requestAnimationFrame(draw); }).observe(canvases[0].parentElement.parentElement);
  // set(size) draws every canvas; set(size, i) draws only canvas i
  return { set(size, i) { if (i == null) pending.fill(size); else pending[i] = size; if (!raf) raf = requestAnimationFrame(draw); },
    // cloth(i, {r,g,b}) redraws canvas i on that canvas color (sRGB 0..1)
    cloth(i, c) { views[i].cloth = c ? { r: c.r, g: c.g, b: c.b, a: 1 } : null; if (views[i].last != null) this.set(views[i].last, i); }, device };
}
