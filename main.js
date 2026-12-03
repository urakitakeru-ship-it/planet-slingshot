// =============================================================
// 惑星スリングショット
// =============================================================
// できること：
//   ・発射前に「角度」をロケット横の ‹ › ボタンで決める
//   ・発射 → エンジンは噴射しっぱなし。「切り離し」を押すと噴射を止める
//   ・惑星の引力で軌道がカーブ（引力は複数の惑星からの合計）
//   ・ゴールのリングに入れば成功／惑星に墜落・場外なら失敗
//   ・ステージ2はステージ1をクリアすると解放される（記録は端末に保存）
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

// ゴールの高さを示す地面への縦線（3Dステージだけ表示）
const goalDrop = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0x4fa37a, transparent: true, opacity: 0.6 })
);
goalDrop.visible = false;
scene.add(goalDrop);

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
const velocity = new THREE.Vector3();
let launchDir = new THREE.Vector3(0, 0, -1);
let burning = false;
let aimLen = 7; // 照準線の長さ（ステージの大きさに合わせて変える）

let currentAngle = 0;        // 左右角（度）
let currentPitch = 0;        // 上下角＝仰角（度）。3Dステージだけ使う
let is3D = false;            // 今のステージが3Dか
const ANGLE_STEP = 5;        // ‹ › を1回押すと動く角度
const ANGLE_MAX = 80;        // 左右に振れる最大角度
const PITCH_STEP = 5;        // ▼ ▲ を1回押すと動く角度
const PITCH_MIN = -20;       // 下向きの限界
const PITCH_MAX = 85;        // 上向きの限界

const THRUST = 3.0;    // 加速の強さ（燃料はなし。切り離すまで噴射）
const MIN_R = 1.5;     // 引力を頭打ちにする最小距離（無限大防止）
const GOAL_R = 2.5;    // ゴールとみなす距離
const LOST_R = 70;     // 原点からこれ以上離れたら場外（失敗）

// 左右角＋上下角 → 進む方向ベクトル（長さ1）
// 左右: 0=奥(-Z)、+で右(+X)。上下: 0=水平、+で上(+Y)
const FORWARD = new THREE.Vector3(0, 0, -1);
function aimDir() {
  const ay = (currentAngle * Math.PI) / 180;
  const ap = (currentPitch * Math.PI) / 180;
  const cp = Math.cos(ap);
  return new THREE.Vector3(Math.sin(ay) * cp, Math.sin(ap), -Math.cos(ay) * cp);
}

// =============================================================
// ステージ定義
// =============================================================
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
    name: "ステージ2：縦に惑星2つ",
    start: { x: 0, z: 9 },
    goal:  { x: 0, z: -60 },
    planets: [
      { x: 0, z: -9,  r: 1.6, gm: 150, move: null }, // ロケットに近い方
      { x: 0, z: -33, r: 1.6, gm: 150, move: null }, // ゴールに近い方
    ],
  },
  {
    // 左右にずらした惑星2つ。引力でジグザグに曲げながら中央のゴールへ
    name: "ステージ3：ジグザグの関門",
    start: { x: 0, z: 9 },
    goal:  { x: 0, z: -42 },
    planets: [
      { x: -5, z: -7,  r: 1.6, gm: 150, move: null }, // 左にずらした惑星
      { x: 5,  z: -25, r: 1.6, gm: 150, move: null }, // 右にずらした惑星
    ],
  },
  {
    // ここから3D。上下角(仰角)も使って、斜め上のゴールを狙う。
    // 正面の惑星を上に越えていく感じ。y が高さ。
    name: "ステージ4：斜め上のゴール（3D）",
    threeD: true,
    start: { x: 0, y: 0,  z: 9 },
    goal:  { x: 0, y: 10, z: -16 },
    planets: [
      { x: 0, y: 0, z: -3, r: 1.7, gm: 150, move: null },
    ],
  },
];
let currentStage = 0;

