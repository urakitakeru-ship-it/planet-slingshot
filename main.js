// =============================================================
// 惑星スリングショット（手順6まで）＋ ステージ機能
// =============================================================
// できること：
//   ・発射前に「角度」と「燃料」を決める
//   ・発射 → 燃料がある間だけ加速（エンジン噴射）
//   ・惑星の引力で軌道がカーブ（引力は複数の惑星からの合計）
//   ・ゴールのリングに入れば成功／惑星に墜落・場外なら失敗
//   ・ステージを切り替えられる（惑星の数や配置が変わる）
// -------------------------------------------------------------

import * as THREE from "three";

// --- Scene / Camera / Renderer ------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070f);

const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 2000);
camera.position.set(0, 14, 22);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

// --- 星空 ---------------------------------------------------
function createStars(count = 1500) {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3 + 0] = (Math.random() - 0.5) * 800;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 800;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 800;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.2, sizeAttenuation: true }));
}
const stars = createStars();
scene.add(stars);

// --- ライト -------------------------------------------------
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const pointLight = new THREE.PointLight(0xffffff, 120);
pointLight.position.set(10, 18, 14);
scene.add(pointLight);

// --- ゴール（くぐると成功の緑のリング。位置はステージで変わる）---
const goal = new THREE.Mesh(
  new THREE.TorusGeometry(2, 0.35, 16, 48),
  new THREE.MeshStandardMaterial({ color: 0x66ff88, emissive: 0x229955, roughness: 0.4 })
);
scene.add(goal);

// --- ロケット -----------------------------------------------
const rocket = new THREE.Group();
const bodyGeo = new THREE.CylinderGeometry(0.3, 0.3, 1.0, 16);
bodyGeo.rotateX(Math.PI / 2);
const body = new THREE.Mesh(bodyGeo, new THREE.MeshStandardMaterial({ color: 0xdfe6f5, metalness: 0.4, roughness: 0.5 }));
body.position.z = 0.1;
rocket.add(body);

const noseGeo = new THREE.ConeGeometry(0.3, 0.7, 16);
noseGeo.rotateX(-Math.PI / 2);
const nose = new THREE.Mesh(noseGeo, new THREE.MeshStandardMaterial({ color: 0xff5566, metalness: 0.3, roughness: 0.5 }));
nose.position.z = -0.6;
rocket.add(nose);

const flameGeo = new THREE.ConeGeometry(0.22, 0.8, 12);
flameGeo.rotateX(Math.PI / 2);
const flame = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({ color: 0xffaa33 }));
flame.position.z = 0.9;
flame.visible = false;
rocket.add(flame);

rocket.scale.setScalar(1.6);
scene.add(rocket);

const START_POS = new THREE.Vector3(0, 0, 9); // 発射位置（ステージで設定し直す）

// --- 照準ライン ---------------------------------------------
const aimLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0x41e0a0 })
);
scene.add(aimLine);

// --- 軌跡（通った道）----------------------------------------
const trailPositions = [];
const trailGeo = new THREE.BufferGeometry();
const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xff8844 }));
scene.add(trail);
function pushTrail(p) {
  trailPositions.push(p.clone());
  if (trailPositions.length > 600) trailPositions.shift();
  trailGeo.setFromPoints(trailPositions);
}
function clearTrail() {
  trailPositions.length = 0;
  trailGeo.setFromPoints([]);
}

// =============================================================
// ゲームの状態
// =============================================================
let state = "setup";                       // setup / flight / goal / captured / lost
let fuel = 60;
const velocity = new THREE.Vector3();
let launchDir = new THREE.Vector3(0, 0, -1);
let burning = false;
let shownDist = 0;
let aimLen = 7; // 照準線の長さ（ステージの大きさに合わせて変える）

const THRUST = 3.0;    // 加速の強さ
const BURN_RATE = 20;  // 1秒あたり減る燃料
const MIN_R = 1.5;     // 引力を頭打ちにする最小距離（無限大防止）
const GOAL_R = 2.5;    // ゴールとみなす距離
const LOST_R = 70;     // 原点からこれ以上離れたら場外（失敗）

// 角度(度) → 進む方向ベクトル。0度=奥(-Z)、+で右(+X)、-で左(-X)
function angleToDir(deg) {
  const r = (deg * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(r), 0, -Math.cos(r));
}

