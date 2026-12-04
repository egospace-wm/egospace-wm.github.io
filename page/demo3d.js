// Interactive 3D demos (three.js): geometry-aligned actions, counterfactual action following, dexterous execution in simulation.
// Each demo pairs a 3D viewer (drag = orbit, right-drag = pan, wheel = zoom) with the matching video; the video is the clock,
// so the slider, play/pause and speed drive both. Data: assets/demo3d/<name>/ (tools/demo3d/export_pc.py, export_sim.py).
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const ACCENT = 0x175a9e, CYAN = 0x28d7f5, VIOLET = 0x963cff, ORANGE = 0xe88028, SKIN = 0xf3c9a8;
const srgb = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const V3 = a => new THREE.Vector3(a[0], a[1], a[2]);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); }
async function getBin(url) { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.arrayBuffer(); }

// ------------------------------------------------------------------ shared viewer shell
class Viewer {
  constructor(root) {
    this.root = root;
    this.canvasHost = root.querySelector('.demo3d-canvas');
    this.video = root.querySelector('video');
    this.slider = root.querySelector('.demo3d-slider');
    this.playBtn = root.querySelector('.demo3d-play');
    this.readout = root.querySelector('.demo3d-readout');
    this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0xf7f9fc);
    this.canvasHost.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.005, 50);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c2d0, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(0.3, -0.6, -0.4);
    this.camera.add(key); this.scene.add(this.camera);
    this.active = false; this.dirty = true; this.seeking = false;
    new ResizeObserver(() => this.resize()).observe(this.canvasHost);
    new IntersectionObserver(es => {
      this.active = es[0].isIntersecting;
      if (this.active) { this.loop(); if (!this.userPaused && !reduceMotion) this.play(); } else this.video.pause();
    }, {threshold: 0.25}).observe(root);
    this.bindControls();
  }

  bindControls() {
    const v = this.video;
    this.playBtn.addEventListener('click', () => (v.paused ? (this.userPaused = false, this.play()) : (this.userPaused = true, v.pause())));
    v.addEventListener('play', () => this.playBtn.classList.add('playing'));
    v.addEventListener('pause', () => this.playBtn.classList.remove('playing'));
    this.slider.addEventListener('input', () => {
      v.pause(); this.userPaused = true;
      v.currentTime = Math.min(+this.slider.value, (v.duration || 1e9) - 1e-3);
      this.dirty = true;
    });
    this.root.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => {
      this.root.querySelectorAll('[data-speed]').forEach(o => o.classList.toggle('active', o === b));
      v.playbackRate = +b.dataset.speed;
    }));
    const reset = this.root.querySelector('.demo3d-reset');
    if (reset) reset.addEventListener('click', () => this.resetView());
    v.addEventListener('loadedmetadata', () => { this.slider.max = v.duration; });
    v.addEventListener('seeked', () => { this.dirty = true; });
    if (v.readyState >= 1) this.slider.max = v.duration;
  }

  play() { this.video.play().catch(() => {}); }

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
      if (t !== this.lastT || this.dirty) {
        this.lastT = t; this.dirty = false;
        if (document.activeElement !== this.slider) this.slider.value = t;
        this.update(t);
        this.draw();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
}

