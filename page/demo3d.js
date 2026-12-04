// Interactive 3D demos (three.js): geometry-aligned actions, counterfactual action following, dexterous execution in simulation.
// Each demo pairs a 3D viewer (drag = orbit, right-drag = pan, wheel = zoom) with videos on the same clip clock: the
// `video[data-master]` is the clock; `video[data-follow]` (input cards, force maps, simulation render) follow it.
// Data: assets/demo3d/<name>/ (tools/demo3d/*.py).
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const ACCENT = 0x175a9e, CYAN = 0x28d7f5, VIOLET = 0x963cff, GREEN = 0x2e9d57, ORANGE = 0xe88028, SKIN = 0xf3c9a8, DARK = 0x282c34;
const FINGER_COL = ['#ff4d6d', '#ffb000', '#21d19f', '#3d9bff', '#b57bff', '#8a8f99'], NOCONTACT = '#e5e7eb';
const srgb = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const V3 = a => new THREE.Vector3(a[0], a[1], a[2]);
const clamp01 = x => Math.min(1, Math.max(0, x));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const CLIP_DUR = 80 / 16;                     // clip frames 0-80 at 16 fps

async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); }
async function getBin(url) { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.arrayBuffer(); }

// ------------------------------------------------------------------ shared viewer shell
class Viewer {
  constructor(root) {
    this.root = root;
    this.canvasHost = root.querySelector('.demo3d-canvas');
    this.video = root.querySelector('video[data-master]');
    this.followers = [...root.querySelectorAll('video[data-follow]')];
    this.slider = root.querySelector('.demo3d-slider');
    this.playBtn = root.querySelector('.demo3d-play');
    this.readout = root.querySelector('.demo3d-readout');
    this.labels = root.querySelector('.demo3d-labels');
    this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0xf7f9fc);
    this.canvasHost.prepend(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.005, 50);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c2d0, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(0.3, -0.6, -0.4);
    this.camera.add(key); this.scene.add(this.camera);
    this.active = false; this.dirty = true;
    new ResizeObserver(() => this.resize()).observe(this.canvasHost);
    new IntersectionObserver(es => {
      this.active = es[0].isIntersecting;
      if (this.active) { this.loop(); if (!this.userPaused && !reduceMotion) this.play(); } else this.pause();
    }, {threshold: 0.25}).observe(root);
    this.bindControls();
  }

  bindControls() {
    const v = this.video;
    this.playBtn.addEventListener('click', () => (v.paused ? (this.userPaused = false, this.play()) : (this.userPaused = true, this.pause())));
    v.addEventListener('play', () => { this.playBtn.classList.add('playing'); this.followers.forEach(f => f.play().catch(() => {})); });
    v.addEventListener('pause', () => { this.playBtn.classList.remove('playing'); this.followers.forEach(f => { f.pause(); f.currentTime = v.currentTime; }); });
    this.slider.addEventListener('input', () => {
      this.userPaused = true; this.pause();
      v.currentTime = Math.min(+this.slider.value, (v.duration || 1e9) - 1e-3);
      this.followers.forEach(f => { f.currentTime = v.currentTime; });
      this.dirty = true;
    });
    this.root.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => {
      this.root.querySelectorAll('[data-speed]').forEach(o => o.classList.toggle('active', o === b));
      [v, ...this.followers].forEach(x => { x.playbackRate = +b.dataset.speed; });
    }));
    const reset = this.root.querySelector('.demo3d-reset');
    if (reset) reset.addEventListener('click', () => this.resetView());
    v.addEventListener('loadedmetadata', () => { this.slider.max = v.duration; });
    v.addEventListener('seeked', () => { this.dirty = true; });
    v.addEventListener('ended', () => { this.dirty = true; });
    if (v.readyState >= 1) this.slider.max = v.duration;
  }

  play() { this.video.play().catch(() => {}); }
  pause() { this.video.pause(); }

  syncFollowers(t) {
    const rate = this.video.playbackRate;
    for (const f of this.followers) {
      if (f.offsetParent === null) continue;                      // hidden
      if (f.playbackRate !== rate) f.playbackRate = rate;
      if (Math.abs(f.currentTime - t) > (this.video.paused ? 0.02 : 0.12)) f.currentTime = t;
      if (!this.video.paused && f.paused) f.play().catch(() => {});
    }
  }

  draw() {
    const r = this.renderer, w = this.canvasHost.clientWidth, h = this.canvasHost.clientHeight;
    if (this.headView) {
      const s = Math.min(w, h), x = (w - s) / 2, y = (h - s) / 2;
      r.setScissorTest(false); r.setClearColor(0x1c2129); r.clear();
      r.setScissorTest(true); r.setScissor(x, y, s, s); r.setViewport(x, y, s, s); r.setClearColor(0xffffff);
      this.camera.aspect = 1; this.camera.updateProjectionMatrix();
      r.render(this.scene, this.camera);
      r.setScissorTest(false); r.setViewport(0, 0, w, h); r.setClearColor(0xf7f9fc);
    } else {
      if (this.camera.aspect !== w / h) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
      r.render(this.scene, this.camera);
    }
  }

  // screen position (css px inside the canvas) of a scene point, or null when behind the camera
  toScreen(p) {
    const v = p.clone().project(this.camera);
    if (v.z > 1) return null;
    return [(v.x + 1) / 2 * this.canvasHost.clientWidth, (1 - v.y) / 2 * this.canvasHost.clientHeight];
  }

  setupControls(target, up) {
    this.camera.up.copy(up);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(target);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => { this.dirty = true; });
    this.controls.addEventListener('start', () => this.root.classList.add('touched'));
  }

  resize() {
    const w = this.canvasHost.clientWidth, h = this.canvasHost.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.dirty = true;
  }

  loop() {
    if (this.raf) return;
    const tick = () => {
      this.raf = null;
      if (!this.active) return;
      if (this.controls && this.controls.enabled) this.controls.update();
      const t = this.video.currentTime;
      if (this.ready && (t !== this.lastT || this.dirty)) {
        this.lastT = t; this.dirty = false;
        if (document.activeElement !== this.slider) this.slider.value = t;
        this.syncFollowers(t);
        this.update(t);
        if (!this.no3d) this.draw();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
}

function chip(host, cls) { const el = document.createElement('span'); el.className = `chip3d ${cls || ''}`; host.append(el); return el; }
function placeChip(el, xy, text, alpha = 1, anchor = 'center') {
  if (!xy || alpha <= 0) { el.style.opacity = 0; return; }
  if (el.textContent !== text) el.textContent = text;
  el.style.opacity = alpha;
  el.style.transform = `translate(${xy[0]}px, ${xy[1]}px) translate(${anchor === 'left' ? '0' : anchor === 'right' ? '-100%' : '-50%'}, -50%)`;
}

// ------------------------------------------------------------------ point cloud + MANO hands + head camera
const CF_CAPTION = {
  withdraw: 'Withdraw: the edited hands stop 5 cm before the object and never touch it, so the object must stay still',
  reroute: 'Reroute: the edited hand grasps the object and is then moved 15 cm elsewhere, so the object must follow it',
};

class CloudDemo extends Viewer {
  constructor(root, base) { super(root); this.base = base; }

  async load() {
    const m = await getJSON(`${this.base}/meta.json`);
    const [pb, hb] = await Promise.all([getBin(`${this.base}/points.bin`), getBin(`${this.base}/hands.bin`)]);
    if (this.group) { this.scene.remove(this.group); this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
    this.meta = m; this.group = new THREE.Group(); this.scene.add(this.group);
    const add = (...o) => this.group.add(...o);
    const N = m.n_points;
    const P = new Float32Array(pb, 0, N * 3), C = new Uint8Array(pb, N * 12, N * 3), F = new Uint8Array(pb, N * 15, N);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) col[3 * i + k] = srgb(C[3 * i + k] / 255);
    const mk = (sel, tint) => {
      const idx = []; for (let i = 0; i < N; i++) if (sel(F[i])) idx.push(i);
      const p = new Float32Array(idx.length * 3), c = new Float32Array(idx.length * 3);
      const tc = tint ? new THREE.Color(tint) : null;
      idx.forEach((j, k) => {
        p.set(P.subarray(3 * j, 3 * j + 3), 3 * k);
        for (let a = 0; a < 3; a++) c[3 * k + a] = tc ? col[3 * j + a] * 0.4 + [tc.r, tc.g, tc.b][a] * 0.6 : col[3 * j + a];
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      return new THREE.Points(g, new THREE.PointsMaterial({size: 0.0055, vertexColors: true, sizeAttenuation: true}));
    };
    this.cloud = mk(f => f === 0); add(this.cloud);
    this.bgCloud = mk(f => f === 2); this.bgCloud.material.size = 0.009; this.bgCloud.visible = false; add(this.bgCloud);
    // target object: violet, green once the edited hand touches it (as in the cf3d videos)
    this.objV = mk(f => f === 1, VIOLET); this.objG = mk(f => f === 1, GREEN);
    this.objV.material.size = this.objG.material.size = 0.007; this.objG.visible = false; add(this.objV, this.objG);

    // hands: int16 [n, 778, 3] per hand
    const nv = 778, n = m.n;
    const handCol = m.kind === 'counterfactual' ? CYAN : SKIN;
    this.hands = m.hands.map((h, k) => {
      const raw = new Int16Array(hb, k * n * nv * 3 * 2, n * nv * 3);
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(nv * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(h.faces);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({color: handCol, roughness: 0.65, metalness: 0, side: THREE.DoubleSide}));
      add(mesh);
      return {raw, ok: h.ok, side: h.side, mesh, pos};
    });

    // head camera: trajectory + frustum
    this.camC = m.cam_c.map(V3);
    this.camR = m.cam_R.map(r => new THREE.Matrix3().set(...r));
    add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(this.camC), new THREE.LineBasicMaterial({color: ACCENT, transparent: true, opacity: 0.55})));
    this.frustum = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({color: ACCENT}));
    this.frustum.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    this.frustumFill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({color: ACCENT, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false}));
    this.frustumFill.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3), 3));
    add(this.frustum, this.frustumFill);

    if (m.kind === 'counterfactual') this.setupCF();

    this.up = V3(m.up); this.fwd = V3(m.fwd); this.side = V3(m.side); this.center = V3(m.center);
    if (!this.controls) this.setupControls(this.center, this.up);
    this.resetView();
    const headBtn = this.root.querySelector('.demo3d-head');
    if (headBtn && !this.headBound) {
      this.headBound = true;
      headBtn.addEventListener('click', () => {
        this.headView = !this.headView; headBtn.classList.toggle('active', this.headView);
        headBtn.setAttribute('aria-pressed', String(this.headView));
        this.controls.enabled = !this.headView;
        if (!this.headView) this.resetView();
        this.dirty = true;
      });
    }
    this.ready = true; this.dirty = true;
    this.resize(); this.loop();
  }

  setupCF() {
    const m = this.meta;
    this.paths = m.active.map(s => {
      const pts = m.paths[s].map(V3);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({color: ORANGE}));
      // thicker look: a tube would be static, so draw three slightly offset copies
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.026, 16), new THREE.MeshBasicMaterial({color: ORANGE}));
      this.group.add(line, head);
      return {pts, line, head};
    });
    this.gap = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({color: DARK, dashSize: 0.008, gapSize: 0.005}));
    this.gap.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.gapEnds = [0, 1].map(() => new THREE.Mesh(new THREE.SphereGeometry(0.004, 12, 8), new THREE.MeshBasicMaterial({color: DARK})));
    this.group.add(this.gap, ...this.gapEnds);
    this.objTop = V3(m.obj_top);
    this.labels.replaceChildren();
    this.chipMain = chip(this.labels); this.chipRedirect = chip(this.labels, 'orange');
    const sub = this.root.querySelector('.demo3d-subtitle');
    if (sub) sub.textContent = CF_CAPTION[m.cond];
  }

  resetView() {
    const m = this.meta;
    const [az, el, dist] = m.kind === 'geometry' ? [-35, 35, 1.45] : [-30, 36, 1.2];
    const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
    const dir = this.fwd.clone().multiplyScalar(-Math.cos(a) * Math.cos(e)).addScaledVector(this.side, Math.sin(a) * Math.cos(e)).addScaledVector(this.up, Math.sin(e));
    this.camera.up.copy(this.up);
    this.camera.fov = 40; this.camera.updateProjectionMatrix();
    this.controls.target.copy(this.center);
    this.camera.position.copy(this.center).addScaledVector(dir, dist);
    this.camera.lookAt(this.center);
    this.controls.update(); this.dirty = true;
  }

  update(t) {
    const m = this.meta, ft = Math.min(m.n - 1, Math.max(0, t * m.fps));
    const i0 = Math.floor(ft), i1 = Math.min(i0 + 1, m.n - 1), a = ft - i0;
    for (const h of this.hands) {
      const show = h.ok[i0] && h.ok[i1];
      h.mesh.visible = !!show;
      if (!show) continue;
      const P = h.pos, b0 = i0 * 778 * 3, b1 = i1 * 778 * 3, o = m.hand_origin, q = m.hand_q;
      for (let i = 0; i < 778 * 3; i++) P[i] = ((1 - a) * h.raw[b0 + i] + a * h.raw[b1 + i]) * q + o[i % 3];
      h.mesh.geometry.attributes.position.needsUpdate = true;
      h.mesh.geometry.computeVertexNormals();
      h.mesh.geometry.computeBoundingSphere();
    }
    // head camera
    const c = this.camC[i0].clone().lerp(this.camC[i1], a);
    const R = (a < 0.5 ? this.camR[i0] : this.camR[i1]).elements;   // columns = camera x, y, z axes in scene
    const ax = new THREE.Vector3(R[0], R[1], R[2]), ay = new THREE.Vector3(R[3], R[4], R[5]), az = new THREE.Vector3(R[6], R[7], R[8]);
    const d = 0.07, hf = m.half * d;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => c.clone().addScaledVector(ax, u * hf).addScaledVector(ay, v * hf).addScaledVector(az, d));
    const fp = this.frustum.geometry.attributes.position.array; let k = 0;
    const put = p => { fp[k++] = p.x; fp[k++] = p.y; fp[k++] = p.z; };
    for (let j = 0; j < 4; j++) { put(c); put(corners[j]); put(corners[j]); put(corners[(j + 1) % 4]); }
    this.frustum.geometry.attributes.position.needsUpdate = true; this.frustum.geometry.computeBoundingSphere();
    const ff = this.frustumFill.geometry.attributes.position.array; k = 0;
    for (const p of [corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]]) { ff[k++] = p.x; ff[k++] = p.y; ff[k++] = p.z; }
    this.frustumFill.geometry.attributes.position.needsUpdate = true; this.frustumFill.geometry.computeBoundingSphere();
    this.frustum.visible = this.frustumFill.visible = !this.headView;
    this.bgCloud.visible = !!this.headView;
    if (this.headView) {
      this.camera.position.copy(c);
      this.camera.up.copy(ay).negate();
      this.camera.lookAt(c.clone().add(az));
      this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(m.half)); this.camera.updateProjectionMatrix();
    }
    if (m.kind === 'counterfactual') this.updateCF(ft);
    else if (this.readout) this.readout.textContent = `frame ${Math.round(ft)} / ${m.n - 1}`;
  }

  updateCF(ft) {
    const m = this.meta, fi = Math.round(ft), d = m.dist[fi], nr = m.near[fi];
    const touched = m.t_touch >= 0 && ft >= m.t_touch;
    this.objV.visible = !touched; this.objG.visible = touched;
    // edited path revealed up to the current frame, with an arrow head
    const n = Math.floor(ft) + 1;
    let tip = null;
    this.paths.forEach((p, k) => {
      p.line.geometry.setDrawRange(0, n);
      const a = p.pts[Math.max(0, n - 4)], b = p.pts[n - 1];
      const dir = b.clone().sub(a);
      p.head.visible = n > 1 && dir.length() > 0.004;
      if (p.head.visible) { p.head.position.copy(b).addScaledVector(dir.clone().normalize(), 0.012); p.head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()); }
      if (k === 0) tip = b;
    });
    // hand-object distance: dashed gap + chip above the object
    const showGap = !!nr && d != null && !touched && d < 0.25;
    this.gap.visible = showGap; this.gapEnds.forEach(e => { e.visible = showGap; });
    if (showGap) {
      this.gap.geometry.attributes.position.array.set(nr); this.gap.geometry.attributes.position.needsUpdate = true;
      this.gap.computeLineDistances(); this.gap.geometry.computeBoundingSphere();
      this.gapEnds[0].position.set(nr[0], nr[1], nr[2]); this.gapEnds[1].position.set(nr[3], nr[4], nr[5]);
    }
    this.labelState = {ft, d, touched, tip};
  }

  draw() {
    super.draw();
    if (this.meta && this.meta.kind === 'counterfactual' && this.labelState) {           // labels follow the orbit
      const {ft, d, touched, tip} = this.labelState, m = this.meta;
      const top = this.toScreen(this.objTop), above = top && [top[0], top[1] - 22];
      this.chipMain.classList.toggle('green', touched);
      if (d == null) placeChip(this.chipMain, null, '');
      else if (!touched) {
        const stopped = m.cond === 'withdraw' && ft >= m.t_first_stop;
        placeChip(this.chipMain, above, stopped ? `no contact: stops ${(d * 100).toFixed(0)} cm short` : `hand to object: ${(d * 100).toFixed(1)} cm`);
      } else {
        const b = ft >= m.marker_t - 4 ? clamp01((ft - m.marker_t + 4) / 3) : 0;
        placeChip(this.chipMain, above, 'contact: the hand grasps the object', 1 - b);
        const p = tip && this.toScreen(tip);
        const w = this.canvasHost.clientWidth, right = p && p[0] < w * 0.62;
        placeChip(this.chipRedirect, p && [p[0] + (right ? 36 : -36), p[1] + 54],
          `hand redirected ${(m.spec.reroute.offset_m * 100).toFixed(0)} cm: the object must follow`, b, right ? 'left' : 'right');
      }
      if (!touched || m.cond !== 'reroute') placeChip(this.chipRedirect, null, '');
    }
  }
}

