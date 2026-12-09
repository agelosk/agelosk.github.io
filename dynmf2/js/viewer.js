// Motion viewer of the DynMF2 page: the trained model itself, rendered in the browser. Its Gaussians are drawn with the same
// Gaussian splatting as in training (an ellipse per Gaussian, sorted by depth and blended) and moved at every frame by the
// SE(3) transform of the one rigid motion it follows (viewer/splat/<scene>/: scene.json, splats.png). The list holds the
// model's rigid motions: click a name to see that motion alone, the eye to hide it. Axes are the SE(3) motions, lines the
// paths they carry one point along. "Camera frame" shows the model in the camera's coordinates, where the static motion (what
// stands still, found like every other motion, never masked) moves as one rigid piece: it is the camera's motion.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

const SCENES = [
    { id: 'windmill', name: 'Paper windmill', sub: 'iPhone' },
    { id: 'creeper', name: 'Creeper', sub: 'iPhone' },
    { id: 'handwavy', name: 'Handwavy', sub: 'iPhone' },
    { id: 'spin', name: 'Spin', sub: 'iPhone' },
    { id: 'sriracha-tree', name: 'Sriracha tree', sub: 'iPhone' },
    { id: 'teddy', name: 'Teddy', sub: 'iPhone' },
    { id: 'balloon2', name: 'Balloon 2', sub: 'NVIDIA' },
    { id: 'playground', name: 'Playground', sub: 'NVIDIA' },
    { id: 'umbrella', name: 'Umbrella', sub: 'NVIDIA' },
];
// per scene, the motions neither listed nor drawn (picked by eye): small pieces that float as ghosts when seen from the side.
// A render check with all = true still draws them.
const HIDE = { windmill: [1, 3, 4, 10, 11] };
const MIN_PIX = 4;                              // a motion is in view when it covers this many grid pixels of the shown frame;
                                                // every motion in view in at least one shown frame gets a row, a colour, axes
                                                // and a path, whatever its size
const ORBIT = [75, 50];                         // degrees the view may turn from where it starts: to either side, and up or
                                                // down (it stays on the input camera's side of the scene)
const MAXK = 48;                                // motions a model may have (the shader's uniform arrays: 4 vec4 per motion,
                                                // 192 of the 256 vertex uniform vectors WebGL2 guarantees; Umbrella has 38)
const GREY = [0.62, 0.62, 0.62];               // "Colour by motion": the motions without a row
const BLUE = '#2780e3';                       // the camera, and the static motion, which is the camera's motion
const STAGE = [0xf3 / 255, 0xf4 / 255, 0xf6 / 255];
const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const host = $('mv');
if (host) { setup(); }

function setup() {
    const box = $('mv-scenes');
    for (const s of SCENES) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.scene = s.id;
        b.setAttribute('aria-pressed', 'false');
        const img = document.createElement('img');
        img.src = `viewer/thumbs/${s.id}.jpg`;
        img.alt = '';
        const txt = document.createElement('span');
        txt.textContent = s.name;
        const sm = document.createElement('small');
        sm.textContent = s.sub;
        txt.appendChild(sm);
        b.append(img, txt);
        box.appendChild(b);
    }
    const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
            io.disconnect();
            init().catch(fail);
        }
    }, { rootMargin: '400px 0px' });
    io.observe(host);
}

function fail(e) {
    console.error(e);
    const l = $('mv-loading');
    l.hidden = false;
    l.textContent = 'The 4D viewer could not start in this browser. It needs WebGL 2.';
}

// ---- shaders: 3D Gaussian splatting as gsplat's classic rasteriser (EWA projection, 0.3 px dilation, 3 sigma, alpha < 0.999)
const splatVS = `
    precision highp float;
    precision highp int;
    precision highp usampler2D;
    uniform usampler2D uData;          // two RGBA32UI texels per Gaussian: mean xyz (float bits), rgba | half scales, motion, quaternion
    uniform vec4 uMot[${3 * MAXK}];      // per motion, the rows of [R | t] taking canonical points to world at the shown frame
    uniform vec4 uSty[${MAXK}];          // per motion: rgb the colour mixed in, a how much
    uniform vec4 uLev[${MAXK / 4}];       // per motion, four to a vec4: 0 hidden, 1 dimmed, 2 shown
    uniform vec3 uDim;
    uniform vec2 uFocal;               // focal lengths in drawing-buffer pixels
    uniform vec2 uViewport;            // drawing-buffer size in pixels
    uniform vec2 uTan;                 // tangent of the half field of view
    in float aIdx;
    out vec3 vColor;
    out float vOpacity;
    out vec2 vXY;
    void main() {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        int i = int(aIdx);
        ivec2 tc = ivec2((i & 1023) << 1, i >> 10);
        uvec4 A = texelFetch(uData, tc, 0);
        uvec4 B = texelFetch(uData, tc + ivec2(1, 0), 0);
        vec2 sxy = unpackHalf2x16(B.x), szk = unpackHalf2x16(B.y), qa = unpackHalf2x16(B.z), qb = unpackHalf2x16(B.w);
        int k = int(szk.y + 0.5);
        vec4 L4 = uLev[k >> 2];
        int c4 = k & 3;
        float lev = c4 == 0 ? L4.x : c4 == 1 ? L4.y : c4 == 2 ? L4.z : L4.w;
        if (lev < 0.5) { return; }
        vec4 r0 = uMot[3 * k], r1 = uMot[3 * k + 1], r2 = uMot[3 * k + 2];
        vec3 mu = uintBitsToFloat(A.xyz);
        vec4 pv = modelViewMatrix * vec4(dot(r0.xyz, mu) + r0.w, dot(r1.xyz, mu) + r1.w, dot(r2.xyz, mu) + r2.w, 1.0);
        vec4 clip = projectionMatrix * pv;
        if (clip.w <= 0.0) { return; }
        vec3 ndc = clip.xyz / clip.w;
        if (ndc.z < -1.0 || ndc.z > 1.0) { return; }
        // covariance: canonical R S S^T R^T, carried by the motion's rotation and the view
        vec4 q = normalize(vec4(qa.y, qb.x, qb.y, qa.x));        // x, y, z, w
        float x = q.x, y = q.y, z = q.z, w = q.w;
        mat3 R = mat3(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y),
                      2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x),
                      2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y));
        mat3 M = mat3(R[0] * sxy.x, R[1] * sxy.y, R[2] * szk.x);
        mat3 Wv = mat3(modelViewMatrix) * mat3(r0.x, r1.x, r2.x, r0.y, r1.y, r2.y, r0.z, r1.z, r2.z);
        mat3 T = Wv * M;
        mat3 Sv = T * transpose(T);
        float zf = -pv.z;
        float tx = clamp(pv.x / zf, -1.3 * uTan.x, 1.3 * uTan.x) * zf;
        float ty = clamp(pv.y / zf, -1.3 * uTan.y, 1.3 * uTan.y) * zf;
        mat3 J = mat3(uFocal.x / zf, 0.0, 0.0, 0.0, uFocal.y / zf, 0.0, uFocal.x * tx / (zf * zf), uFocal.y * ty / (zf * zf), 0.0);
        mat3 C = J * Sv * transpose(J);
        float a = C[0][0] + 0.3, b = C[0][1], c = C[1][1] + 0.3;
        float mid = 0.5 * (a + c), rad = length(vec2(0.5 * (a - c), b));
        float l1 = mid + rad, l2 = max(mid - rad, 0.01);
        vec2 v1 = abs(b) > 1e-12 ? normalize(vec2(b, l1 - a)) : (a >= c ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
        vec2 v2 = vec2(-v1.y, v1.x);
        float e1 = min(3.0 * sqrt(l1), 4096.0), e2 = min(3.0 * sqrt(l2), 4096.0);
        vec2 cpx = (ndc.xy * 0.5 + 0.5) * uViewport;
        if (cpx.x + e1 < 0.0 || cpx.x - e1 > uViewport.x || cpx.y + e1 < 0.0 || cpx.y - e1 > uViewport.y) { return; }
        vec2 off = position.x * e1 * v1 + position.y * e2 * v2;
        gl_Position = vec4(ndc.xy + off * 2.0 / uViewport, ndc.z, 1.0);
        vXY = position.xy * 3.0;
        uint cw = A.w;
        vec3 col = vec3(float(cw & 255u), float((cw >> 8) & 255u), float((cw >> 16) & 255u)) / 255.0;
        vOpacity = float(cw >> 24) / 255.0;
        vec4 sty = uSty[k];
        col = mix(col, sty.rgb, sty.a);
        if (lev < 1.5) { col = mix(col, uDim, 0.82); }
        vColor = col;
    }`;