// =============================================================
// 【NEW】ステージ定義
// =============================================================
// planets の各惑星：
//   x,z … 置く位置、 r … 半径、 gm … 引力の強さ、
//   move … 動かし方（null で静止）。{axis:"x"|"z", amp:振れ幅, speed:速さ}
// start … 発射位置、 goal … ゴール位置
const STAGES = [
  {
    name: "ステージ1：動く惑星",
    start: { x: 0, z: 9 },
    goal:  { x: 0, z: -13 },
    planets: [
      { x: 0, z: 0, r: 1.8, gm: 200, move: { axis: "x", amp: 6, speed: 0.6 } },
    ],
  },
  {
    // 縦一列のコース。間隔はたっぷり（スタート→惑星→惑星→ゴール）
    name: "ステージ2：縦に惑星2つ",
    start: { x: 0, z: 9 },
    goal:  { x: 0, z: -60 },
    planets: [
      { x: 0, z: -9,  r: 1.6, gm: 150, move: null }, // ロケットに近い方
      { x: 0, z: -33, r: 1.6, gm: 150, move: null }, // ゴールに近い方
    ],
  },
];
let currentStage = 0;

// 惑星（オレンジの球＋輪）を1つ作って返す
function makePlanet(r) {
  const group = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(r, 48, 48),
    new THREE.MeshStandardMaterial({ color: 0xe8933f, emissive: 0x3a1e08, roughness: 0.7, metalness: 0.1 })
  );
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(r * 1.35, r * 1.8, 64),
    new THREE.MeshBasicMaterial({ color: 0x8fdcff, side: THREE.DoubleSide })
  );
  ring.rotation.x = Math.PI / 2;
  group.add(core, ring);
  return group;
}

// 今のステージの惑星たち（loadStage で作り替える）
// 各要素： { group, gm, r, baseX, baseZ, move }
let planets = [];

// 【NEW】ステージ全体（スタート・惑星・ゴール）が画面に収まるよう
// カメラの位置を自動で合わせる。コースが長くても短くても映る。
function frameStage(stage) {
  const pts = [
    new THREE.Vector3(stage.start.x, 0, stage.start.z),
    new THREE.Vector3(stage.goal.x, 0, stage.goal.z),
    ...stage.planets.map((p) => new THREE.Vector3(p.x, 0, p.z)),
  ];
  const box = new THREE.Box3().setFromPoints(pts);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.z) + 10; // 余白を少し足す
  // コースの中心を、斜め上・手前から見下ろす
  camera.position.set(center.x, center.y + span * 0.55, center.z + span * 0.78);
  camera.lookAt(center);
  aimLen = Math.max(7, span * 0.22); // 照準線もコースの大きさに合わせる
}

function loadStage(index) {
  // 前のステージの惑星を画面から外す
  for (const p of planets) scene.remove(p.group);
  planets = [];

  const stage = STAGES[index];
  for (const def of stage.planets) {
    const group = makePlanet(def.r);
    group.position.set(def.x, 0, def.z);
    scene.add(group);
    planets.push({ group, gm: def.gm, r: def.r, baseX: def.x, baseZ: def.z, move: def.move });
  }

  goal.position.set(stage.goal.x, 0, stage.goal.z);
  START_POS.set(stage.start.x, 0, stage.start.z);
  frameStage(stage); // カメラをこのステージに合わせる

  currentStage = index;
  stageNameEl.textContent = stage.name;
  // ステージボタンの「選択中」表示を切り替え
  stageBtns.forEach((b) => b.classList.toggle("active", Number(b.dataset.stage) === index));

  resetToSetup();
}

// =============================================================
// セットアップ関連
// =============================================================
function updateAim() {
  const deg = Number(angleEl.value);
  rocket.rotation.y = -(deg * Math.PI) / 180;
  const dir = angleToDir(deg);
  const end = rocket.position.clone().addScaledVector(dir, aimLen);
  aimLine.geometry.setFromPoints([rocket.position.clone(), end]);
}

function resetToSetup() {
  state = "setup";
  rocket.position.copy(START_POS);
  velocity.set(0, 0, 0);
  burning = false;
  flame.visible = false;
  rocket.visible = true;
  fuel = Number(fuelEl.value);
  clearTrail();
  setupUi.classList.remove("hidden");
  flightUi.classList.add("hidden");
  resultEl.classList.add("hidden");
  aimLine.visible = true;
  updateAim();
}

// =============================================================
// 画面の操作パネルとつなぐ
// =============================================================
const angleEl = document.getElementById("angle");
const fuelEl = document.getElementById("fuel");
const angleVal = document.getElementById("angleVal");
const fuelVal = document.getElementById("fuelVal");
const setupUi = document.getElementById("setupUi");
const flightUi = document.getElementById("flightUi");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const stageNameEl = document.getElementById("stageName");
const stageBtns = document.querySelectorAll(".stageBtn");