// ------------------------------------------------------------------ dexterous execution: SPIDER rollout (MuJoCo, z up) + legacy force plots
class SimDemo extends Viewer {
  constructor(root) { super(root); this.charts = root.querySelector('.dex-charts'); this.simVideo = root.querySelector('.sim-render'); }

  async load(cfg) {
    cfg = cfg || this.root.querySelector('[data-sim-example].active').dataset;
    const plots = await getJSON(`${cfg.base}/plots.json`);
    this.plots = plots; this.no3d = cfg.has3d !== '1';
    // videos of this example
    const setSrc = (v, src, poster) => { if (!v) return; v.pause(); v.src = src; if (poster != null) v.poster = poster; v.load(); };
    setSrc(this.video, `${cfg.base}/egospace.mp4`, `${cfg.base}/poster.jpg`);
    for (const s of ['L', 'R']) {
      const box = this.root.querySelector(`.heat-${s}`);
      box.hidden = !plots.sides.includes(s);
      if (!box.hidden) setSrc(box.querySelector('video'), `${cfg.base}/heat_${s}.mp4`);
    }
    this.canvasHost.classList.toggle('no3d', this.no3d);
    if (this.no3d) setSrc(this.simVideo, `${cfg.base}/sim.mp4`, `${cfg.base}/sim_poster.jpg`);
    else if (this.simVideo) { this.simVideo.pause(); this.simVideo.removeAttribute('src'); this.simVideo.load(); }
    this.drawCharts();
    if (!this.no3d && this.loadedBase !== cfg.base) await this.load3d(cfg.base);
    this.ready = true; this.dirty = true;
    this.resize(); this.loop();
  }

