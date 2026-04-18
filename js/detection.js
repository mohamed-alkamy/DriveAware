'use strict';

const LEFT_EYE = [33, 160, 158, 133, 153, 144];
const RIGHT_EYE = [362, 385, 387, 263, 373, 380];
const MOUTH = [61, 291, 39, 181, 0, 17, 269, 405];

let EAR_THRESH = 0.20, MAR_THRESH = 0.55;
let FATIGUE_FRAMES = 15, SEVERE_FRAMES = 45;
const EAR_MAX = 0.40, MAR_MAX = 1.00, SMOOTH_N = 5, SPARK_N = 80, CHART_N = 300;

const earRawBuf = [], marRawBuf = [];
const earSeries = [], marSeries = [], earChartSeries = [];
let frameCount = 0, eyeClosedFrames = 0, mouthOpenFrames = 0;

const STATE = { NONE: 'NONE', ALERT: 'ALERT', FATIGUE: 'LOW FATIGUE', SEVERE: 'SEVERE DROWSINESS' };
let currentState = STATE.NONE, faceDetected = false;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function rollingAvg(buf, val, n) {
  buf.push(val);
  if (buf.length > n) buf.shift();
  return buf.reduce((s, v) => s + v, 0) / buf.length;
}

function computeEAR(lm, idx) {
  const [p1, p2, p3, p4, p5, p6] = idx.map(i => lm[i]);
  const h = dist(p1, p4);
  if (h < 1e-6) return 0;
  return (dist(p2, p6) + dist(p3, p5)) / (2 * h);
}

function computeMAR(lm, idx) {
  const [p1, p2, p3, p4, p5, p6, p7, p8] = idx.map(i => lm[i]);
  const h = dist(p1, p2);
  if (h < 1e-6) return 0;
  return (dist(p3, p7) + dist(p4, p8) + dist(p5, p6)) / (3 * h);
}

function classifyState(eyesClosed, mouthOpen) {
  eyesClosed ? eyeClosedFrames++ : (eyeClosedFrames = 0);
  mouthOpen ? mouthOpenFrames++ : (mouthOpenFrames = 0);
  if (eyeClosedFrames >= SEVERE_FRAMES) return STATE.SEVERE;
  if (eyeClosedFrames >= FATIGUE_FRAMES || mouthOpenFrames >= FATIGUE_FRAMES) return STATE.FATIGUE;
  return STATE.ALERT;
}

let calibrating = false;
const calibBuf = [];
let calibPersonalMean = null;
let calibPersonalStddev = null;

let faceMesh = null, camera = null;