// --- ステージ解放の記録（localStorage に保存。0=ステージ1まで） ---
const UNLOCK_KEY = "ps_unlocked";
function getUnlocked() {
  return Number(localStorage.getItem(UNLOCK_KEY) || "0");
}
function unlockStage(index) {
  if (index > getUnlocked()) localStorage.setItem(UNLOCK_KEY, String(index));
}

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
let planets = [];

// ステージ全体が画面に収まるようカメラを自動調整
function frameStage(stage) {
  const pts = [
    new THREE.Vector3(stage.start.x, stage.start.y || 0, stage.start.z),
    new THREE.Vector3(stage.goal.x, stage.goal.y || 0, stage.goal.z),
    ...stage.planets.map((p) => new THREE.Vector3(p.x, p.y || 0, p.z)),
  ];
  const box = new THREE.Box3().setFromPoints(pts);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z) + 10;
  if (is3D) {
    // 3D：高さ(上下角)が見えるよう、やや低い横目線で全体を見る
    camera.position.set(center.x, center.y + span * 0.42, center.z + span * 1.02);
    camera.lookAt(center);
  } else {
    // 2D：やや上から見下ろす。手前(スタート側)に下の余白ができるよう、
    // 注視点を少し手前に寄せてロケットが画面の下すぎない位置に来るようにする。
    camera.position.set(center.x, center.y + span * 0.82, center.z + span * 0.72);
    const target = center.clone();
    target.z += span * 0.12; // 注視点を少し手前(スタート寄り)へ → スタートが上に上がる
    camera.lookAt(target);
  }
  aimLen = Math.max(7, span * 0.22);
}

function loadStage(index) {
  for (const p of planets) scene.remove(p.group);
  planets = [];

  const stage = STAGES[index];
  is3D = !!stage.threeD;
  for (const def of stage.planets) {
    const group = makePlanet(def.r);
    group.position.set(def.x, def.y || 0, def.z);
    scene.add(group);
    planets.push({ group, gm: def.gm, r: def.r, move: def.move,
                   baseX: def.x, baseY: def.y || 0, baseZ: def.z });
  }

  goal.position.set(stage.goal.x, stage.goal.y || 0, stage.goal.z);
  START_POS.set(stage.start.x, stage.start.y || 0, stage.start.z);
  // ゴールの高さを示す地面への縦線
  goalDrop.geometry.setFromPoints([
    goal.position.clone(),
    new THREE.Vector3(goal.position.x, 0, goal.position.z),
  ]);
  goalDrop.visible = is3D && goal.position.y > 0.1;
  frameStage(stage);

  currentStage = index;
  resetToSetup();
}

// =============================================================
// 画面の操作パネルとつなぐ
// =============================================================
const setupUi = document.getElementById("setupUi");
const flightUi = document.getElementById("flightUi");
const resultUi = document.getElementById("resultUi");
const resultEl = document.getElementById("result");
const stageBar = document.getElementById("stageBar");
const aimCtrl = document.getElementById("aimCtrl");
const angleReadout = document.getElementById("angleReadout");
const pitchRow = document.getElementById("pitchRow");
const pitchReadout = document.getElementById("pitchReadout");
const nextBtn = document.getElementById("nextBtn");

// 解放済みステージの切り替えボタンを作り直す（2つ以上解放されたら表示）
function buildStageBar() {
  const unlocked = getUnlocked();
  stageBar.innerHTML = "";
  if (unlocked < 1) { stageBar.classList.add("hidden"); return; }
  stageBar.classList.remove("hidden");
  for (let i = 0; i <= unlocked && i < STAGES.length; i++) {
    const b = document.createElement("button");
    b.textContent = "ステージ" + (i + 1);
    b.classList.toggle("active", i === currentStage);
    b.addEventListener("click", () => loadStage(i));
    stageBar.appendChild(b);
  }
}

// 照準（ロケットの向きと緑の線）を今の角度に合わせる
function updateAim() {
  const dir = aimDir();
  rocket.quaternion.setFromUnitVectors(FORWARD, dir); // 機首(-Z)を進行方向へ
  const end = rocket.position.clone().addScaledVector(dir, aimLen);
  aimLine.geometry.setFromPoints([rocket.position.clone(), end]);
  angleReadout.textContent = currentAngle + "°";
  pitchReadout.textContent = currentPitch + "°";
}