const splatFS = `
    precision highp float;
    in vec3 vColor;
    in float vOpacity;
    in vec2 vXY;
    out highp vec4 fragColor;
    void main() {
        float al = min(0.999, vOpacity * exp(-0.5 * dot(vXY, vXY)));
        if (al < 1.0 / 255.0) { discard; }
        fragColor = vec4(vColor * al, al);
    }`;

async function init() {
    const canvas = $('mv-canvas'), stage = $('mv-stage'), loading = $('mv-loading');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    if (!renderer.capabilities.isWebGL2) { throw new Error('WebGL 2 is needed'); }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const stageColor = new THREE.Color().setRGB(STAGE[0], STAGE[1], STAGE[2], THREE.SRGBColorSpace);
    renderer.setClearColor(stageColor);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 16 / 10, 0.01, 500);
    let controls = null;
    function makeControls() {           // OrbitControls takes its orbit axis from camera.up when it is made
        if (controls) { controls.dispose(); }
        controls = new OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.rotateSpeed = 0.5;     // half a turn per canvas height: monocular scenes only look whole near the input view
        controls.enableZoom = false;    // the wheel scrolls the page until the view is clicked
    }
    makeControls();
    canvas.addEventListener('pointerdown', () => { controls.enableZoom = true; });
    stage.addEventListener('pointerleave', () => { controls.enableZoom = false; });
    const world = new THREE.Group();    // world coordinates; in the camera frame its matrix is the camera's world-to-camera
    world.matrixAutoUpdate = false;
    scene.add(world);

    // the packed frame whose visibility counts stand for frame ti: the last one at or before it
    function shownIndex(fr, ti) {
        let i = Math.min(fr.length - 1, Math.max(0, Math.floor(ti / (fr.length > 1 ? fr[1] - fr[0] : 1))));
        while (i > 0 && fr[i] > ti) { i--; }
        return i;
    }

    // ---- state --------------------------------------------------------------------------------------------------------------
    let trainView = false, trainProj = false;   // the view is the video's own camera / the projection is its intrinsics
    let S = null, frameMode = 'world', t = 0, last = performance.now(), visible = true, solo = null, hover = null, loadId = 0, redraw = true;
    let playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cache = new Map();
    const canHover = window.matchMedia('(hover: hover)').matches;
    if (window.matchMedia('(pointer: coarse)').matches) { $('mv-hint').textContent = 'Drag to orbit, pinch to zoom, two fingers to pan'; }
    const blueRaw = new THREE.Color(BLUE);  // linear, for three's own materials
    const blueSRGB = [0x27 / 255, 0x80 / 255, 0xe3 / 255];
    const lineMats = new Set();

    // ---- maths --------------------------------------------------------------------------------------------------------------
    const bytes = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { u[i] = s.charCodeAt(i); } return u; };
    function worldToCam(cams, ti, out) {      // OpenCV world-to-camera [R|t], row-major 3 x 4
        const o = 12 * ti;
        return out.set(cams[o], cams[o + 1], cams[o + 2], cams[o + 3], cams[o + 4], cams[o + 5], cams[o + 6], cams[o + 7],
            cams[o + 8], cams[o + 9], cams[o + 10], cams[o + 11], 0, 0, 0, 1);
    }
    const _m = new THREE.Matrix4();
    function camToWorld(cams, ti, out) { return out.copy(worldToCam(cams, ti, _m)).invert(); }
    function camPose(cams, ti) {
        const e = camToWorld(cams, ti, new THREE.Matrix4()).elements;
        return { c: new THREE.Vector3(e[12], e[13], e[14]), f: new THREE.Vector3(e[8], e[9], e[10]), up: new THREE.Vector3(-e[4], -e[5], -e[6]) };
    }
    const _q = new THREE.Quaternion(), _p = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
    function motionMatrix(st, k, ti, out) {    // the world transform of motion k at frame ti (quaternion xyzw, translation)
        const a = (k * st.T + ti) * 7, p = st.poses;
        _q.set(p[a], p[a + 1], p[a + 2], p[a + 3]);
        _p.set(p[a + 4], p[a + 5], p[a + 6]);
        return out.compose(_p, _q, ONE);
    }
    const srgb = (rgb) => new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
    function darker(rgb) {                    // a little darker and stronger, to read on the light stage
        const c = srgb(rgb), h = {};
        c.getHSL(h, THREE.SRGBColorSpace);
        return c.setHSL(h.h, Math.min(1, h.s + 0.08), Math.max(0, h.l - 0.1), THREE.SRGBColorSpace);
    }

    // ---- loading ------------------------------------------------------------------------------------------------------------
    async function fetchBlob(url, onBytes) {
        const r = await fetch(url);
        if (!r.ok) { throw new Error(`${url}: ${r.status}`); }
        if (!r.body || !r.body.getReader) { const b = await r.blob(); onBytes(b.size); return b; }
        const reader = r.body.getReader(), parts = [];
        for (;;) {
            const { done, value } = await reader.read();
            if (done) { break; }
            parts.push(value);
            onBytes(value.length);
        }
        return new Blob(parts);
    }
    async function planes(blob, nbytes) {      // the PNG's RGB bytes, in order (alpha-free, so the canvas returns them exactly)
        const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        const cv = document.createElement('canvas');
        cv.width = bmp.width;
        cv.height = bmp.height;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(bmp, 0, 0);
        const px = cx.getImageData(0, 0, bmp.width, bmp.height).data, out = new Uint8Array(nbytes);
        for (let i = 0, j = 0; i < nbytes; j += 4) {
            out[i++] = px[j];
            if (i < nbytes) { out[i++] = px[j + 1]; }
            if (i < nbytes) { out[i++] = px[j + 2]; }
        }
        bmp.close && bmp.close();
        return out;
    }
    function load(id, onBytes) {
        if (!cache.has(id)) {
            const base = `viewer/splat/${id}/`;
            const p = Promise.all([fetchBlob(base + 'scene.json', onBytes), fetchBlob(base + 'splats.png', onBytes)])
                .then(async ([j, png]) => {
                    const data = JSON.parse(await j.text());
                    return { data, raw: await planes(png, 17 * data.splats.n) };
                });
            p.catch(() => cache.delete(id));
            cache.set(id, p);
        }
        return cache.get(id);
    }

    // ---- one scene ----------------------------------------------------------------------------------------------------------
    function fatLine(positions, color, width, opacity) {
        const g = new LineGeometry();
        g.setPositions(positions);
        const m = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthTest: false, depthWrite: false });
        m.resolution.set(stage.clientWidth || 800, stage.clientHeight || 500);
        lineMats.add(m);
        const l = new Line2(g, m);
        l.computeLineDistances();
        l.frustumCulled = false;
        l.renderOrder = 9;
        return l;
    }

    // the Gaussians: decoded from the byte planes into the GPU texture, plus canonical means for the depth sort
    function splats(data, raw) {
        const sp = data.splats, n = sp.n, K = data.K, toHalf = THREE.DataUtils.toHalfFloat;
        const start = new Array(K).fill(0);
        for (let k = 1; k < K; k++) { start[k] = start[k - 1] + sp.counts[k - 1]; }
        const rows = Math.ceil(n / 1024), u32 = new Uint32Array(2048 * rows * 4), f32 = new Float32Array(u32.buffer);
        const pos = new Float32Array(3 * n), [l0, l1] = sp.logscale, ls = (l1 - l0) / 255;
        const P = (p) => p * n;                   // start of byte plane p
        let k = 0;
        for (let i = 0; i < n; i++) {
            while (k < K - 1 && i >= start[k] + sp.counts[k]) { k++; }
            const lo = sp.pos_lo[k], hi = sp.pos_hi[k], o = 8 * i;
            for (let a = 0; a < 3; a++) {
                const qv = (raw[P(a) + i] << 8) | raw[P(3 + a) + i];
                const v = lo[a] + (qv / 65535) * (hi[a] - lo[a]);
                pos[3 * i + a] = v;
                f32[o + a] = v;
            }
            u32[o + 3] = (raw[P(13) + i] | (raw[P(14) + i] << 8) | (raw[P(15) + i] << 16) | (raw[P(16) + i] << 24)) >>> 0;
            const s0 = Math.exp(l0 + raw[P(6) + i] * ls), s1 = Math.exp(l0 + raw[P(7) + i] * ls), s2 = Math.exp(l0 + raw[P(8) + i] * ls);
            let qw = (raw[P(9) + i] << 24 >> 24), qx = (raw[P(10) + i] << 24 >> 24), qy = (raw[P(11) + i] << 24 >> 24), qz = (raw[P(12) + i] << 24 >> 24);
            const qn = Math.hypot(qw, qx, qy, qz) || 1;
            qw /= qn; qx /= qn; qy /= qn; qz /= qn;
            u32[o + 4] = (toHalf(s0) | (toHalf(s1) << 16)) >>> 0;
            u32[o + 5] = (toHalf(s2) | (toHalf(k) << 16)) >>> 0;
            u32[o + 6] = (toHalf(qw) | (toHalf(qx) << 16)) >>> 0;
            u32[o + 7] = (toHalf(qy) | (toHalf(qz) << 16)) >>> 0;
        }
        const tex = new THREE.DataTexture(u32, 2048, rows, THREE.RGBAIntegerFormat, THREE.UnsignedIntType);
        tex.internalFormat = 'RGBA32UI';
        tex.minFilter = tex.magFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.flipY = false;
        tex.needsUpdate = true;
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        const order = new Float32Array(n), aIdx = new THREE.InstancedBufferAttribute(order, 1);
        aIdx.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('aIdx', aIdx);
        g.instanceCount = 0;
        const u = {
            uData: { value: tex }, uMot: { value: new Float32Array(12 * MAXK) }, uSty: { value: new Float32Array(4 * MAXK) },
            uLev: { value: new Float32Array(MAXK) }, uDim: { value: new THREE.Vector3(...STAGE) },
            uFocal: { value: new THREE.Vector2(1, 1) }, uViewport: { value: new THREE.Vector2(1, 1) }, uTan: { value: new THREE.Vector2(1, 1) },
        };
        const mat = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3, uniforms: u, vertexShader: splatVS, fragmentShader: splatFS,
            transparent: true, depthTest: false, depthWrite: false,
            blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
            blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
            blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        });
        const mesh = new THREE.Mesh(g, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 1;
        return {
            n, start, cnt: sp.counts, pos, tex, geo: g, aIdx, order, mesh, u,
            z: new Float32Array(n), key: new Uint16Array(n), tmp: new Uint32Array(n), bins: new Uint32Array(65536),
            lastMV: new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0), mats: [...Array(K)].map(() => new THREE.Matrix4()),
        };
    }

    // a canonical point near the centre of motion k's Gaussians, picked as the export picks the larger motions' anchors: the
    // Gaussian nearest the mean of the 70 % closest to the per-axis median (without the export's opacity filter)
    function anchorOf(sp, k) {
        const s = sp.start[k], n = sp.cnt[k], P = sp.pos, at = (i, a) => P[3 * (s + i) + a];
        const med = [0, 1, 2].map((a) => Float32Array.from({ length: n }, (_, i) => at(i, a)).sort()[n >> 1]);
        const d = Float32Array.from({ length: n }, (_, i) => Math.hypot(at(i, 0) - med[0], at(i, 1) - med[1], at(i, 2) - med[2]));
        const cut = Float32Array.from(d).sort()[Math.floor(0.7 * (n - 1))];
        const c = [0, 0, 0];
        let m = 0;
        for (let i = 0; i < n; i++) { if (d[i] <= cut) { for (let a = 0; a < 3; a++) { c[a] += at(i, a); } m++; } }
        for (let a = 0; a < 3; a++) { c[a] /= m; }
        let best = 0, bd = Infinity;
        for (let i = 0; i < n; i++) {
            const e = Math.hypot(at(i, 0) - c[0], at(i, 1) - c[1], at(i, 2) - c[2]);
            if (e < bd) { bd = e; best = i; }
        }
        return new THREE.Vector3(at(best, 0), at(best, 1), at(best, 2));
    }

    function build({ data, raw }, hide = []) {
        const { K, T, bg } = data, tref = data.t_ref, Kr = data.K_render;
        if (K > MAXK) { throw new Error(`${K} motions: the viewer takes ${MAXK}`); }
        const poses = new Float32Array(bytes(data.poses_f32).buffer), cams = new Float32Array(bytes(data.cams_f32).buffer);
        const counts = data.counts;
        const pal = {};
        for (const [k, c] of Object.entries(data.palette)) { pal[Number(k)] = c; }
        const hidden = new Array(K).fill(false);
        for (const k of hide) { hidden[k] = true; }
        const hiddenList = hide.filter((k) => counts[k] > 0);
        const all = [...Array(K).keys()].filter((k) => k !== bg && counts[k] > 0 && !hidden[k]).sort((a, b) => counts[b] - counts[a]);
        // a motion gets a row when the model's own rendering of the input video shows it: MIN_PIX grid pixels in at least one
        // shown frame (data.vis). The others (a few Gaussians each) are drawn but get no row
        const seen = (k) => !data.vis || data.vis[k].some((v) => v >= MIN_PIX);
        const nMove = all.reduce((a, k) => a + counts[k], 0);
        const movers = all.filter(seen), small = all.filter((k) => !seen(k));
        const listed = new Array(K).fill(false);
        for (const k of [bg, ...movers]) { listed[k] = true; }
        const order = [bg, ...movers];
        const names = {}, swatch = {}, color = {};
        names[bg] = 'Static motion';
        swatch[bg] = BLUE;
        color[bg] = blueRaw.clone();
        movers.forEach((k, i) => {
            const c = pal[k] || [200, 200, 200];
            names[k] = `Motion ${i + 1}`;
            swatch[k] = `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
            color[k] = darker(c);
        });
        const sp = splats(data, raw);
        const st = {
            data, K, T, bg, tref, poses, cams, counts, order, listed, small, hidden, hiddenList, nMove, names, swatch, color, pal, sp,
            visible: new Array(K).fill(true), triads: [], paths: [], lastTi: -1, dirty: true, needSort: true,
            radius: data.scene_radius, visFrames: data.frames,
        };

        // in view: the motion covers MIN_PIX grid pixels of the nearest packed frame in the model's own rendering (data.vis)
        st.inView = (k, ti) => k === bg || !data.vis || data.vis[k][shownIndex(st.visFrames, ti)] >= MIN_PIX;
        // anchors: the movers' own (canonical positions), and for the static motion the scene centre
        const center = new THREE.Vector3(...data.scene_center), pref = camPose(cams, tref), cref = pref.c;
        st.depth = Math.max(1e-3, center.distanceTo(cref));
        // the subject's depth: the movers' anchors along the input camera's axis, weighted by their Gaussians
        let wsum = 0, dsum = 0;
        for (const [ks, xc] of Object.entries(data.anchors)) {
            const k = Number(ks);
            if (k === bg || !listed[k]) { continue; }
            const d = new THREE.Vector3(...xc).applyMatrix4(motionMatrix(st, k, tref, new THREE.Matrix4())).sub(cref).dot(pref.f);
            if (d > 0) { wsum += counts[k]; dsum += counts[k] * d; }
        }
        st.subjectDepth = wsum > 0 ? dsum / wsum : st.depth;
        const anchors = {};
        for (const [ks, xc] of Object.entries(data.anchors)) { if (listed[Number(ks)]) { anchors[Number(ks)] = new THREE.Vector3(...xc); } }
        for (const k of movers) { if (!anchors[k] && sp.cnt[k] > 0) { anchors[k] = anchorOf(sp, k); } }   // the export's 12 largest only
        anchors[bg] = center.clone().applyMatrix4(motionMatrix(st, bg, tref, new THREE.Matrix4()).invert());
        const M = new THREE.Matrix4(), W2C = new THREE.Matrix4();
        for (const [ks, xc] of Object.entries(anchors)) {
            const k = Number(ks), col3 = color[k];
            const Mref = motionMatrix(st, k, tref, new THREE.Matrix4()), aw = xc.clone().applyMatrix4(Mref);
            // the same size on screen from the input camera: a tenth of the anchor's distance from it
            const len = THREE.MathUtils.clamp(0.1 * aw.distanceTo(cref), st.radius * 0.015, st.radius * 0.09);
            // SE(3) frame: world-aligned at the reference frame, then carried by the motion
            const g = new THREE.Group();
            g.matrixAutoUpdate = false;
            for (const dir of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
                const ah = new THREE.ArrowHelper(new THREE.Vector3(...dir), new THREE.Vector3(), len, col3, len * 0.26, len * 0.14);
                ah.traverse((o) => { if (o.material) { o.material.depthTest = false; o.material.transparent = true; } o.renderOrder = 10; });
                g.add(ah);
            }
            g.userData = { k, aw, Minv: Mref.clone().invert() };
            st.triads.push(g);
            // paths in both frames, one polyline per run of frames where the motion is present
            for (const mode of ['world', 'camera']) {
                let run = null;
                const runs = [];
                for (let ti = 0; ti < T; ti++) {
                    if (!data.active[k][ti] || !st.inView(k, ti)) { run = null; continue; }
                    const p = xc.clone().applyMatrix4(motionMatrix(st, k, ti, M));
                    if (mode === 'camera') { p.applyMatrix4(worldToCam(cams, ti, W2C)); }
                    if (!run) { run = { t: [], pos: [] }; runs.push(run); }
                    run.t.push(ti);
                    run.pos.push(p.x, p.y, p.z);
                }
                for (const r of runs) {
                    if (r.t.length < 2) { continue; }
                    let ext = 0;
                    for (let i = 3; i < r.pos.length; i += 3) { ext = Math.max(ext, Math.hypot(r.pos[i] - r.pos[0], r.pos[i + 1] - r.pos[1], r.pos[i + 2] - r.pos[2])); }
                    if (ext < st.radius * 2e-3) { continue; }       // a motion that stays put draws no path
                    st.paths.push({ k, mode, t: r.t, faint: fatLine(r.pos, col3, 1.5, 0.25), past: fatLine(r.pos, col3, 3, 0.95) });
                }
            }
        }

        // camera path and frustum, in world coordinates
        const cpos = [];
        for (let i = 0; i < T; i++) { const c = camPose(cams, i).c; cpos.push(c.x, c.y, c.z); }
        let cext = 0;
        for (let i = 3; i < cpos.length; i += 3) { cext = Math.max(cext, Math.hypot(cpos[i] - cpos[0], cpos[i + 1] - cpos[1], cpos[i + 2] - cpos[2])); }
        const R0 = worldToCam(cams, 0, new THREE.Matrix4()), Rn = new THREE.Matrix4();
        let rot = 0;
        for (let i = 1; i < T; i++) {
            worldToCam(cams, i, Rn);
            const a = new THREE.Quaternion().setFromRotationMatrix(R0), b = new THREE.Quaternion().setFromRotationMatrix(Rn);
            rot = Math.max(rot, a.angleTo(b));
        }
        st.staticCamera = cext < st.radius * 0.01 && rot < THREE.MathUtils.degToRad(0.5);   // NVIDIA Truck: 0.3 % and 0.14 deg
        st.camPath = st.staticCamera ? new THREE.Group() : fatLine(cpos, blueRaw, 2, 0.9);
        st.frustumSize = 0.12 * st.subjectDepth;
        st.frustum = new THREE.LineSegments(new THREE.BufferGeometry(),
            new THREE.LineBasicMaterial({ color: blueRaw, transparent: true, depthTest: false, depthWrite: false }));
        st.frustum.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
        st.frustum.frustumCulled = false;
        st.frustum.renderOrder = 9;
        return st;
    }

    function dispose(st) {
        world.remove(st.sp.mesh, st.camPath, st.frustum, ...st.triads);
        for (const p of st.paths) { (p.mode === 'world' ? world : scene).remove(p.faint, p.past); }
        st.sp.geo.dispose(); st.sp.mesh.material.dispose(); st.sp.tex.dispose();
        st.frustum.geometry.dispose(); st.frustum.material.dispose();
        const lines = st.paths.flatMap((p) => [p.faint, p.past]);
        if (st.camPath.isLine2) { lines.push(st.camPath); }
        for (const l of lines) { l.geometry.dispose(); l.material.dispose(); lineMats.delete(l.material); }
        for (const g of st.triads) { g.traverse((o) => { if (o.material) { o.material.dispose(); } }); }   // ArrowHelper shares its geometries
    }

    // ---- visibility: 0 hidden, 1 dimmed (another row is hovered), 2 shown ----------------------------------------------------
    const isOn = (k) => (solo !== null ? k === solo : S.visible[k]);
    function level(k) {
        if (!isOn(k)) { return 0; }
        return hover !== null && hover !== k && isOn(hover) ? 1 : 2;
    }

    function listRows() {
        const ol = $('mv-rows');
        ol.textContent = '';
        for (const k of S.order) {
            const li = document.createElement('li');
            li.className = 'mv-row';
            li.dataset.k = String(k);
            const name = document.createElement('button');
            name.type = 'button';
            name.className = 'mv-name';
            name.title = 'Show only this motion';
            const sw = document.createElement('span');
            sw.className = 'sw';
            sw.style.background = S.swatch[k];
            const nm = document.createElement('span');
            nm.className = 'nm';
            nm.textContent = S.names[k];
            if (k === S.bg) { const sub = document.createElement('span'); sub.className = 'sub'; sub.textContent = 'the camera’s motion'; nm.appendChild(sub); }
            name.append(sw, nm);
            const n = document.createElement('span');
            n.className = 'mv-n';
            n.textContent = S.counts[k].toLocaleString('en-US');
            const eye = document.createElement('button');
            eye.type = 'button';
            eye.className = 'mv-eye';
            name.addEventListener('click', () => { solo = solo === k ? null : k; refresh(); });
            eye.addEventListener('click', () => {
                if (solo !== null) { for (let j = 0; j < S.K; j++) { S.visible[j] = j === solo; } solo = null; }
                S.visible[k] = !S.visible[k];
                refresh();
            });
            if (canHover) {                      // highlight on the name only: over the eye, a motion just switched back on
                name.addEventListener('mouseenter', () => { hover = k; S.dirty = true; });   // would dim all the others
                name.addEventListener('mouseleave', () => { hover = null; S.dirty = true; });
            }
            li.append(name, n, eye);
            ol.appendChild(li);
        }
        $('mv-count').textContent = `${S.order.length} motions`;
        const nh = S.hiddenList.length;
        $('mv-small').textContent = nh ? 'Small motions are not listed or drawn.' : 'Motions the video never shows are not listed.';
        $('mv-small').hidden = S.small.length === 0 && nh === 0;
        refresh();
    }

    function refresh() {
        for (const li of $('mv-rows').children) {
            const k = Number(li.dataset.k), on = isOn(k);
            li.classList.toggle('off', !on);
            const [name, , eye] = li.children;
            name.setAttribute('aria-pressed', String(solo === k));
            eye.setAttribute('aria-pressed', String(on));
            eye.setAttribute('aria-label', `${on ? 'Hide' : 'Show'} ${S.names[k]}`);
            eye.innerHTML = on ? EYE : EYE_OFF;
        }
        S.dirty = true;
    }

    function setTint(st) {                    // "Colour by motion": movers take 55 % of their colour (grey without a row), the
        const on = $('mv-tint').checked, sty = st.sp.u.uSty.value;     // static motion 15 % blue
        for (let k = 0; k < st.K; k++) {
            const c = k === st.bg ? blueSRGB : st.listed[k] ? (st.pal[k] || [200, 200, 200]).map((v) => v / 255) : GREY;
            sty.set([c[0], c[1], c[2], on ? (k === st.bg ? 0.15 : 0.55) : 0], 4 * k);
        }
        st.dirty = true;
    }

    function facts() {
        const n = S.order.length + S.small.length + S.hiddenList.length, gauss = S.counts.reduce((a, b) => a + b, 0), kb = n * S.T * 7 * 4 / 1000;
        const rows = [
            [String(n), 'rigid motions in the model, the static one included'],
            [`${kb.toFixed(1)} KB`, `for all the motion in the scene: ${n} motions × ${S.T} frames, a quaternion and a translation each, in float32`],
            [gauss.toLocaleString('en-US'), 'Gaussians, each following exactly one motion, never a blend'],
            [String(S.T), 'frames in the input video'],
        ];
        $('mv-facts').innerHTML = rows.map(([v, s]) => `<div class="mv-fact"><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join('');
    }

    function note() {
        const still = S && S.staticCamera;
        let s = trainView ? 'Training view: the video’s own camera at every frame, the one view each frame was seen from. Drag to turn to new views.'
            : frameMode === 'world'
            ? (still ? 'World frame: the static motion stands still.' : 'World frame: the static motion stands still and the camera (blue) moves.')
            : 'Camera frame: the camera stands still, and the static motion moves as one rigid piece: it is the camera’s motion (blue axes).';
        if (still && !trainView) { s += ' This video’s camera barely moves, so the two frames look alike.'; }
        $('mv-note').textContent = s;
    }

    function setTrain(view, proj) {
        trainView = view;
        trainProj = proj;
        $('mv-train').setAttribute('aria-pressed', String(view));
        $('mv-trainbox').hidden = !view;
        if (S) { S.dirty = true; note(); }
    }

    // the input camera's intrinsics on the canvas: the whole training image fits (the box marks it), the canvas around it
    // shows what lies beyond the image's edges
    function trainProjection() {
        const [W0, H0] = S.data.render_wh, Kr = S.data.K_render, [fx, fy, cx, cy] = [Kr[0][0], Kr[1][1], Kr[0][2], Kr[1][2]];
        const cw = stage.clientWidth, ch = stage.clientHeight, s = Math.min(cw / W0, ch / H0);
        const ox = (cw - s * W0) / 2, oy = (ch - s * H0) / 2, n = camera.near, f = camera.far;
        camera.projectionMatrix.set(2 * s * fx / cw, 0, 1 - 2 * (ox + s * cx) / cw, 0, 0, 2 * s * fy / ch, 2 * (oy + s * cy) / ch - 1, 0,
            0, 0, -(f + n) / (f - n), -2 * f * n / (f - n), 0, 0, -1, 0);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        Object.assign($('mv-trainbox').style, { left: `${ox}px`, top: `${oy}px`, width: `${s * W0}px`, height: `${s * H0}px` });
    }

    // the orbit stays within ORBIT of the current view's direction
    function limitOrbit() {
        const az = controls.getAzimuthalAngle(), po = controls.getPolarAngle(), d = THREE.MathUtils.degToRad;
        controls.minAzimuthAngle = az - d(ORBIT[0]);
        controls.maxAzimuthAngle = az + d(ORBIT[0]);
        controls.minPolarAngle = Math.max(0.05, po - d(ORBIT[1]));
        controls.maxPolarAngle = Math.min(Math.PI - 0.05, po + d(ORBIT[1]));
    }

    // the training view: in the camera frame, the eye at the video camera's centre with its intrinsics, so that every frame is
    // drawn from the one view it was trained on. Any drag, pan or zoom leaves it (the intrinsics stay until Reset view)
    function trainingView() {
        if (!S) { return; }
        frameMode = 'camera';
        for (const x of $('mv-frames').children) { x.setAttribute('aria-pressed', String(x.dataset.frame === 'camera')); }
        camera.near = S.radius * 0.005;
        camera.far = S.radius * 80;
        const target = new THREE.Vector3(0, 0, S.subjectDepth);
        camera.up.set(0, -1, 0);
        camera.position.set(0, 0, 0);
        camera.lookAt(target);
        makeControls();
        controls.target.copy(target);
        controls.update();
        limitOrbit();
        setTrain(true, true);
        resize();
        controls.addEventListener('change', () => { if (trainView) { setTrain(false, true); } });
        S.needSort = true;
    }

    function resetView() {
        if (!S) { return; }
        setTrain(false, false);
        const [, H0] = S.data.render_wh, fy = S.data.K_render[1][1];
        camera.fov = 2 * Math.atan(H0 / 2 / fy) * 180 / Math.PI;
        camera.near = S.radius * 0.005;
        camera.far = S.radius * 80;
        resize();
        let c, f, up;
        if (frameMode === 'camera') {
            c = new THREE.Vector3(); f = new THREE.Vector3(0, 0, 1); up = new THREE.Vector3(0, -1, 0);
        } else {
            ({ c, f, up } = camPose(S.cams, S.tref));
        }
        // orbit about the subject on the input camera's axis; start behind that camera, turned 10 degrees and raised 5
        const depth = S.subjectDepth, target = c.clone().add(f.clone().multiplyScalar(depth));
        const right = new THREE.Vector3().crossVectors(f, up).normalize();
        const off = f.clone().multiplyScalar(-depth * 1.4)
            .applyAxisAngle(up, THREE.MathUtils.degToRad(-10)).applyAxisAngle(right, THREE.MathUtils.degToRad(-5));
        camera.up.copy(up);
        camera.position.copy(target).add(off);
        camera.lookAt(target);
        makeControls();
        controls.target.copy(target);
        controls.update();
        limitOrbit();
        S.needSort = true;
    }

    async function show(id) {
        const my = ++loadId, info = SCENES.find((s) => s.id === id);
        for (const b of $('mv-scenes').children) { b.setAttribute('aria-pressed', String(b.dataset.scene === id)); }
        loading.hidden = false;
        let got = 0;
        loading.textContent = `Loading ${info.name}…`;
        let payload;
        try {
            payload = await load(id, (n) => { got += n; if (my === loadId) { loading.textContent = `Loading ${info.name}… ${(got / 1e6).toFixed(1)} MB`; } });
        } catch (e) {
            console.error(e);
            if (my === loadId) { loading.textContent = 'This scene could not be loaded. Pick it again to retry.'; }
            return;
        }
        if (my !== loadId) { return; }
        const st = build(payload, HIDE[id] || []);
        if (S) { dispose(S); }
        S = st;
        setTint(S);
        world.add(S.sp.mesh, S.camPath, S.frustum, ...S.triads);
        for (const p of S.paths) { (p.mode === 'world' ? world : scene).add(p.faint, p.past); }
        solo = null;
        hover = null;
        t = 0;
        $('mv-t').max = String(S.T - 1);
        listRows();
        facts();
        note();
        resetView();
        loading.hidden = true;
    }

    // ---- per frame ----------------------------------------------------------------------------------------------------------
    const Mk = new THREE.Matrix4(), Tm = new THREE.Matrix4();
    function updateFrustum(ti) {
        const { c, f, up } = camPose(S.cams, ti);
        const right = new THREE.Vector3().crossVectors(f, up).normalize();
        const [W0, H0] = S.data.render_wh, fy = S.data.K_render[1][1], s = S.frustumSize;
        const w = s * W0 / (2 * fy), h = s * H0 / (2 * fy), base = c.clone().add(f.clone().multiplyScalar(s));
        const cs = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => base.clone().add(right.clone().multiplyScalar(a * w)).add(up.clone().multiplyScalar(b * h)));
        const segs = [];
        for (let i = 0; i < 4; i++) { segs.push(c, cs[i], cs[i], cs[(i + 1) % 4]); }
        const arr = S.frustum.geometry.attributes.position.array;
        segs.forEach((p, i) => { arr[3 * i] = p.x; arr[3 * i + 1] = p.y; arr[3 * i + 2] = p.z; });
        S.frustum.geometry.attributes.position.needsUpdate = true;
    }

    // the Gaussians' motions and levels at frame ti; `all` draws every motion (the render check), else the list's choice
    function setMotions(ti, all) {
        const u = S.sp.u, mot = u.uMot.value, lev = u.uLev.value;
        for (let k = 0; k < S.K; k++) {
            const m = motionMatrix(S, k, ti, S.sp.mats[k]), e = m.elements;
            for (let r = 0; r < 3; r++) { mot.set([e[r], e[4 + r], e[8 + r], e[12 + r]], 12 * k + 4 * r); }
            const present = S.counts[k] > 0 && S.data.active[k][ti];
            lev[k] = !present ? 0 : all ? 2 : S.hidden[k] ? 0 : level(k);   // the motions without a row follow solo and hover
        }
        S.needSort = true;
    }

    function updateFrame(ti) {
        if (frameMode === 'camera') { worldToCam(S.cams, ti, world.matrix); } else { world.matrix.identity(); }
        world.matrixWorldNeedsUpdate = true;
        setMotions(ti, false);
        const showAxes = $('mv-axes').checked, showPaths = $('mv-paths').checked, showCam = $('mv-cam').checked;
        for (const g of S.triads) {
            const { k, aw, Minv } = g.userData, lv = S.data.active[k][ti] && S.inView(k, ti) ? level(k) : 0;
            motionMatrix(S, k, ti, Mk);
            g.matrix.copy(Mk).multiply(Minv).multiply(Tm.makeTranslation(aw.x, aw.y, aw.z));
            g.matrixWorldNeedsUpdate = true;
            g.visible = showAxes && lv > 0;
            g.traverse((o) => { if (o.material) { o.material.opacity = lv === 1 ? 0.25 : 1; } });
        }
        for (const p of S.paths) {
            const lv = level(p.k), on = showPaths && lv > 0 && p.mode === frameMode;
            let n = 0;
            while (n < p.t.length - 1 && p.t[n + 1] <= ti) { n++; }
            p.faint.visible = on;
            p.past.visible = on && n > 0;
            p.past.geometry.instanceCount = n;
            p.faint.material.opacity = lv === 1 ? 0.08 : 0.25;
            p.past.material.opacity = lv === 1 ? 0.25 : 0.95;
        }
        S.camPath.visible = showCam && frameMode === 'world';   // in the camera frame the camera stays at the origin
        S.frustum.visible = showCam && !trainView;            // in the training view the eye is that camera
        if (showCam) { updateFrustum(ti); }
        $('mv-frame').textContent = `frame ${ti} of ${S.T - 1}`;
    }

    // depth sort, farthest first: a 16-bit counting sort of the view-space depth of every shown Gaussian's mean
    const _mv = new THREE.Matrix4(), _c = new THREE.Matrix4();
    function sortSplats(mv, near) {
        const sp = S.sp, lev = sp.u.uLev.value, pos = sp.pos, zs = sp.z, tmp = sp.tmp, key = sp.key, bins = sp.bins;
        let m = 0, zmin = Infinity, zmax = -Infinity;
        for (let k = 0; k < S.K; k++) {
            if (lev[k] < 0.5 || !sp.cnt[k]) { continue; }
            const e = _c.multiplyMatrices(mv, sp.mats[k]).elements, a = e[2], b = e[6], c = e[10], d = e[14];
            for (let i = sp.start[k], end = sp.start[k] + sp.cnt[k]; i < end; i++) {
                const z = a * pos[3 * i] + b * pos[3 * i + 1] + c * pos[3 * i + 2] + d;
                if (z > -near) { continue; }
                zs[m] = z;
                tmp[m++] = i;
                if (z < zmin) { zmin = z; }
                if (z > zmax) { zmax = z; }
            }
        }
        bins.fill(0);
        const sc = m > 1 && zmax > zmin ? 65535 / (zmax - zmin) : 0;
        for (let j = 0; j < m; j++) { const kk = ((zs[j] - zmin) * sc) | 0; key[j] = kk; bins[kk]++; }
        for (let j = 1; j < 65536; j++) { bins[j] += bins[j - 1]; }
        const order = sp.order;
        for (let j = m - 1; j >= 0; j--) { order[--bins[key[j]]] = tmp[j]; }
        sp.geo.instanceCount = m;
        if (sp.aIdx.addUpdateRange) { sp.aIdx.clearUpdateRanges(); sp.aIdx.addUpdateRange(0, Math.max(1, m)); }
        sp.aIdx.needsUpdate = true;
    }

    // per draw: the splat projection constants for a camera and a drawing buffer, and the sort when the view changed
    const _size = new THREE.Vector2();
    function prepare(cam, wpx, hpx) {
        const u = S.sp.u, e = cam.projectionMatrix.elements;
        u.uViewport.value.set(wpx, hpx);
        u.uFocal.value.set(e[0] * wpx / 2, e[5] * hpx / 2);
        u.uTan.value.set((1 + Math.abs(e[8])) / e[0], (1 + Math.abs(e[9])) / e[5]);
        cam.updateMatrixWorld();
        world.updateMatrixWorld();
        _mv.multiplyMatrices(cam.matrixWorldInverse, S.sp.mesh.matrixWorld);
        let moved = S.needSort;
        if (!moved) {
            const a = _mv.elements, b = S.sp.lastMV.elements;
            for (let i = 0; i < 16; i++) { if (Math.abs(a[i] - b[i]) > 1e-6 * (1 + Math.abs(b[i]))) { moved = true; break; } }
        }
        if (moved) {
            sortSplats(_mv, cam.near);
            S.sp.lastMV.copy(_mv);
            S.needSort = false;
        }
        return moved;
    }

    function resize() {
        const w = stage.clientWidth, h = stage.clientHeight;
        if (!w || !h) { return; }
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (trainProj && S) { trainProjection(); }
        for (const m of lineMats) { m.resolution.set(w, h); }    // CSS pixels, so line widths are in CSS pixels
        if (S) { S.needSort = true; }
        redraw = true;
    }
    new ResizeObserver(resize).observe(stage);
    new IntersectionObserver((e) => { visible = e.some((x) => x.isIntersecting); last = performance.now(); }).observe(stage);

    // drawn only when something changed: the view, the frame, the list or the size (600k Gaussians are not free to redraw)
    function tick(now) {
        requestAnimationFrame(tick);
        if (!visible) { return; }
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        let changed = controls.update();
        if (S) {
            if (playing) {
                t += dt * Number($('mv-speed').value);
                if (t > S.T - 1) { t = 0; }
                $('mv-t').value = String(t);
            }
            const ti = Math.min(S.T - 1, Math.floor(t));
            if (ti !== S.lastTi || S.dirty) {
                updateFrame(ti);
                S.lastTi = ti;
                S.dirty = false;
                changed = true;
            }
            renderer.getDrawingBufferSize(_size);
            changed = prepare(camera, _size.x, _size.y) || changed;
        }
        if (changed || redraw) {
            renderer.render(scene, camera);
            redraw = false;
        }
    }

    // ---- controls -----------------------------------------------------------------------------------------------------------
    const playBtn = $('mv-play');
    const setPlaying = (p) => { playing = p; playBtn.textContent = p ? 'Pause' : 'Play'; playBtn.setAttribute('aria-pressed', String(p)); };
    setPlaying(playing);
    playBtn.addEventListener('click', () => setPlaying(!playing));
    $('mv-t').addEventListener('input', (e) => { t = Number(e.target.value); setPlaying(false); });
    $('mv-reset').addEventListener('click', resetView);
    $('mv-train').addEventListener('click', trainingView);
    $('mv-all').addEventListener('click', () => { if (!S) { return; } S.visible.fill(true); solo = null; refresh(); });
    $('mv-tint').addEventListener('change', () => { if (S) { setTint(S); } });
    for (const id of ['mv-axes', 'mv-paths', 'mv-cam']) { $(id).addEventListener('change', () => { if (S) { S.dirty = true; } }); }
    for (const b of $('mv-frames').children) {
        b.addEventListener('click', () => {
            frameMode = b.dataset.frame;
            for (const x of $('mv-frames').children) { x.setAttribute('aria-pressed', String(x === b)); }
            if (S) { S.dirty = true; note(); resetView(); }
        });
    }
    for (const b of $('mv-scenes').children) { b.addEventListener('click', () => show(b.dataset.scene)); }

    // ---- render check (only with ?mvtest): the model at its own input camera, every motion (all = false: as the page draws it),
    // no tint, white ground, read back
    if (new URLSearchParams(location.search).has('mvtest')) {
        window.__mvTest = {
            ready: () => !!S,
            capture: ({ ti, K, W, H, all = true }) => {
                const cam = new THREE.Camera();
                cam.matrixAutoUpdate = false;
                cam.matrixWorldAutoUpdate = false;
                const n = 0.01 * S.radius, f = 100 * S.radius, [fx, fy, cx, cy] = [K[0][0], K[1][1], K[0][2], K[1][2]];
                cam.near = n;
                cam.projectionMatrix.set(2 * fx / W, 0, 1 - 2 * cx / W, 0, 0, 2 * fy / H, 2 * cy / H - 1, 0,
                    0, 0, -(f + n) / (f - n), -2 * f * n / (f - n), 0, 0, -1, 0);
                cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
                const flip = new THREE.Matrix4().makeScale(1, -1, -1);
                cam.matrixWorldInverse.multiplyMatrices(flip, worldToCam(S.cams, ti, new THREE.Matrix4()));
                cam.matrixWorld.copy(cam.matrixWorldInverse).invert();
                cam.updateMatrixWorld = () => {};
                world.matrix.identity();
                world.matrixWorldNeedsUpdate = true;
                const tintWas = $('mv-tint').checked;
                $('mv-tint').checked = false;
                setTint(S);
                setMotions(ti, all);
                const hidden = [S.camPath, S.frustum, ...S.triads, ...S.paths.flatMap((p) => [p.faint, p.past])];
                const was = hidden.map((o) => o.visible);
                hidden.forEach((o) => { o.visible = false; });
                const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
                renderer.setClearColor(new THREE.Color(1, 1, 1));
                prepare(cam, W, H);
                renderer.setRenderTarget(rt);
                renderer.render(scene, cam);
                const px = new Uint8Array(W * H * 4);
                renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
                renderer.setRenderTarget(null);
                renderer.setClearColor(stageColor);
                rt.dispose();
                hidden.forEach((o, i) => { o.visible = was[i]; });
                $('mv-tint').checked = tintWas;
                setTint(S);
                S.dirty = true;
                S.needSort = true;
                redraw = true;
                let s = '';
                for (let i = 0; i < px.length; i += 0x8000) { s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000)); }
                return { b64: btoa(s), shown: S.sp.geo.instanceCount };
            },
            // the training view at frame ti as the canvas shows it (overlays hidden, white background), and the box's rectangle
            train: ({ ti }) => {
                setPlaying(false);
                t = ti;
                trainingView();
                updateFrame(ti);
                S.lastTi = ti;
                S.dirty = false;
                const tintWas = $('mv-tint').checked;
                $('mv-tint').checked = false;
                setTint(S);
                const hidden = [S.camPath, S.frustum, ...S.triads, ...S.paths.flatMap((p) => [p.faint, p.past])];
                const was = hidden.map((o) => o.visible);
                hidden.forEach((o) => { o.visible = false; });
                renderer.getDrawingBufferSize(_size);
                const W = _size.x, H = _size.y, rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
                renderer.setClearColor(new THREE.Color(1, 1, 1));
                camera.updateMatrixWorld();
                prepare(camera, W, H);
                renderer.setRenderTarget(rt);
                renderer.render(scene, camera);
                const px = new Uint8Array(W * H * 4);
                renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
                renderer.setRenderTarget(null);
                renderer.setClearColor(stageColor);
                rt.dispose();
                hidden.forEach((o, i) => { o.visible = was[i]; });
                $('mv-tint').checked = tintWas;
                setTint(S);
                S.dirty = true;
                S.needSort = true;
                redraw = true;
                const bs = $('mv-trainbox').style;
                let s = '';
                for (let i = 0; i < px.length; i += 0x8000) { s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000)); }
                return { b64: btoa(s), W, H, css: [stage.clientWidth, stage.clientHeight],
                    box: [bs.left, bs.top, bs.width, bs.height].map(parseFloat), boxHidden: $('mv-trainbox').hidden };
            },
            // the view's state: training view on, the orbit's angles and limits (radians)
            view: () => ({ trainView, trainProj, pressed: $('mv-train').getAttribute('aria-pressed'), note: $('mv-note').textContent,
                az: controls.getAzimuthalAngle(), po: controls.getPolarAngle(),
                lim: [controls.minAzimuthAngle, controls.maxAzimuthAngle, controls.minPolarAngle, controls.maxPolarAngle] }),
        };
    }

    resize();
    requestAnimationFrame(tick);
    await show(SCENES[0].id);
}
