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

// --- チェックポイント（道中で必ず通る場所。上下方向に回転）---
const checkpoint = new THREE.Mesh(
  new THREE.TorusGeometry(1.8, 0.3, 14, 40),
  new THREE.MeshStandardMaterial({ color: 0xffcc55, emissive: 0x7a4e00, roughness: 0.4 })
);
checkpoint.visible = false;
scene.add(checkpoint);
// チェックポイントの高さ線
const checkpointDrop = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0xffcc55, transparent: true, opacity: 0.5 })
);
checkpointDrop.visible = false;
scene.add(checkpointDrop);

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
const START_BASE = new THREE.Vector3(0, 0, 9); // 発射位置が動くステージの基準位置
let startMove = null;                          // 発射位置の往復 {axis,amp,speed,phase}（なければnull）
const CHECK_BASE = new THREE.Vector3();        // 動く中間地点の基準位置
let checkpointMove = null;                     // 中間地点の往復 {axis,amp,speed,phase}（なければnull）
let cameraMode = "overview";                   // カメラ: "overview"=全体、"tps"=ロケット後方視点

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
let hasCheckpoint = false;   // このステージにチェックポイントがあるか
let checkpointPassed = false;// それを通過したか（通過するまでゴールはロック）
let goalsNeeded = 1;         // このステージをクリアするのに必要なゴール回数
let goalCount = 0;           // これまでのゴール回数
let prevRoute = [];          // 前回ゴールしたときのルート（UFO配置に使う）
const routePoints = [];      // 今飛んでいるルートの記録
let ufos = [];               // 出現中のUFO { mesh, anchor, phase }
let angleStep = 5;           // ‹ › を1回押すと動く角度（細かく調整ステージは1°）
const ANGLE_MAX = 80;        // 左右に振れる最大角度
let pitchStep = 5;           // ▼ ▲ を1回押すと動く角度
const PITCH_MIN = -20;       // 下向きの限界
const PITCH_MAX = 85;        // 上向きの限界
const POS_STEP = 0.5;        // 発射位置の微調整の刻み
let fineAim = false;         // 細かく調整できるステージか（角度1°＋位置微調整パネル）
let hasThruster = false;     // 乗車中に一度だけ使える上向きスラスターがあるか
let thrusterPower = 0;       // スラスターで上向きに加わる力
let thrusterUsed = false;    // このラウンドでスラスターを使ったか