// ------------------------------------------------------------------ point cloud + MANO hands + head camera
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
    const tint = new THREE.Color(VIOLET);
    for (let i = 0; i < N; i++) {
      for (let k = 0; k < 3; k++) col[3 * i + k] = srgb(C[3 * i + k] / 255);
      if (F[i] === 1) { col[3 * i] = col[3 * i] * 0.45 + tint.r * 0.55; col[3 * i + 1] = col[3 * i + 1] * 0.45 + tint.g * 0.55; col[3 * i + 2] = col[3 * i + 2] * 0.45 + tint.b * 0.55; }
    }
    const mk = sel => {
      const idx = []; for (let i = 0; i < N; i++) if (sel(F[i])) idx.push(i);
      const p = new Float32Array(idx.length * 3), c = new Float32Array(idx.length * 3);
      idx.forEach((j, k) => { p.set(P.subarray(3 * j, 3 * j + 3), 3 * k); c.set(col.subarray(3 * j, 3 * j + 3), 3 * k); });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      return new THREE.Points(g, new THREE.PointsMaterial({size: 0.0055, vertexColors: true, sizeAttenuation: true}));
    };
    this.cloud = mk(f => f !== 2); add(this.cloud);
    this.bgCloud = mk(f => f === 2); this.bgCloud.material.size = 0.009; this.bgCloud.visible = false; add(this.bgCloud);

    // hands: int16 [n, 778, 3] per hand
    const nv = 778, n = m.n, o = m.hand_origin, q = m.hand_q;
    const handCol = m.kind === 'counterfactual' ? CYAN : SKIN;
    this.hands = m.hands.map((h, k) => {
      const raw = new Int16Array(hb, k * n * nv * 3 * 2, n * nv * 3);
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(nv * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(h.faces);
      const mat = new THREE.MeshStandardMaterial({color: handCol, roughness: 0.65, metalness: 0, side: THREE.DoubleSide,
        transparent: m.kind === 'counterfactual', opacity: 0.92});
      const mesh = new THREE.Mesh(geo, mat);
      add(mesh);
      return {raw, ok: h.ok, side: h.side, mesh, pos, active: !m.active || m.active.includes(h.side)};
    });
    this.handDecode = (raw, f, i) => raw[(f * nv) * 3 + i] * q + o[i % 3];

    // head camera: trajectory + frustum
    this.camC = m.cam_c.map(V3);
    this.camR = m.cam_R.map(r => new THREE.Matrix3().set(...r));
    const trail = new THREE.BufferGeometry().setFromPoints(this.camC);
    add(new THREE.Line(trail, new THREE.LineBasicMaterial({color: ACCENT, transparent: true, opacity: 0.55})));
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
    if (headBtn && !this.headBound) (this.headBound = true) && headBtn.addEventListener('click', () => {
      this.headView = !this.headView; headBtn.classList.toggle('active', this.headView);
      headBtn.setAttribute('aria-pressed', String(this.headView));
      this.controls.enabled = !this.headView;
      if (!this.headView) this.resetView();
      this.dirty = true;
    });
    this.resize(); this.loop();
  }

  setupCF() {
    const m = this.meta;
    this.paths = [];
    for (const s of m.active) {
      const pts = m.paths[s].map(V3);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({color: ORANGE, linewidth: 2}));
      this.group.add(line); this.paths.push(line);
    }
    this.gap = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({color: 0xd6453d, dashSize: 0.006, gapSize: 0.004}));
    this.gap.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.group.add(this.gap);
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

  frameAt(t) { return Math.min(this.meta.n - 1, Math.max(0, t * this.meta.fps)); }

  update(t) {
    const m = this.meta, ft = this.frameAt(t);
    const i0 = Math.floor(ft), i1 = Math.min(i0 + 1, m.n - 1), a = ft - i0;
    // hands
    for (const h of this.hands) {
      const show = h.ok[i0] && h.ok[i1];
      h.mesh.visible = !!show;
      if (!show) continue;
      const P = h.pos, base0 = i0 * 778 * 3, base1 = i1 * 778 * 3, o = m.hand_origin, q = m.hand_q;
      for (let i = 0; i < 778 * 3; i++) P[i] = ((1 - a) * h.raw[base0 + i] + a * h.raw[base1 + i]) * q + o[i % 3];
      h.mesh.geometry.attributes.position.needsUpdate = true;
      h.mesh.geometry.computeVertexNormals();
      h.mesh.geometry.computeBoundingSphere();
    }
    // head camera
    const c = this.camC[i0].clone().lerp(this.camC[i1], a);
    const R = (a < 0.5 ? this.camR[i0] : this.camR[i1]).elements;   // column-major: columns = camera x, y, z axes in scene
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
    if (m.kind === 'counterfactual') this.updateCF(Math.round(ft));
    else if (this.readout) this.readout.textContent = `frame ${Math.round(ft)} / ${m.n - 1}`;
  }

  updateCF(f) {
    const m = this.meta, d = m.dist[f], nr = m.near[f];
    const g = this.gap.geometry.attributes.position.array;
    this.gap.visible = !!nr && d != null && d > 0.01;
    if (this.gap.visible) { g.set(nr); this.gap.geometry.attributes.position.needsUpdate = true; this.gap.computeLineDistances(); this.gap.geometry.computeBoundingSphere(); }
    if (!this.readout) return;
    if (d == null) { this.readout.innerHTML = `frame ${f}`; return; }
    const touching = d < 0.01;
    const cm = (100 * d).toFixed(1);
    if (m.cond === 'withdraw') {
      this.readout.innerHTML = touching ? '<b class="cross">contact</b>' :
        `hand–object distance <b>${cm}&nbsp;cm</b> · <span class="tick">no contact</span>`;
    } else {
      const r = m.spec.reroute, rerouting = f >= r.t_start;
      this.readout.innerHTML = touching ? `<b class="tick">contact</b>${rerouting ? ' · hand moved 15&nbsp;cm elsewhere: the object must follow' : ' · grasp'}` :
        `hand–object distance <b>${cm}&nbsp;cm</b>`;
    }
  }
}