// ‹ › ボタンを、画面上のロケットの位置に合わせて動かす
function updateAimCtrlPos() {
  const v = rocket.position.clone().project(camera); // 3D→画面のNDC(-1〜1)
  const x = (v.x * 0.5 + 0.5) * innerWidth;
  const y = (-v.y * 0.5 + 0.5) * innerHeight + 48;   // ロケットの少し下に置く
  aimCtrl.style.left = x + "px";
  aimCtrl.style.top = y + "px";
}

function resetToSetup() {
  state = "setup";
  rocket.position.copy(START_POS);
  velocity.set(0, 0, 0);
  burning = false;
  flame.visible = false;
  rocket.visible = true;
  if (!is3D) currentPitch = 0; // 2Dステージは必ず水平（上下角なし）
  clearTrail();
  setupUi.classList.remove("hidden");
  flightUi.classList.add("hidden");
  resultUi.classList.add("hidden");
  resultEl.classList.add("hidden");
  aimLine.visible = true;
  aimCtrl.classList.remove("hidden");
  pitchRow.classList.toggle("hidden", !is3D); // 上下角は3Dステージだけ
  buildStageBar();
  updateAim();
  updateAimCtrlPos();
}

// 結果（成功 or 失敗）になったら下のボタンを出す
function showResultUi(won) {
  setupUi.classList.add("hidden");
  stageBar.classList.add("hidden");
  flightUi.classList.add("hidden");
  resultUi.classList.remove("hidden");
  aimCtrl.classList.add("hidden");
  const hasNext = won && currentStage + 1 < STAGES.length;
  nextBtn.classList.toggle("hidden", !hasNext);
}

// --- ボタンの動作 ---
document.getElementById("leftBtn").addEventListener("click", () => {
  currentAngle = Math.max(-ANGLE_MAX, currentAngle - ANGLE_STEP);
  updateAim();
});
document.getElementById("rightBtn").addEventListener("click", () => {
  currentAngle = Math.min(ANGLE_MAX, currentAngle + ANGLE_STEP);
  updateAim();
});
document.getElementById("upBtn").addEventListener("click", () => {
  currentPitch = Math.min(PITCH_MAX, currentPitch + PITCH_STEP);
  updateAim();
});
document.getElementById("downBtn").addEventListener("click", () => {
  currentPitch = Math.max(PITCH_MIN, currentPitch - PITCH_STEP);
  updateAim();
});

document.getElementById("launchBtn").addEventListener("click", () => {
  launchDir = aimDir();
  burning = true;
  state = "flight";
  setupUi.classList.add("hidden");
  stageBar.classList.add("hidden");
  flightUi.classList.remove("hidden");
  aimLine.visible = false;
  aimCtrl.classList.add("hidden");
});

document.getElementById("cutBtn").addEventListener("click", () => {
  burning = false;
  flame.visible = false;
});

document.getElementById("resetBtn").addEventListener("click", resetToSetup);
document.getElementById("retryBtn").addEventListener("click", resetToSetup);
nextBtn.addEventListener("click", () => loadStage(currentStage + 1));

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

  // 発射前は ‹ › ボタンをロケットの位置に合わせ続ける
  if (state === "setup") updateAimCtrlPos();

  if (state === "flight") {
    // (1) エンジン噴射（燃料なし。切り離すまで噴射し続ける）
    if (burning) {
      velocity.addScaledVector(launchDir, THRUST * dt);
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
      if (currentStage + 1 < STAGES.length) unlockStage(currentStage + 1);
      showResultUi(true);
    } else if (rocket.position.length() > LOST_R) {
      state = "lost"; burning = false; flame.visible = false;
      showResultUi(false);
    } else {
      for (const p of planets) {
        if (rocket.position.distanceTo(p.group.position) < p.r + 0.3) {
          state = "captured"; burning = false; flame.visible = false; rocket.visible = false;
          showResultUi(false);
          break;
        }
      }
    }
  }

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