const THRUST = 3.0;    // 加速の強さ（燃料はなし。切り離すまで噴射）
const MIN_R = 1.5;     // 引力を頭打ちにする最小距離（無限大防止）
const GOAL_R = 2.5;    // ゴールとみなす距離
const CHECK_R = 2.4;   // チェックポイント通過とみなす距離
const UFO_R = 1.6;     // UFOに当たったとみなす距離
const LOST_R = 90;     // 原点からこれ以上離れたら場外（失敗）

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
  {
    // 動く惑星3つ（横・上下・横）。位相(phase)をずらしてバラバラに動く。
    name: "ステージ5：動く惑星3つ（3D）",
    threeD: true,
    start: { x: 0, y: 0, z: 9 },
    goal:  { x: 0, y: 6, z: -32 },
    planets: [
      { x: -5, y: 0, z: -4,  r: 1.5, gm: 140, move: { axis: "x", amp: 4, speed: 0.7, phase: 0 } },
      { x: 5,  y: 3, z: -15, r: 1.5, gm: 140, move: { axis: "y", amp: 3, speed: 0.9, phase: 1 } },
      { x: 0,  y: 0, z: -23, r: 1.5, gm: 140, move: { axis: "x", amp: 5, speed: 0.6, phase: 2 } },
    ],
  },
  {
    // 動く惑星4つ。上下・横・奥行きが入り混じってうねる。
    name: "ステージ6：うねる惑星たち（3D）",
    threeD: true,
    start: { x: 0, y: 0,  z: 9 },
    goal:  { x: 0, y: 10, z: -44 },
    planets: [
      { x: -6, y: 2, z: -5,  r: 1.4, gm: 130, move: { axis: "x", amp: 5, speed: 0.8, phase: 0 } },
      { x: 6,  y: 0, z: -16, r: 1.4, gm: 130, move: { axis: "y", amp: 4, speed: 0.7, phase: 1.5 } },
      { x: -5, y: 5, z: -26, r: 1.4, gm: 130, move: { axis: "x", amp: 5, speed: 0.9, phase: 3 } },
      { x: 4,  y: 2, z: -35, r: 1.4, gm: 130, move: { axis: "z", amp: 4, speed: 0.6, phase: 2 } },
    ],
  },
  {
    // チェックポイント（上下に回転しつつ左右に往復）を通ってからゴールへ。
    // 中間地点はスタート→ゴールの一直線上(x=0付近)を左右に横切るので、
    // タイミングを合わせれば必ず通れる。動く惑星は左右に避けて配置。
    name: "ステージ7：チェックポイントの試練（3D）",
    threeD: true,
    start:          { x: 0, y: 0, z: 9 },
    checkpoint:     { x: 0, y: 4, z: -14 },            // 一直線上の基準位置
    checkpointMove: { axis: "x", amp: 7, speed: 1.1 }, // 左右に往復して一直線を横切る
    goal:           { x: 0, y: 8, z: -34 },            // 正面やや上のゴール
    planets: [
      { x: -5, y: 1, z: -6,  r: 1.5, gm: 140, move: { axis: "x", amp: 3, speed: 0.7, phase: 0 } },
      { x: 5,  y: 5, z: -24, r: 1.5, gm: 140, move: { axis: "y", amp: 3, speed: 0.8, phase: 1 } },
    ],
  },
  {
    // 3回ゴールでクリア。2回目以降は前回ルートにUFOが飛来する。
    // 惑星配置はステージ1から流用。
    name: "ステージ8：3回ゴール（動く惑星）",
    goalsNeeded: 3,
    start: { x: 0, z: 9 },
    goal:  { x: 0, z: -13 },
    planets: [
      { x: 0, z: 0, r: 1.8, gm: 200, move: { axis: "x", amp: 6, speed: 0.6 } },
    ],
  },
  {
    // 惑星配置はステージ3（ジグザグ）から流用。
    name: "ステージ9：3回ゴール（ジグザグ）",
    goalsNeeded: 3,
    start: { x: 0, z: 9 },
    goal:  { x: 0, z: -42 },
    planets: [
      { x: -5, z: -7,  r: 1.6, gm: 150, move: null },
      { x: 5,  z: -25, r: 1.6, gm: 150, move: null },
    ],
  },
  {
    // 惑星配置はステージ5（3D・動く惑星3つ）から流用。
    name: "ステージ10：3回ゴール（3D・動く惑星3つ）",
    goalsNeeded: 3,
    threeD: true,
    start: { x: 0, y: 0, z: 9 },
    goal:  { x: 0, y: 6, z: -32 },
    planets: [
      { x: -5, y: 0, z: -4,  r: 1.5, gm: 140, move: { axis: "x", amp: 4, speed: 0.7, phase: 0 } },
      { x: 5,  y: 3, z: -15, r: 1.5, gm: 140, move: { axis: "y", amp: 3, speed: 0.9, phase: 1 } },
      { x: 0,  y: 0, z: -23, r: 1.5, gm: 140, move: { axis: "x", amp: 5, speed: 0.6, phase: 2 } },
    ],
  },
  {
    // 発射台（スタート地点）が左右に往復する。タイミングを計って発射！
    // 惑星配置はステージ1系から流用（横の惑星で軌道を曲げる）。
    name: "ステージ11：動く発射台",
    start:     { x: 0, z: 9 },
    startMove: { axis: "x", amp: 5, speed: 1.0 }, // 左右に往復
    goal:      { x: 0, z: -24 },
    planets: [
      { x: 4, z: -10, r: 1.6, gm: 150, move: null },
    ],
  },
  {
    // 計算で設計したスリングショット。強い惑星でヒュッと曲げ、弱い惑星がゴールへ寄せる。
    // 発射位置と角度を細かく（1°／0.5）調整できる。おすすめ: 左に約9°・1.6秒で切り離し。
    name: "ステージ12：重力スリングショット",
    fineAim: true,
    start: { x: 0, z: 9 },
    goal:  { x: 14, z: -18 },
    planets: [
      { x: 3.5, z: -5,  r: 1.5, gm: 80, move: null }, // 強い（曲げる）
      { x: 9,   z: -20, r: 1.2, gm: 50, move: null }, // 弱い（寄せる）
    ],
  },
  {
    // 強い惑星を大きく回り込む（約90°以上曲がる）U字軌道。弱い惑星が仕上げ。
    // おすすめ: まっすぐ上（0°）・約2.1秒で切り離し。
    name: "ステージ13：惑星まわりのUターン",
    fineAim: true,
    start: { x: 0, z: 9 },
    goal:  { x: 14, z: -7.5 },
    planets: [
      { x: 5.5, z: -6, r: 1.5, gm: 220, move: null }, // 強い（大きく曲げる）
      { x: 18,  z: -3, r: 1.2, gm: 40,  move: null }, // 弱い（寄せる）
    ],
  },
  {
    // 発射は水平のみ。高いゴールへ届くには、乗車中にスラスター（上向きの力）を
    // 一度だけ点火するしかない＝スラスター必須。
    // おすすめ: ほぼ正面・長めに噴射しつつ、惑星の手前あたりでスラスター点火。
    name: "ステージ14：スラスターで飛び越えろ",
    fineAim: true,
    thruster: true,
    thrusterPower: 6,
    start: { x: 0, y: 0, z: 9 },
    goal:  { x: 6, y: 6, z: -16 }, // 高い位置のゴール
    planets: [
      { x: 3.5, y: 0, z: -8, r: 1.6, gm: 150, move: null },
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

// --- UFO（2回目以降の挑戦で前回ルートに飛来する邪魔者）---
function makeUfo() {
  const g = new THREE.Group();
  const disc = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 12),
    new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.6, roughness: 0.3, emissive: 0x20232c })
  );
  disc.scale.set(1.3, 0.4, 1.3); // 平たい円盤に
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.5, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x66ddff, emissive: 0x124455, metalness: 0.2, roughness: 0.2 })
  );
  dome.position.y = 0.25;
  g.add(disc, dome);
  return g;
}