// ------------------------------------------------------------------ SPIDER rollout (MuJoCo geoms, z up)
class SimDemo extends Viewer {
  constructor(root, base) { super(root); this.base = base; }

  async load() {
    const m = this.meta = await getJSON(`${this.base}/meta.json`);
    const [mb, pb] = await Promise.all([getBin(`${this.base}/mesh.bin`), getBin(`${this.base}/pose.bin`)]);
    const V = new Float32Array(mb, 0, m.n_vert * 3), F = new Uint32Array(mb, m.n_vert * 12, m.n_face * 3);
    this.pose = new Float32Array(pb);
    this.meshes = m.geoms.map(gd => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(V.slice(gd.v[0] * 3, (gd.v[0] + gd.v[1]) * 3), 3));
      geo.setIndex(new THREE.BufferAttribute(F.slice(gd.f[0] * 3, (gd.f[0] + gd.f[1]) * 3), 1));
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({color: new THREE.Color().setRGB(...gd.color, THREE.SRGBColorSpace), roughness: 0.55, metalness: 0.05});
      const mesh = new THREE.Mesh(geo, mat); mesh.matrixAutoUpdate = false;
      this.scene.add(mesh); return mesh;
    });
    // reference object pose (what the hands must reproduce): translucent ghost
    const objGeo = this.meshes[m.obj_geom].geometry;
    this.ghost = new THREE.Mesh(objGeo, new THREE.MeshBasicMaterial({color: 0x2e9d57, transparent: true, opacity: 0.18, depthWrite: false}));
    this.ghostEdges = new THREE.LineSegments(new THREE.EdgesGeometry(objGeo, 60), new THREE.LineBasicMaterial({color: 0x2e9d57, transparent: true, opacity: 0.35}));
    this.ghost.matrixAutoUpdate = this.ghostEdges.matrixAutoUpdate = false;
    this.scene.add(this.ghost, this.ghostEdges);
    this.objLocal = new THREE.Matrix4().compose(V3(m.obj_local.pos), new THREE.Quaternion(m.obj_local.quat[1], m.obj_local.quat[2], m.obj_local.quat[3], m.obj_local.quat[0]), new THREE.Vector3(1, 1, 1));
    // contacts: spheres coloured by normal force
    this.byFrame = Array.from({length: m.n}, () => []);
    const fs = m.contacts.map(c => c[4]).sort((a, b) => a - b);
    this.fScale = fs[Math.floor(fs.length * 0.9)] || 1;
    m.contacts.forEach(c => this.byFrame[c[0]].push(c));
    const maxC = Math.max(...this.byFrame.map(l => l.length), 1);
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({color: 0xffffff, depthTest: false, transparent: true}), maxC);
    this.dots.renderOrder = 10; this.dots.frustumCulled = false;
    this.scene.add(this.dots);
    // floor
    const grid = new THREE.GridHelper(2, 40, 0xc9d3e0, 0xe3e8ef); grid.rotation.x = Math.PI / 2; this.scene.add(grid);
    // view: around the object's mean position
    const j = m.obj_geom, G = m.geoms.length, ctr = new THREE.Vector3();
    for (let i = 0; i < m.n; i++) ctr.add(new THREE.Vector3(this.pose[(i * G + j) * 7], this.pose[(i * G + j) * 7 + 1], this.pose[(i * G + j) * 7 + 2]));
    this.center = ctr.multiplyScalar(1 / m.n);
    this.setupControls(this.center, new THREE.Vector3(0, 0, 1));
    this.resetView();
    this.resize(); this.loop();
  }

  resetView() {
    const a = THREE.MathUtils.degToRad(70), e = THREE.MathUtils.degToRad(38), dist = 0.5;
    this.camera.up.set(0, 0, 1);
    this.controls.target.copy(this.center);
    this.camera.position.set(this.center.x + dist * Math.cos(e) * Math.cos(a), this.center.y + dist * Math.cos(e) * Math.sin(a), this.center.z + dist * Math.sin(e));
    this.camera.lookAt(this.center); this.controls.update(); this.dirty = true;
  }

  // the EgoSpace video (81 frames, 30 Hz source, encoded at 16 fps) and the rollout share the source clock
  simTime(t) { return t * 16 / 30; }

  update(t) {
    const m = this.meta, ts = m.times, st = Math.min(this.simTime(t), ts[ts.length - 1]);
    let i = 0; while (i < ts.length - 1 && ts[i + 1] <= st) i++;
    const G = m.geoms.length, p = this.pose, q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    this.meshes.forEach((mesh, j) => {
      const b = (i * G + j) * 7;
      pos.set(p[b], p[b + 1], p[b + 2]); q.set(p[b + 4], p[b + 5], p[b + 6], p[b + 3]);
      mesh.matrix.compose(pos, q, one);
    });
    // reference pose at the same time
    const rt = m.ref.times; let r = 0; while (r < rt.length - 2 && rt[r + 1] <= st) r++;
    const ra = Math.min(1, Math.max(0, (st - rt[r]) / (rt[r + 1] - rt[r])));
    const rp = V3(m.ref.pos[r]).lerp(V3(m.ref.pos[r + 1]), ra);
    const q0 = m.ref.quat[r], q1 = m.ref.quat[r + 1];
    const rq = new THREE.Quaternion(q0[1], q0[2], q0[3], q0[0]).slerp(new THREE.Quaternion(q1[1], q1[2], q1[3], q1[0]), ra);
    const body = new THREE.Matrix4().compose(rp, rq, one).multiply(this.objLocal);
    this.ghost.matrix.copy(body); this.ghostEdges.matrix.copy(body);
    // contacts
    const list = this.byFrame[i], M = new THREE.Matrix4(), col = new THREE.Color();
    let fR = 0, fL = 0;
    list.forEach((c, k) => {
      const s = Math.min(1, c[4] / this.fScale);
      M.compose(new THREE.Vector3(c[1], c[2], c[3]), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1).multiplyScalar(0.003 + 0.005 * s));
      this.dots.setMatrixAt(k, M);
      this.dots.setColorAt(k, col.setHSL(0.13 - 0.13 * s, 1, 0.5 - 0.1 * s));
      if (c[5] === 0) fR += c[4]; else fL += c[4];
    });
    this.dots.count = list.length;
    this.dots.instanceMatrix.needsUpdate = true; if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true;
    if (this.readout) {
      const nR = list.filter(c => c[5] === 0).length, nL = list.length - nR;
      this.readout.innerHTML = `t = ${st.toFixed(2)} s · contacts: <span class="r">right ${nR}</span> · <span class="l">left ${nL}</span>`;
    }
  }
}