angleEl.addEventListener("input", () => { angleVal.textContent = angleEl.value; updateAim(); });
fuelEl.addEventListener("input", () => { fuelVal.textContent = fuelEl.value; fuel = Number(fuelEl.value); });

document.getElementById("launchBtn").addEventListener("click", () => {
  launchDir = angleToDir(Number(angleEl.value));
  burning = true;
  state = "flight";
  setupUi.classList.add("hidden");
  flightUi.classList.remove("hidden");
  aimLine.visible = false;
});

document.getElementById("cutBtn").addEventListener("click", () => {
  burning = false;
  flame.visible = false;
});

document.getElementById("resetBtn").addEventListener("click", resetToSetup);

// ステージボタン：押したそのステージを読み込む
stageBtns.forEach((b) => {
  b.addEventListener("click", () => loadStage(Number(b.dataset.stage)));
});

// =============================================================
// アニメーションループ
// =============================================================
const clock = new THREE.Clock();
let t = 0;

function animate() {
  let dt = clock.getDelta();
  if (dt > 0.05) dt = 0.05;
  t += dt;

  // 動く惑星があれば動かす（基準位置 base からの往復）
  for (const p of planets) {
    if (p.move) {
      const off = p.move.amp * Math.sin(t * p.move.speed);
      if (p.move.axis === "x") p.group.position.x = p.baseX + off;
      else p.group.position.z = p.baseZ + off;
    }
  }

  // 演出
  goal.rotation.z += 0.01;
  stars.rotation.y += 0.0003;

  if (state === "flight") {
    // (1) エンジン噴射
    if (burning && fuel > 0) {
      velocity.addScaledVector(launchDir, THRUST * dt);
      fuel -= BURN_RATE * dt;
      if (fuel <= 0) { fuel = 0; burning = false; }
    }
    flame.visible = burning;

    // (2) すべての惑星の引力を合計して速度を曲げる
    for (const p of planets) {
      const toP = new THREE.Vector3().subVectors(p.group.position, rocket.position);
      const dist = toP.length();
      const r = Math.max(dist, MIN_R);
      const gAccel = p.gm / (r * r);     // 近いほど強い
      toP.normalize();
      velocity.addScaledVector(toP, gAccel * dt);
    }

    // (3) 位置を更新
    rocket.position.addScaledVector(velocity, dt);

    // (4) 軌跡を描く
    pushTrail(rocket.position);

    // (5) 判定：ゴール → 場外 → 墜落（どれかの惑星に近すぎ）
    if (rocket.position.distanceTo(goal.position) < GOAL_R) {
      state = "goal"; burning = false; flame.visible = false;
    } else if (rocket.position.length() > LOST_R) {
      state = "lost"; burning = false; flame.visible = false;
    } else {
      for (const p of planets) {
        if (rocket.position.distanceTo(p.group.position) < p.r + 0.3) {
          state = "captured"; burning = false; flame.visible = false; rocket.visible = false;
          break;
        }
      }
    }
  }

  // いちばん近い惑星までの距離（表示用。終了後は止める）
  if (state === "setup" || state === "flight") {
    let min = Infinity;
    for (const p of planets) min = Math.min(min, rocket.position.distanceTo(p.group.position));
    shownDist = min;
  }

  // 状態の表示
  let stateLabel;
  if (state === "setup") stateLabel = "セットアップ中";
  else if (state === "goal") stateLabel = "🎉 ゴール！成功！";
  else if (state === "captured") stateLabel = "惑星に墜落した💥";
  else if (state === "lost") stateLabel = "宇宙の彼方へ消えた…😵";
  else stateLabel = burning ? "噴射中" : "慣性飛行中";

  statusEl.innerHTML =
    `残り燃料：${fuel.toFixed(0)}<br>` +
    `速さ：${velocity.length().toFixed(1)}<br>` +
    `最寄り惑星まで：${shownDist.toFixed(1)}<br>` +
    `状態：${stateLabel}`;

  // 結果を画面中央に大きく表示
  if (state === "goal") {
    resultEl.textContent = "🎉 ゴール！"; resultEl.style.color = "#66ff99"; resultEl.classList.remove("hidden");
  } else if (state === "captured") {
    resultEl.textContent = "💥 墜落…"; resultEl.style.color = "#ff6a6a"; resultEl.classList.remove("hidden");
  } else if (state === "lost") {
    resultEl.textContent = "😵 見失った…"; resultEl.style.color = "#9fb0d8"; resultEl.classList.remove("hidden");
  } else {
    resultEl.classList.add("hidden");
  }

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

loadStage(0); // 最初はステージ1
animate();

// --- リサイズ対応 -------------------------------------------
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