// ルート(点の配列)を弧長で区切り、fracs(例 0.25,0.5,0.75)の位置の点を返す
function routePointsAt(route, fracs) {
  const cum = [0];
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + route[i].distanceTo(route[i - 1]));
  const total = cum[cum.length - 1] || 1;
  return fracs.map((f) => {
    const target = f * total;
    let i = 1;
    while (i < cum.length && cum[i] < target) i++;
    if (i >= route.length) return route[route.length - 1].clone();
    const seg = cum[i] - cum[i - 1] || 1;
    const localT = (target - cum[i - 1]) / seg;
    return route[i - 1].clone().lerp(route[i], localT);
  });
}

// 前回ルートの 1/4・2/4・3/4 にUFOを3個置く（2回目以降だけ）
function setupUfos() {
  for (const u of ufos) scene.remove(u.mesh);
  ufos = [];
  if (goalsNeeded <= 1 || goalCount < 1 || prevRoute.length < 4) return;
  const anchors = routePointsAt(prevRoute, [0.25, 0.5, 0.75]);
  for (const a of anchors) {
    const mesh = makeUfo();
    mesh.position.copy(a);
    scene.add(mesh);
    ufos.push({ mesh, anchor: a.clone(), phase: Math.random() * Math.PI * 2 });
  }
}

// 今のステージの惑星たち（loadStage で作り替える）
let planets = [];