function initCamera() {
  const videoEl = document.getElementById('video');

  faceMesh = new FaceMesh({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${f}` });
  faceMesh.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
  faceMesh.onResults(onResults);

  camera = new Camera(videoEl, {
    onFrame: async () => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        const activeCanvas = document.getElementById(calibrating ? 'calibCanvas' : 'output');
        activeCanvas.width = videoEl.videoWidth;
        activeCanvas.height = videoEl.videoHeight;
        try { await faceMesh.send({ image: videoEl }); } catch (e) { }
      }
    },
    width: 640, height: 480
  });

  camera.start()
    .then(() => {
      if (!calibrating) document.getElementById('statusDot').classList.add('active');
      addLog('Camera started', 'good');
    })
    .catch(err => {
      addLog('Camera error: ' + err.message, 'severe');
      if (!calibrating) document.getElementById('bannerText').textContent = 'CAM ERROR';
    });
}

function onResults(results) {
  frameCount++;
  const canvas = document.getElementById(calibrating ? 'calibCanvas' : 'output');
  const ctx = canvas.getContext('2d');

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  try { ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height); } catch (e) { ctx.restore(); return; }

  const noFaceEl = document.getElementById('noFaceOverlay');

  if (results.multiFaceLandmarks && results.multiFaceLandmarks.length > 0) {
    const lm = results.multiFaceLandmarks[0];

    if (!faceDetected) {
      faceDetected = true;
      if (!calibrating) {
        noFaceEl.classList.add('hidden');
        addLog('Face detected', 'good');
      }
    }

    try {
      drawConnectors(ctx, lm, FACEMESH_TESSELATION, { color: 'rgba(0,229,255,0.055)', lineWidth: 0.5 });
      drawConnectors(ctx, lm, FACEMESH_RIGHT_EYE, { color: 'rgba(0,229,255,0.5)', lineWidth: 1.2 });
      drawConnectors(ctx, lm, FACEMESH_LEFT_EYE, { color: 'rgba(0,229,255,0.5)', lineWidth: 1.2 });
      drawConnectors(ctx, lm, FACEMESH_LIPS, { color: 'rgba(255,107,53,0.5)', lineWidth: 1.2 });
    } catch (e) { }

    [[LEFT_EYE, 'rgba(0,229,255,0.9)'], [RIGHT_EYE, 'rgba(0,229,255,0.9)'], [MOUTH, 'rgba(255,107,53,0.9)']].forEach(([idx, c]) => {
      idx.forEach(i => {
        if (!lm[i]) return;
        const p = lm[i];
        ctx.beginPath(); ctx.arc(p.x * canvas.width, p.y * canvas.height, 2.8, 0, 2 * Math.PI);
        ctx.fillStyle = c; ctx.fill();
      });
    });

    const earRaw = (computeEAR(lm, LEFT_EYE) + computeEAR(lm, RIGHT_EYE)) / 2;
    const marRaw = computeMAR(lm, MOUTH);
    const ear = rollingAvg(earRawBuf, earRaw, SMOOTH_N);
    const mar = rollingAvg(marRawBuf, marRaw, SMOOTH_N);

    if (calibrating) {
      calibBuf.push(earRaw);
      onCalibFrame(earRaw, ear);
      ctx.restore();
      return;
    }

    earSeries.push(ear); if (earSeries.length > SPARK_N) earSeries.shift();
    marSeries.push(mar); if (marSeries.length > SPARK_N) marSeries.shift();
    earChartSeries.push(ear); if (earChartSeries.length > CHART_N) earChartSeries.shift();

    const eyesClosed = ear < EAR_THRESH, mouthOpen = mar > MAR_THRESH;
    const state = classifyState(eyesClosed, mouthOpen);
    applyState(state, !eyesClosed);

    const eyeArcCtx = document.getElementById('eyeArc').getContext('2d');
    const mouthArcCtx = document.getElementById('mouthArc').getContext('2d');
    const eyeColor = eyeClosedFrames === 0 ? '#39ff14' : eyeClosedFrames < FATIGUE_FRAMES ? '#ffc107' : '#ff2d2d';
    drawArc(eyeArcCtx, eyeClosedFrames, SEVERE_FRAMES, eyeColor, 50);
    drawArc(mouthArcCtx, mouthOpenFrames, FATIGUE_FRAMES, mouthOpenFrames < FATIGUE_FRAMES ? '#39ff14' : '#ffc107', 50);

    const earValEl = document.getElementById('earVal');
    const marValEl = document.getElementById('marVal');
    const earBarEl = document.getElementById('earBar');
    const marBarEl = document.getElementById('marBar');
    earValEl.textContent = ear.toFixed(3); marValEl.textContent = mar.toFixed(3);
    earBarEl.style.width = Math.min(ear / EAR_MAX * 100, 100) + '%';
    marBarEl.style.width = Math.min(mar / MAR_MAX * 100, 100) + '%';
    const cls = state === STATE.SEVERE ? 'red' : state === STATE.FATIGUE ? 'amber' : '';
    earValEl.className = 'metric-value' + (eyesClosed && cls ? ' ' + cls : '');
    marValEl.className = 'metric-value' + (mouthOpen && cls ? ' ' + cls : '');
    earBarEl.className = 'bar-fill' + (eyesClosed && cls ? ' ' + cls : '');
    marBarEl.className = 'bar-fill' + (mouthOpen && cls ? ' ' + cls : '');

    const eyeCounterEl = document.getElementById('eyeCounterVal');
    eyeCounterEl.textContent = eyeClosedFrames;
    eyeCounterEl.className = 'counter-val' + (eyeClosedFrames >= SEVERE_FRAMES ? ' severe' : eyeClosedFrames >= FATIGUE_FRAMES ? ' fatigue' : '');
    document.getElementById('bannerFrames').textContent = eyeClosedFrames > 0 ? `EYE: ${eyeClosedFrames}fr` : '';

    const earSparkCtx = document.getElementById('earSpark').getContext('2d');
    const marSparkCtx = document.getElementById('marSpark').getContext('2d');
    drawSparkline(earSparkCtx, earSeries, EAR_THRESH, EAR_MAX, 'rgb(0,229,255)');
    drawSparkline(marSparkCtx, marSeries, MAR_THRESH, MAR_MAX, 'rgb(255,107,53)');
    drawEARChart();

    const sc = state === STATE.SEVERE ? '#ff2d2d' : state === STATE.FATIGUE ? '#ffc107' : '#39ff14';
    ctx.font = '12px "Share Tech Mono",monospace';
    ctx.fillStyle = eyesClosed ? sc : '#00e5ff'; ctx.fillText(`EAR: ${ear.toFixed(3)}`, 8, canvas.height - 26);
    ctx.fillStyle = mouthOpen ? sc : '#00e5ff'; ctx.fillText(`MAR: ${mar.toFixed(3)}`, 8, canvas.height - 9);

  } else {
    if (faceDetected) {
      faceDetected = false;
      if (!calibrating) {
        noFaceEl.classList.remove('hidden');
        addLog('Face lost', 'warn');
      }
      eyeClosedFrames = 0; mouthOpenFrames = 0;
    }
    if (!calibrating) {
      earChartSeries.push(0); if (earChartSeries.length > CHART_N) earChartSeries.shift();
      document.getElementById('earVal').textContent = '-';
      document.getElementById('marVal').textContent = '-';
      document.getElementById('earBar').style.width = '0%';
      document.getElementById('marBar').style.width = '0%';
      document.getElementById('stateBadge').textContent = 'NO FACE';
      document.getElementById('stateBadge').className = 'state-badge';
      document.getElementById('bannerText').textContent = 'NO FACE';
      document.getElementById('bannerFrames').textContent = '';
      const eyeArcCtx = document.getElementById('eyeArc').getContext('2d');
      const mouthArcCtx = document.getElementById('mouthArc').getContext('2d');
      drawArc(eyeArcCtx, 0, SEVERE_FRAMES, '#4a5568', 50);
      drawArc(mouthArcCtx, 0, FATIGUE_FRAMES, '#4a5568', 50);
      drawEARChart();
    } else {
      onCalibFrame(null, null);
    }
  }
  ctx.restore();
}