  async load3d(base) {
    const m = this.meta = await getJSON(`${base}/meta.json`);
    const [mb, pb] = await Promise.all([getBin(`${base}/mesh.bin`), getBin(`${base}/pose.bin`)]);
    if (this.group) this.scene.remove(this.group);
    this.group = new THREE.Group(); this.scene.add(this.group);
    const V = new Float32Array(mb, 0, m.n_vert * 3), F = new Uint32Array(mb, m.n_vert * 12, m.n_face * 3);
    this.pose = new Float32Array(pb);
    this.meshes = m.geoms.map(gd => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(V.slice(gd.v[0] * 3, (gd.v[0] + gd.v[1]) * 3), 3));
      geo.setIndex(new THREE.BufferAttribute(F.slice(gd.f[0] * 3, (gd.f[0] + gd.f[1]) * 3), 1));
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({color: new THREE.Color().setRGB(...gd.color, THREE.SRGBColorSpace), roughness: 0.55, metalness: 0.05, side: gd.side === 'object' ? THREE.DoubleSide : THREE.FrontSide});
      const mesh = new THREE.Mesh(geo, mat); mesh.matrixAutoUpdate = false;
      this.group.add(mesh); return mesh;
    });
    // contacts: points coloured by normal force (same scale as the force maps: 90th percentile)
    this.byFrame = Array.from({length: m.n}, () => []);
    const fs = m.contacts.map(c => c[4]).sort((a, b) => a - b);
    this.fScale = fs[Math.floor(fs.length * 0.9)] || 1;
    m.contacts.forEach(c => this.byFrame[c[0]].push(c));
    const maxC = Math.max(...this.byFrame.map(l => l.length), 1);
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({color: 0xffffff, depthTest: false, transparent: true}), maxC);
    this.dots.renderOrder = 10; this.dots.frustumCulled = false;
    this.group.add(this.dots);
    const grid = new THREE.GridHelper(2, 40, 0xc9d3e0, 0xe3e8ef); grid.rotation.x = Math.PI / 2; this.group.add(grid);
    const j = m.obj_geom, G = m.geoms.length, ctr = new THREE.Vector3();
    for (let i = 0; i < m.n; i++) ctr.add(new THREE.Vector3(this.pose[(i * G + j) * 7], this.pose[(i * G + j) * 7 + 1], this.pose[(i * G + j) * 7 + 2]));
    this.center = ctr.multiplyScalar(1 / m.n);
    if (!this.controls) this.setupControls(this.center, new THREE.Vector3(0, 0, 1));
    this.resetView();
    this.loadedBase = base;
  }

  resetView() {
    if (!this.center) return;
    const a = THREE.MathUtils.degToRad(70), e = THREE.MathUtils.degToRad(38), dist = 0.5;
    this.camera.up.set(0, 0, 1);
    this.controls.target.copy(this.center);
    this.camera.position.set(this.center.x + dist * Math.cos(e) * Math.cos(a), this.center.y + dist * Math.cos(e) * Math.sin(a), this.center.z + dist * Math.sin(e));
    this.camera.lookAt(this.center); this.controls.update(); this.dirty = true;
  }

  // 100 % stacked per-finger share of each hand's normal contact force (thumb at the bottom; grey = no contact)
  drawCharts() {
    const P = this.plots;
    this.charts.querySelectorAll('.dex-chart').forEach(el => {
      const s = el.dataset.side, cv = el.querySelector('canvas');
      el.hidden = !P.sides.includes(s);
      if (el.hidden) return;
      const W = cv.width = 600, H = cv.height = 90, g = cv.getContext('2d'), sh = P.share[s], n = sh.length;
      for (let x = 0; x < W; x++) {
        const r = sh[Math.min(n - 1, Math.floor(x / W * n))];
        if (!r) { g.fillStyle = NOCONTACT; g.fillRect(x, 0, 1, H); continue; }
        let y = H;
        for (let j = 0; j < 6; j++) { const hh = r[j] * H; g.fillStyle = FINGER_COL[j]; g.fillRect(x, y - hh, 1, hh + 0.5); y -= hh; }
      }
    });
  }

  update(t) {
    const u = clamp01(t / CLIP_DUR);
    this.charts.querySelectorAll('.dex-chart').forEach(el => {
      el.querySelector('.playhead').style.left = `${u * 100}%`;
      el.querySelector('.future').style.left = `${u * 100}%`;
    });
    const badge = this.root.querySelector('.sim-success'); if (badge) badge.classList.toggle('on', u >= 0.999);
    if (this.no3d || !this.meta) return;
    const m = this.meta, i = Math.round(u * (m.n - 1));
    const G = m.geoms.length, p = this.pose, q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    this.meshes.forEach((mesh, j) => {
      const b = (i * G + j) * 7;
      pos.set(p[b], p[b + 1], p[b + 2]); q.set(p[b + 4], p[b + 5], p[b + 6], p[b + 3]);
      mesh.matrix.compose(pos, q, one);
    });
    const list = this.byFrame[i], M = new THREE.Matrix4(), col = new THREE.Color();
    list.forEach((c, k) => {
      const s = Math.min(1, c[4] / this.fScale);
      M.compose(new THREE.Vector3(c[1], c[2], c[3]), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1).multiplyScalar(0.003 + 0.004 * s));
      this.dots.setMatrixAt(k, M);
      this.dots.setColorAt(k, col.setHSL(0.13 - 0.13 * s, 1, 0.5 - 0.1 * s));
    });
    this.dots.count = list.length;
    this.dots.instanceMatrix.needsUpdate = true; if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ mount