// ステージ全体が画面に収まるようカメラを自動調整
function frameStage(stage) {
  // 発射位置が動くステージは、左右（など）の端も画面に収める
  const sm = stage.startMove;
  const startPts = sm
    ? [
        new THREE.Vector3(stage.start.x + (sm.axis === "y" ? 0 : sm.axis === "z" ? 0 : sm.amp),
                          (stage.start.y || 0) + (sm.axis === "y" ? sm.amp : 0),
                          stage.start.z + (sm.axis === "z" ? sm.amp : 0)),
        new THREE.Vector3(stage.start.x - (sm.axis === "y" ? 0 : sm.axis === "z" ? 0 : sm.amp),
                          (stage.start.y || 0) - (sm.axis === "y" ? sm.amp : 0),
                          stage.start.z - (sm.axis === "z" ? sm.amp : 0)),
      ]
    : [new THREE.Vector3(stage.start.x, stage.start.y || 0, stage.start.z)];
  const pts = [
    ...startPts,
    new THREE.Vector3(stage.goal.x, stage.goal.y || 0, stage.goal.z),
    ...stage.planets.map((p) => new THREE.Vector3(p.x, p.y || 0, p.z)),
    ...(stage.checkpoint
      ? (stage.checkpointMove
          ? [ // 往復する中間地点は両端も収める
              new THREE.Vector3(
                stage.checkpoint.x + (stage.checkpointMove.axis === "y" || stage.checkpointMove.axis === "z" ? 0 : stage.checkpointMove.amp),
                (stage.checkpoint.y || 0) + (stage.checkpointMove.axis === "y" ? stage.checkpointMove.amp : 0),
                stage.checkpoint.z + (stage.checkpointMove.axis === "z" ? stage.checkpointMove.amp : 0)),
              new THREE.Vector3(
                stage.checkpoint.x - (stage.checkpointMove.axis === "y" || stage.checkpointMove.axis === "z" ? 0 : stage.checkpointMove.amp),
                (stage.checkpoint.y || 0) - (stage.checkpointMove.axis === "y" ? stage.checkpointMove.amp : 0),
                stage.checkpoint.z - (stage.checkpointMove.axis === "z" ? stage.checkpointMove.amp : 0)),
            ]
          : [new THREE.Vector3(stage.checkpoint.x, stage.checkpoint.y || 0, stage.checkpoint.z)])
      : []),
  ];
  const box = new THREE.Box3().setFromPoints(pts);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z) + 10;
  if (is3D || stage.thruster) {
    // 3D／スラスター：高さが見えるよう、やや低い横目線で全体を見る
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
  // 細かく調整（角度1°＋発射位置パネル）
  fineAim = !!stage.fineAim;
  angleStep = fineAim ? 1 : 5;
  pitchStep = fineAim ? 1 : 5;
  // 上向きスラスター（乗車中に一度）
  hasThruster = !!stage.thruster;
  thrusterPower = stage.thrusterPower || 0;
  thrusterUsed = false;
  // 新しいステージでは発射角をリセット
  currentAngle = 0;
  currentPitch = 0;
  // 複数回ゴール＆UFOの初期化
  goalsNeeded = stage.goalsNeeded || 1;
  goalCount = 0;
  prevRoute = [];
  for (const u of ufos) scene.remove(u.mesh);
  ufos = [];
  for (const def of stage.planets) {
    const group = makePlanet(def.r);
    group.position.set(def.x, def.y || 0, def.z);
    scene.add(group);
    planets.push({ group, gm: def.gm, r: def.r, move: def.move,
                   baseX: def.x, baseY: def.y || 0, baseZ: def.z });
  }

  goal.position.set(stage.goal.x, stage.goal.y || 0, stage.goal.z);
  START_POS.set(stage.start.x, stage.start.y || 0, stage.start.z);
  START_BASE.copy(START_POS);          // 動く発射位置の基準
  startMove = stage.startMove || null; // 発射位置が左右などに動くか
  // ゴールの高さを示す地面への縦線
  goalDrop.geometry.setFromPoints([
    goal.position.clone(),
    new THREE.Vector3(goal.position.x, 0, goal.position.z),
  ]);
  goalDrop.visible = (is3D || hasThruster) && goal.position.y > 0.1;

  // チェックポイント（あれば配置。高さ線も）
  hasCheckpoint = !!stage.checkpoint;
  if (hasCheckpoint) {
    checkpoint.position.set(stage.checkpoint.x, stage.checkpoint.y || 0, stage.checkpoint.z);
    CHECK_BASE.copy(checkpoint.position);          // 動く中間地点の基準
    checkpointMove = stage.checkpointMove || null; // 中間地点が左右などに動くか
    checkpoint.rotation.set(0, 0, 0);
    checkpoint.visible = true;
    checkpointDrop.geometry.setFromPoints([
      checkpoint.position.clone(),
      new THREE.Vector3(checkpoint.position.x, 0, checkpoint.position.z),
    ]);
    checkpointDrop.visible = is3D && checkpoint.position.y > 0.1;
  } else {
    checkpoint.visible = false;
    checkpointDrop.visible = false;
    checkpointMove = null;
  }
  frameStage(stage);

  currentStage = index;
  stageNum.textContent = "ステージ " + (index + 1); // 右上の番号表示
  resetToSetup();
}