// ------------------------------------------------------------------ mount
const demos = {};
document.querySelectorAll('[data-demo3d]').forEach(root => {
  const kind = root.dataset.demo3d;
  const start = () => {
    if (root.dataset.loaded) return; root.dataset.loaded = '1';
    const base = root.dataset.base;
    const d = kind === 'sim' ? new SimDemo(root, base) : new CloudDemo(root, base);
    demos[root.id] = d;
    d.load().then(() => root.classList.add('ready')).catch(err => { root.classList.add('failed'); console.error(err); });
  };
  // load when close to the viewport
  new IntersectionObserver((es, obs) => { if (es[0].isIntersecting) { start(); obs.disconnect(); } }, {rootMargin: '400px'}).observe(root);
});

// Counterfactual tabs: swap the unit (3D data + comparison video) in place.
document.querySelectorAll('[data-cf-unit]').forEach(btn => btn.addEventListener('click', () => {
  const root = document.querySelector('#demo-cf');
  document.querySelectorAll('[data-cf-unit]').forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-pressed', String(b === btn)); });
  root.querySelectorAll('[data-cf-caption]').forEach(el => { el.hidden = el.dataset.cfCaption !== btn.dataset.cfUnit; });
  const d = demos[root.id], v = root.querySelector('video');
  v.pause(); v.src = btn.dataset.video; v.poster = btn.dataset.poster || ''; v.load();
  root.dataset.base = btn.dataset.base;
  if (!d) return;                                  // not loaded yet: the observer loads data-base later
  d.base = btn.dataset.base; d.dirty = true;
  d.load().then(() => { if (!d.userPaused && !reduceMotion) d.play(); });
}));