const demos = {};
document.querySelectorAll('[data-demo3d]').forEach(root => {
  const kind = root.dataset.demo3d;
  const start = () => {
    if (root.dataset.loaded) return; root.dataset.loaded = '1';
    const d = kind === 'sim' ? new SimDemo(root) : new CloudDemo(root, root.dataset.base);
    demos[root.id] = d;
    d.load().then(() => root.classList.add('ready')).catch(err => { root.classList.add('failed'); console.error(err); });
  };
  new IntersectionObserver((es, obs) => { if (es[0].isIntersecting) { start(); obs.disconnect(); } }, {rootMargin: '400px'}).observe(root);
});

function tabs(selector, onPick) {
  const buttons = [...document.querySelectorAll(selector)];
  buttons.forEach(btn => btn.addEventListener('click', () => {
    buttons.forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-pressed', String(b === btn)); });
    onPick(btn);
  }));
}

// Counterfactual tabs: swap the unit (3D data + comparison video) in place.
tabs('[data-cf-unit]', btn => {
  const root = document.querySelector('#demo-cf');
  root.querySelectorAll('[data-cf-caption]').forEach(el => { el.hidden = el.dataset.cfCaption !== btn.dataset.cfUnit; });
  const d = demos[root.id], v = root.querySelector('video[data-master]');
  v.pause(); v.src = btn.dataset.video; v.poster = btn.dataset.poster || ''; v.load();
  root.dataset.base = btn.dataset.base;
  if (!d) return;                                  // not loaded yet: the observer loads data-base later
  d.base = btn.dataset.base; d.ready = false;
  d.load().then(() => { if (!d.userPaused && !reduceMotion) d.play(); });
});

// Simulation examples.
tabs('[data-sim-example]', btn => {
  const root = document.querySelector('#demo-sim'), d = demos[root.id];
  root.querySelectorAll('[data-sim-caption]').forEach(el => { el.hidden = el.dataset.simCaption !== btn.dataset.simExample; });
  if (!d) return;
  d.ready = false;
  d.load(btn.dataset).then(() => { if (!d.userPaused && !reduceMotion) d.play(); });
});