// ゴールの見た目：チェックポイント未通過はロック(灰)、通過で緑に
function setGoalLocked(locked) {
  if (locked) {
    goal.material.color.set(0x7a8699);
    goal.material.emissive.set(0x242a33);
  } else {
    goal.material.color.set(0x66ff88);
    goal.material.emissive.set(0x229955);
  }
}

// =============================================================
// 画面の操作パネルとつなぐ
// =============================================================
const setupUi = document.getElementById("setupUi");
const flightUi = document.getElementById("flightUi");
const resultUi = document.getElementById("resultUi");
const resultEl = document.getElementById("result");
const stageBar = document.getElementById("stageBar");
const stageNum = document.getElementById("stageNum");
const rideBtn = document.getElementById("rideBtn");
const thrustBtn = document.getElementById("thrustBtn");
const posCtrl = document.getElementById("posCtrl");
const aimCtrl = document.getElementById("aimCtrl");
const angleReadout = document.getElementById("angleReadout");
const pitchRow = document.getElementById("pitchRow");
const pitchReadout = document.getElementById("pitchReadout");
const nextBtn = document.getElementById("nextBtn");
const contBtn = document.getElementById("contBtn");
const retryBtn = document.getElementById("retryBtn");

// 画面上部にステージ選択ボタンを並べる。タップでそのステージへジャンプ。
function buildStageBar() {
  stageBar.innerHTML = "";
  STAGES.forEach((s, i) => {
    const b = document.createElement("button");
    b.textContent = i + 1;                 // 番号だけ（コンパクト）
    b.title = s.name;                       // ホバーでステージ名
    if (i === currentStage) b.classList.add("active");
    b.addEventListener("click", () => loadStage(i));
    stageBar.appendChild(b);
  });
  stageBar.classList.remove("hidden");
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
  // チェックポイントを未通過に戻す（通過済みで消えていたら出し直す）
  checkpointPassed = false;
  checkpoint.visible = hasCheckpoint;
  checkpointDrop.visible = hasCheckpoint && is3D && checkpoint.position.y > 0.1;
  setGoalLocked(hasCheckpoint); // チェックポイントがあるステージはゴールをロック表示
  routePoints.length = 0;       // 今回のルート記録をリセット
  setupUfos();                  // 2回目以降なら前回ルートにUFOを配置
  clearTrail();
  setupUi.classList.remove("hidden");
  flightUi.classList.add("hidden");
  resultUi.classList.add("hidden");
  resultEl.classList.add("hidden");
  aimLine.visible = true;
  aimCtrl.classList.remove("hidden");
  pitchRow.classList.toggle("hidden", !is3D); // 上下角は3Dステージだけ
  posCtrl.classList.toggle("hidden", !fineAim); // 発射位置の微調整パネル
  thrustBtn.classList.add("hidden");            // スラスターは飛行中だけ
  thrusterUsed = false;                         // スラスターを使える状態に戻す
  // カメラを全体表示に戻す（乗車＝TPSから戻ってきたときのため）
  cameraMode = "overview";
  rideBtn.textContent = "乗車する";
  frameStage(STAGES[currentStage]);
  buildStageBar();
  updateAim();
  updateAimCtrlPos();
}

// 結果（クリア or 失敗）になったら下のボタンを出す
function showResultUi(won) {
  cameraMode = "overview"; frameStage(STAGES[currentStage]); // TPSから全体表示へ戻す
  setupUi.classList.add("hidden");
  stageBar.classList.add("hidden");
  flightUi.classList.add("hidden");
  posCtrl.classList.add("hidden");
  thrustBtn.classList.add("hidden");
  resultUi.classList.remove("hidden");
  aimCtrl.classList.add("hidden");
  contBtn.classList.add("hidden");
  retryBtn.classList.remove("hidden");
  const hasNext = won && currentStage + 1 < STAGES.length;
  nextBtn.classList.toggle("hidden", !hasNext);
}

// 途中のゴール（まだ規定回数に達していない）：つづけて発射だけ出す
function showRoundClear() {
  cameraMode = "overview"; frameStage(STAGES[currentStage]); // TPSから全体表示へ戻す
  setupUi.classList.add("hidden");
  stageBar.classList.add("hidden");
  flightUi.classList.add("hidden");
  posCtrl.classList.add("hidden");
  thrustBtn.classList.add("hidden");
  resultUi.classList.remove("hidden");
  aimCtrl.classList.add("hidden");
  contBtn.classList.remove("hidden");
  nextBtn.classList.add("hidden");
  retryBtn.classList.add("hidden");
}

// --- ボタンの動作 ---
document.getElementById("leftBtn").addEventListener("click", () => {
  currentAngle = Math.max(-ANGLE_MAX, currentAngle - angleStep);
  updateAim();
});
document.getElementById("rightBtn").addEventListener("click", () => {
  currentAngle = Math.min(ANGLE_MAX, currentAngle + angleStep);
  updateAim();
});
document.getElementById("upBtn").addEventListener("click", () => {
  currentPitch = Math.min(PITCH_MAX, currentPitch + pitchStep);
  updateAim();
});
document.getElementById("downBtn").addEventListener("click", () => {
  currentPitch = Math.max(PITCH_MIN, currentPitch - pitchStep);
  updateAim();
});

// 発射位置の微調整（細かく調整ステージのみ表示）。発射前だけ効く
function nudgeStart(dx, dz) {
  if (state !== "setup") return;
  START_POS.x += dx;
  START_POS.z += dz;
  rocket.position.copy(START_POS);
  updateAim();
  updateAimCtrlPos();
}
document.getElementById("posLeft").addEventListener("click", () => nudgeStart(-POS_STEP, 0));
document.getElementById("posRight").addEventListener("click", () => nudgeStart(POS_STEP, 0));
document.getElementById("posFwd").addEventListener("click", () => nudgeStart(0, -POS_STEP)); // 前（奥）へ
document.getElementById("posBack").addEventListener("click", () => nudgeStart(0, POS_STEP));  // 後ろ（手前）へ

// 乗車中に一度だけ：上向きスラスター点火
thrustBtn.addEventListener("click", () => {
  if (state !== "flight" || !hasThruster || thrusterUsed) return;
  velocity.y += thrusterPower; // 上向きの力が一度だけ加わる
  thrusterUsed = true;
  thrustBtn.classList.add("hidden");
});

document.getElementById("launchBtn").addEventListener("click", () => {
  launchDir = aimDir();
  burning = true;
  state = "flight";
  setupUi.classList.add("hidden");
  stageBar.classList.add("hidden");
  posCtrl.classList.add("hidden"); // 発射位置の微調整は発射前だけ
  flightUi.classList.remove("hidden");
  aimLine.visible = false;
  aimCtrl.classList.add("hidden");
});

document.getElementById("cutBtn").addEventListener("click", () => {
  burning = false;
  flame.visible = false;
});

// 乗車する／おりる：ロケット後方からのTPS視点と、全体表示を切り替える
rideBtn.addEventListener("click", () => {
  if (cameraMode === "tps") {
    cameraMode = "overview";
    rideBtn.textContent = "乗車する";
    frameStage(STAGES[currentStage]); // 全体表示へ戻す
  } else {
    cameraMode = "tps";
    rideBtn.textContent = "おりる";
  }
});

document.getElementById("resetBtn").addEventListener("click", resetToSetup);
retryBtn.addEventListener("click", resetToSetup);
contBtn.addEventListener("click", resetToSetup); // つづけて発射（同じステージの次のラウンド）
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

  // 動く惑星があれば動かす（基準位置 base からの往復。phase で位相をずらせる）
  for (const p of planets) {
    if (p.move) {
      const off = p.move.amp * Math.sin(t * p.move.speed + (p.move.phase || 0));
      if (p.move.axis === "x") p.group.position.x = p.baseX + off;
      else if (p.move.axis === "y") p.group.position.y = p.baseY + off;
      else p.group.position.z = p.baseZ + off;
    }
  }

  // 演出
  goal.rotation.z += 0.01;
  stars.rotation.y += 0.0003;
  if (checkpoint.visible) {
    checkpoint.rotation.x += 0.03; // チェックポイントは上下方向に回転
    // 中間地点が往復するステージ：左右などに動かし、ゴールへの一直線上を横切らせる
    if (checkpointMove) {
      const off = checkpointMove.amp * Math.sin(t * checkpointMove.speed + (checkpointMove.phase || 0));
      if (checkpointMove.axis === "y") checkpoint.position.y = CHECK_BASE.y + off;
      else if (checkpointMove.axis === "z") checkpoint.position.z = CHECK_BASE.z + off;
      else checkpoint.position.x = CHECK_BASE.x + off;
      // 高さを示す縦線も追従
      checkpointDrop.geometry.setFromPoints([
        checkpoint.position.clone(),
        new THREE.Vector3(checkpoint.position.x, 0, checkpoint.position.z),
      ]);
    }
  }

  // UFOは前回ルート上のアンカーの周りを飛び回る
  for (const u of ufos) {
    const a = u.anchor;
    u.mesh.position.set(
      a.x + Math.cos(t * 1.5 + u.phase) * 1.4,
      a.y + Math.sin(t * 2.2 + u.phase) * 1.1,
      a.z + Math.sin(t * 1.5 + u.phase) * 1.4
    );
    u.mesh.rotation.y += 0.06;
  }

  // 発射前：発射位置が動くステージはロケット(＝発射位置)を往復させ、
  //         ‹ › ボタンと照準の線もロケットに合わせ続ける
  if (state === "setup") {
    if (startMove) {
      const off = startMove.amp * Math.sin(t * startMove.speed + (startMove.phase || 0));
      if (startMove.axis === "y") START_POS.y = START_BASE.y + off;
      else if (startMove.axis === "z") START_POS.z = START_BASE.z + off;
      else START_POS.x = START_BASE.x + off;
      rocket.position.copy(START_POS);
      updateAim(); // 向きと緑の線をロケットに追従
    }
    updateAimCtrlPos();
  }

  if (state === "flight") {
    // 乗車中（TPS）かつ未使用なら、上向きスラスターのボタンを出す
    thrustBtn.classList.toggle("hidden",
      !(hasThruster && !thrusterUsed && cameraMode === "tps"));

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
    // 機首を実際の進行方向へ向ける（乗車＝TPS視点でも自然に見える）
    if (velocity.lengthSq() > 0.01) {
      rocket.quaternion.setFromUnitVectors(FORWARD, velocity.clone().normalize());
    }

    // (4) 軌跡を描く
    pushTrail(rocket.position);
    routePoints.push(rocket.position.clone()); // 次回のUFO配置用にルートを記録

    // (4.5) チェックポイント通過判定（通ったらゴールのロックが解ける）
    if (hasCheckpoint && !checkpointPassed &&
        rocket.position.distanceTo(checkpoint.position) < CHECK_R) {
      checkpointPassed = true;
      checkpoint.visible = false;
      checkpointDrop.visible = false;
      setGoalLocked(false); // ゴールが緑になって入れるようになる
    }

    // (5) 判定：ゴール → 場外 → 墜落(惑星) → UFO衝突
    //     チェックポイントがあるステージは、通過済みでないとゴールにならない。
    if (rocket.position.distanceTo(goal.position) < GOAL_R && (!hasCheckpoint || checkpointPassed)) {
      burning = false; flame.visible = false;
      prevRoute = routePoints.slice(); // このラウンドのルートを次回UFO用に保存
      goalCount++;
      if (goalCount >= goalsNeeded) {
        state = "goal"; // ステージクリア
        if (currentStage + 1 < STAGES.length) unlockStage(currentStage + 1);
        showResultUi(true);
      } else {
        state = "roundclear"; // まだ途中（つづけて発射）
        showRoundClear();
      }
    } else if (rocket.position.length() > LOST_R) {
      state = "lost"; burning = false; flame.visible = false;
      showResultUi(false);
    } else {
      let crashed = false;
      for (const p of planets) {
        if (rocket.position.distanceTo(p.group.position) < p.r + 0.3) {
          state = "captured"; crashed = true; break;
        }
      }
      if (!crashed) {
        for (const u of ufos) {
          if (rocket.position.distanceTo(u.mesh.position) < UFO_R) {
            state = "ufo"; crashed = true; break;
          }
        }
      }
      if (crashed) {
        burning = false; flame.visible = false; rocket.visible = false;
        showResultUi(false);
      }
    }
  }

  // 結果を画面中央に大きく表示
  if (state === "goal") {
    resultEl.textContent = goalsNeeded > 1 ? `🎉 クリア！(${goalCount}/${goalsNeeded})` : "🎉 ゴール！";
    resultEl.style.color = "#66ff99"; resultEl.classList.remove("hidden");
  } else if (state === "roundclear") {
    resultEl.textContent = `✅ ゴール！(${goalCount}/${goalsNeeded})`;
    resultEl.style.color = "#66ff99"; resultEl.classList.remove("hidden");
  } else if (state === "captured") {
    resultEl.textContent = "💥 墜落…"; resultEl.style.color = "#ff6a6a"; resultEl.classList.remove("hidden");
  } else if (state === "ufo") {
    resultEl.textContent = "🛸 UFOに衝突…"; resultEl.style.color = "#ff6a6a"; resultEl.classList.remove("hidden");
  } else if (state === "lost") {
    resultEl.textContent = "😵 見失った…"; resultEl.style.color = "#9fb0d8"; resultEl.classList.remove("hidden");
  } else {
    resultEl.classList.add("hidden");
  }

  // 乗車中(TPS)：飛行中はロケットの少し後ろ・上からカメラが追う
  if (cameraMode === "tps" && state === "flight") {
    const fwd = velocity.lengthSq() > 0.01 ? velocity.clone().normalize() : launchDir.clone();
    const desired = rocket.position.clone()
      .addScaledVector(fwd, -6)                 // ロケットの後ろ
      .add(new THREE.Vector3(0, 2.2, 0));       // 少し上
    camera.position.lerp(desired, 0.15);        // なめらかに追従
    camera.lookAt(rocket.position.clone().addScaledVector(fwd, 5)); // 進行方向の先を見る
  }

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

loadStage(0); // 最初はステージ1
animate();

// デバッグ用：コンソールで __go(7) などで任意のステージへ（1=index0）
window.__go = loadStage;

// --- リサイズ対応 -------------------------------------------
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
