'use strict';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => console.log('[SW] Registered:', reg.scope))
      .catch(err => console.warn('[SW] Registration failed:', err));
  });
}

let deferredPrompt = null;
const installBanner = document.getElementById('installBanner');
const installBtn = document.getElementById('installBtn');
const installDismiss = document.getElementById('installDismiss');

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredPrompt = e;
  installBanner.classList.add('show');
});

installBtn && installBtn.addEventListener('click', () => {
  installBanner.classList.remove('show');
  if (deferredPrompt) {
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(() => { deferredPrompt = null; });
  }
});

installDismiss && installDismiss.addEventListener('click', () => {
  installBanner.classList.remove('show');
});

window.addEventListener('appinstalled', () => {
  installBanner.classList.remove('show');
  deferredPrompt = null;
  addLog('App installed as PWA', 'good');
});

const offlineBadge = document.getElementById('offlineBadge');
window.addEventListener('online', () => offlineBadge && offlineBadge.classList.remove('show'));
window.addEventListener('offline', () => offlineBadge && offlineBadge.classList.add('show'));
if (!navigator.onLine) offlineBadge && offlineBadge.classList.add('show');

let cameraStarted = false;

function startApp() {
  document.getElementById('welcomeScreen').style.display = 'none';
  if (!cameraStarted) {
    cameraStarted = true;
    initCamera();
  }
  startCalibration();
}
window.startApp = startApp;

const CALIB_DURATION_MS = 30000;
let calibTimer = null;
let calibStartedAt = null;
let calibTickInterval = null;

function startCalibration() {
  document.getElementById('calibrationScreen').classList.add('visible');
  calibBuf.length = 0;
  calibrating = true;

  document.getElementById('calibCountdown').textContent = '30';
  document.getElementById('calibProgress').style.width = '0%';
  document.getElementById('calibLiveEAR').textContent = '-';
  document.getElementById('calibSamples').textContent = calibBuf.length;
  document.getElementById('calibNoFace').style.display = 'none';
  document.getElementById('calibResult').style.display = 'none';
  document.getElementById('calibInstructions').style.display = 'block';

  calibStartedAt = Date.now();

  calibTickInterval = setInterval(() => {
    const elapsed = Date.now() - calibStartedAt;
    const remaining = Math.max(0, CALIB_DURATION_MS - elapsed);
    const pct = (elapsed / CALIB_DURATION_MS) * 100;

    document.getElementById('calibCountdown').textContent = Math.ceil(remaining / 1000);
    document.getElementById('calibProgress').style.width = Math.min(pct, 100) + '%';
    document.getElementById('calibSamples').textContent = calibBuf.length;

    if (elapsed >= CALIB_DURATION_MS) {
      clearInterval(calibTickInterval);
      calibTickInterval = null;
      finishCalibration();
    }
  }, 100);
}

function onCalibFrame(rawEAR, smoothedEAR) {
  if (rawEAR === null) {
    document.getElementById('calibNoFace').style.display = 'block';
    document.getElementById('calibLiveEAR').textContent = '-';
    return;
  }
  document.getElementById('calibNoFace').style.display = 'none';
  document.getElementById('calibLiveEAR').textContent = smoothedEAR !== null ? smoothedEAR.toFixed(3) : rawEAR.toFixed(3);
}

function finishCalibration() {
  calibrating = false;

  if (calibBuf.length < 30) {
    addLog(`Calibration: insufficient samples (${calibBuf.length}), using default threshold`, 'warn');
    showCalibResult(EAR_THRESH, null, null, true);
    return;
  }

  const n = calibBuf.length;
  const mean = calibBuf.reduce((s, v) => s + v, 0) / n;
  const std = Math.sqrt(calibBuf.reduce((s, v) => s + (v - mean) ** 2, 0) / n);

  calibPersonalMean = mean;
  calibPersonalStddev = std;

  const computed = mean - 2 * std;
  const clamped = Math.max(0.10, Math.min(0.28, computed));
  EAR_THRESH = parseFloat(clamped.toFixed(3));

  const sl = document.getElementById('earThreshSlider');
  const dp = document.getElementById('earThreshVal');
  if (sl) sl.value = EAR_THRESH;
  if (dp) dp.textContent = EAR_THRESH.toFixed(2);
  rebuildMarkers();

  addLog(`Calibration complete - personal EAR: μ=${mean.toFixed(3)} σ=${std.toFixed(3)} → threshold=${EAR_THRESH}`, 'good');
  showCalibResult(EAR_THRESH, mean, std, false);
}

function showCalibResult(threshold, mean, std, fallback) {
  document.getElementById('calibInstructions').style.display = 'none';
  document.getElementById('calibCountdown').textContent = '✓';

  const resultEl = document.getElementById('calibResult');
  resultEl.style.display = 'block';

  document.getElementById('calibResThreshold').textContent = threshold.toFixed(3);
  document.getElementById('calibResMean').textContent = mean !== null ? mean.toFixed(3) : 'N/A';
  document.getElementById('calibResStd').textContent = std !== null ? std.toFixed(3) : 'N/A';
  document.getElementById('calibResSamples').textContent = calibBuf.length;
  document.getElementById('calibResFallback').style.display = fallback ? 'block' : 'none';
}

function launchMonitor() {
  document.getElementById('calibrationScreen').classList.remove('visible');
  document.getElementById('appShell').classList.add('visible');
  document.getElementById('statusDot').classList.add('active');
  setMode('conversation');
  startMicListening();
  addLog('Monitoring started', 'good');
}
window.launchMonitor = launchMonitor;

function openSettings() { document.getElementById('settingsPanel').classList.add('open'); }
function closeSettings() { document.getElementById('settingsPanel').classList.remove('open'); }
window.openSettings = openSettings;
window.closeSettings = closeSettings;

const toggleAlertSound = document.getElementById('toggleAlertSound');
const toggleTtsSound = document.getElementById('toggleTtsSound');

if (toggleAlertSound) {
  toggleAlertSound.addEventListener('change', () => {
    alertSoundEnabled = toggleAlertSound.checked;
    addLog(`Alarm sound ${alertSoundEnabled ? 'enabled' : 'disabled'}`, 'iv');
  });
}

if (toggleTtsSound) {
  toggleTtsSound.addEventListener('change', () => {
    ttsSoundEnabled = toggleTtsSound.checked;
    addLog(`TTS voice ${ttsSoundEnabled ? 'enabled' : 'disabled'}`, 'iv');
  });
}

let currentMode = 'conversation';

function setMode(mode) {
  currentMode = mode;
  document.getElementById('btnAlarmMode').className = 'mode-btn' + (mode === 'alarm' ? ' active-alarm' : '');
  document.getElementById('btnConvMode').className = 'mode-btn' + (mode === 'conversation' ? ' active-conv' : '');

  const headerModePill = document.getElementById('headerModePill');
  const currentModeLbl = document.getElementById('currentModeLabel');
  const modeDesc = document.getElementById('modeDesc');

  headerModePill.textContent = mode === 'alarm' ? 'ALARM ONLY MODE' : 'CONVERSATION MODE';
  headerModePill.className = 'header-mode-pill ' + (mode === 'alarm' ? 'alarm' : 'conv');
  currentModeLbl.textContent = mode === 'alarm' ? 'ALARM ONLY' : 'CONVERSATION';
  modeDesc.textContent = mode === 'alarm'
    ? 'Alarm sounds for both Low Fatigue and Severe Drowsiness'
    : 'Cognitive questions for Low Fatigue · Alarm for Severe Drowsiness';

  interventionFired = false; activeIntervention = null; currentEntry = null;
  document.getElementById('ivAlarmRow').className = 'iv-row';
  document.getElementById('ivTtsRow').className = 'iv-row';
  document.getElementById('ivAlarmBadge').textContent = 'ARMED';
  document.getElementById('ivTtsBadge').textContent = 'ARMED';
  addLog(`Mode → ${mode === 'alarm' ? 'ALARM ONLY' : 'CONVERSATION'}`, 'iv');
}
window.setMode = setMode;

const earTrack = document.getElementById('earBarTrack');
const marTrack = document.getElementById('marBarTrack');

function setMarker(track, pct, maxVal) {
  if (!track) return;
  let m = track.querySelector('.threshold-marker'), l = track.querySelector('.threshold-label');
  if (!m) {
    m = document.createElement('div'); m.className = 'threshold-marker'; track.appendChild(m);
    l = document.createElement('div'); l.className = 'threshold-label'; track.appendChild(l);
  }
  m.style.left = pct + '%'; l.style.left = pct + '%'; l.textContent = (pct / 100 * maxVal).toFixed(2);
}

function rebuildMarkers() {
  setMarker(earTrack, (EAR_THRESH / EAR_MAX) * 100, EAR_MAX);
  setMarker(marTrack, (MAR_THRESH / MAR_MAX) * 100, MAR_MAX);
}

function bindSlider(id, dispId, setter, extraId) {
  const sl = document.getElementById(id), dp = document.getElementById(dispId);
  if (!sl || !dp) return;
  sl.addEventListener('input', () => {
    const v = parseFloat(sl.value); dp.textContent = v; setter(v);
    if (extraId) { const el = document.getElementById(extraId); if (el) el.textContent = v; }
    rebuildMarkers();
  });
}

function bindSettingsSlider(id, dispId, setter) {
  const sl = document.getElementById(id), dp = document.getElementById(dispId);
  if (!sl || !dp) return;
  sl.addEventListener('input', () => {
    const v = parseFloat(sl.value); dp.textContent = v; setter(v);
    const mainSlider = document.getElementById(id.replace('S_', ''));
    if (mainSlider) {
      mainSlider.value = v;
      const mainDisp = document.getElementById(dispId.replace('S_', ''));
      if (mainDisp) mainDisp.textContent = v;
    }
    rebuildMarkers();
  });
}

bindSlider('earThreshSlider', 'earThreshVal', v => EAR_THRESH = v);
bindSlider('marThreshSlider', 'marThreshVal', v => MAR_THRESH = v);
bindSlider('fatigueSlider', 'fatigueVal', v => FATIGUE_FRAMES = v, 'fatigueDisplay');
bindSlider('severeSlider', 'severeVal', v => SEVERE_FRAMES = v, 'severeDisplay');
bindSlider('cooldownSlider', 'cooldownVal', v => COOLDOWN_SEC = v);
bindSlider('responseSlider', 'responseVal', v => RESPONSE_SEC = v);

rebuildMarkers();

function applyState(state, earAbove) {
  if (currentMode === 'alarm') {
    if ((state === STATE.FATIGUE || state === STATE.SEVERE) && !interventionFired && !isInCooldown()) triggerIntervention('alarm');
  } else {
    if (state === STATE.SEVERE && !interventionFired && !isInCooldown()) triggerIntervention('alarm');
    if (state === STATE.FATIGUE && !interventionFired && !isInCooldown()) triggerIntervention('tts');
  }
  if (state === STATE.ALERT && interventionFired) resetIntervention();
  if (responseWindowActive) checkResponseInWindow(earAbove);
  updateIvBadges();
  if (state === currentState) return;
  currentState = state;

  const typeMap = { [STATE.ALERT]: 'good', [STATE.FATIGUE]: 'warn', [STATE.SEVERE]: 'severe' };
  addLog(`State → ${state}`, typeMap[state] || '');

  const videoWrap = document.getElementById('videoWrap');
  const stateBanner = document.getElementById('stateBanner');
  const stateBadge = document.getElementById('stateBadge');
  const bannerText = document.getElementById('bannerText');

  videoWrap.className = 'video-wrap'; stateBanner.className = 'state-banner'; stateBadge.className = 'state-badge';
  if (state === STATE.ALERT) { videoWrap.classList.add('state-alert'); stateBanner.classList.add('state-alert'); stateBadge.classList.add('state-alert'); }
  if (state === STATE.FATIGUE) { videoWrap.classList.add('state-fatigue'); stateBanner.classList.add('state-fatigue'); stateBadge.classList.add('state-fatigue'); }
  if (state === STATE.SEVERE) { videoWrap.classList.add('state-severe'); stateBanner.classList.add('state-severe'); stateBadge.classList.add('state-severe'); }
  bannerText.textContent = state;
  stateBadge.textContent = state;
}

function drawArc(actx, value, max, color, size = 50) {
  const cx = size / 2, cy = size / 2, r = size / 2 - 5;
  actx.clearRect(0, 0, size, size);
  actx.beginPath(); actx.arc(cx, cy, r, 0, 2 * Math.PI);
  actx.strokeStyle = '#1e2530'; actx.lineWidth = 4; actx.stroke();
  actx.beginPath(); actx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.min(value / max, 1) * 2 * Math.PI);
  actx.strokeStyle = color; actx.lineWidth = 4; actx.lineCap = 'round'; actx.stroke();
  actx.fillStyle = color; actx.font = `bold 11px "Share Tech Mono",monospace`;
  actx.textAlign = 'center'; actx.textBaseline = 'middle'; actx.fillText(value, cx, cy);
}

function drawSparkline(sCtx, series, threshold, maxVal, color) {
  const W = sCtx.canvas.offsetWidth || 230, H = 28;
  sCtx.canvas.width = W; sCtx.canvas.height = H; sCtx.clearRect(0, 0, W, H);
  if (series.length < 2) return;
  const thY = H - (threshold / maxVal) * H;
  sCtx.strokeStyle = 'rgba(255,255,255,0.12)'; sCtx.lineWidth = 1; sCtx.setLineDash([3, 3]);
  sCtx.beginPath(); sCtx.moveTo(0, thY); sCtx.lineTo(W, thY); sCtx.stroke(); sCtx.setLineDash([]);
  sCtx.strokeStyle = color; sCtx.lineWidth = 1.5; sCtx.beginPath();
  series.forEach((v, i) => {
    const x = (i / (SPARK_N - 1)) * W, y = H - Math.min(v / maxVal, 1) * H;
    i === 0 ? sCtx.moveTo(x, y) : sCtx.lineTo(x, y);
  });
  sCtx.stroke();
  sCtx.lineTo(((series.length - 1) / (SPARK_N - 1)) * W, H); sCtx.lineTo(0, H); sCtx.closePath();
  const g = sCtx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, color.replace('rgb(', 'rgba(').replace(')', ',0.18)')); g.addColorStop(1, 'transparent');
  sCtx.fillStyle = g; sCtx.fill();
}

function drawEARChart() {
  const earChartCanvas = document.getElementById('earChart');
  const earChartCtx = earChartCanvas.getContext('2d');
  const W = earChartCanvas.offsetWidth || 580, H = 76;
  earChartCanvas.width = W; earChartCanvas.height = H;
  earChartCtx.clearRect(0, 0, W, H);
  if (earChartSeries.length < 2) return;
  const frameStart = Math.max(0, frameCount - CHART_N);
  [0.1, 0.2, 0.3, 0.4].forEach(v => {
    const y = H - (v / EAR_MAX) * H;
    earChartCtx.strokeStyle = 'rgba(255,255,255,0.04)'; earChartCtx.lineWidth = 1; earChartCtx.setLineDash([]);
    earChartCtx.beginPath(); earChartCtx.moveTo(0, y); earChartCtx.lineTo(W, y); earChartCtx.stroke();
  });
  const thY = H - (EAR_THRESH / EAR_MAX) * H;
  earChartCtx.strokeStyle = 'rgba(255,255,255,0.22)'; earChartCtx.lineWidth = 1; earChartCtx.setLineDash([4, 4]);
  earChartCtx.beginPath(); earChartCtx.moveTo(0, thY); earChartCtx.lineTo(W, thY); earChartCtx.stroke();
  earChartCtx.setLineDash([]);
  chartMarkers.forEach(m => {
    const rel = m.frameIndex - frameStart; if (rel < 0 || rel > CHART_N) return;
    const x = (rel / CHART_N) * W;
    earChartCtx.strokeStyle = m.type === 'alarm' ? 'rgba(255,45,45,0.65)' : 'rgba(255,193,7,0.65)';
    earChartCtx.lineWidth = 1.5; earChartCtx.beginPath(); earChartCtx.moveTo(x, 0); earChartCtx.lineTo(x, H); earChartCtx.stroke();
  });
  earChartCtx.strokeStyle = 'var(--accent)'; earChartCtx.lineWidth = 1.5; earChartCtx.beginPath();
  earChartSeries.forEach((v, i) => {
    const x = (i / (CHART_N - 1)) * W, y = H - Math.min(v / EAR_MAX, 1) * H;
    i === 0 ? earChartCtx.moveTo(x, y) : earChartCtx.lineTo(x, y);
  });
  earChartCtx.stroke();
  const lx = ((earChartSeries.length - 1) / (CHART_N - 1)) * W;
  earChartCtx.lineTo(lx, H); earChartCtx.lineTo(0, H); earChartCtx.closePath();
  const g = earChartCtx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,229,255,0.14)'); g.addColorStop(1, 'transparent');
  earChartCtx.fillStyle = g; earChartCtx.fill();
}

function addLog(msg, type = '') {
  const logEl = document.getElementById('log');
  if (!logEl) return;
  const now = new Date();
  const t = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
  const el = document.createElement('div');
  el.className = 'entry' + (type ? ' ' + type : '');
  el.textContent = `[${t}] ${msg}`;
  logEl.prepend(el);
  while (logEl.children.length > 40) logEl.removeChild(logEl.lastChild);
}

const sessionData = [];
let sessionCounts = { total: 0, responded: 0, noResponse: 0, alarms: 0 };
let reAlertTimes = [], gapTimes = [], lastInterventionAt = null, sessionStartTime = Date.now();

const BANK = {
  math: ["What is 17 plus 26?", "What is 8 times 7?", "What is 144 divided by 12?", "What is 3 squared plus 4 squared?", "What is 50 percent of 80?", "What is 9 times 9 minus 1?", "What is 15 times 4?", "What is 200 divided by 8?"],
  trivia: ["Name a country starting with the letter B.", "What is the capital of France?", "Name any planet in our solar system.", "What colour is a stop sign?", "How many sides does a hexagon have?", "What is the boiling point of water in Celsius?", "Name the largest continent on Earth.", "What is the chemical symbol for gold?"],
  memory: ["What was the last road sign you passed?", "What colour was the last car you saw?", "How many traffic lights have you passed recently?", "Name one thing visible through your windshield right now.", "What street are you currently on?", "How long have you been driving today?", "What is the speed limit on your current road?", "What was the last exit number you saw?"]
};
const CATS = ['math', 'trivia', 'memory'];
const catIdx = { math: 0, trivia: 0, memory: 0 };
let catRot = 0;

function nextQuestion() {
  const cat = CATS[catRot++ % CATS.length];
  const q = BANK[cat][catIdx[cat]++ % BANK[cat].length];
  return { text: q, category: cat };
}

setInterval(() => {
  const e = Math.floor((Date.now() - sessionStartTime) / 1000);
  const el = document.getElementById('sessionDuration');
  if (el) el.textContent = String(Math.floor(e / 60)).padStart(2, '0') + ':' + String(e % 60).padStart(2, '0');
}, 1000);

const chartMarkers = [];

const responseTimes = [];

function linearRegression(arr) {
  const n = arr.length;
  if (n < 2) return { slope: 0, intercept: arr[0] || 0 };
  const meanX = (n - 1) / 2;
  const meanY = arr.reduce((s, v) => s + v, 0) / n;
  let num = 0, den = 0;
  arr.forEach((v, i) => { num += (i - meanX) * (v - meanY); den += (i - meanX) ** 2; });
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;
  return { slope, intercept };
}

function updateTrendDisplay() {
  const trendStatus = document.getElementById('trendStatus');
  const trendSlope = document.getElementById('trendSlope');
  const trendLastRT = document.getElementById('trendLastRT');
  const trendWarn = document.getElementById('trendWarn');
  const trendSparkEl = document.getElementById('trendSpark');
  if (!trendStatus) return;

  if (responseTimes.length < 2) {
    trendStatus.textContent = 'WAITING';
    trendStatus.className = 'trend-status muted';
    trendSlope.textContent = '-';
    trendLastRT.textContent = responseTimes.length === 1 ? responseTimes[0] + ' ms' : '-';
    trendWarn.style.display = 'none';
    const pts = document.getElementById('trendPoints');
    if (pts) pts.textContent = responseTimes.length;
    drawTrendSparkline(trendSparkEl, [], 0);
    return;
  }

  const { slope } = linearRegression(responseTimes);
  const last = responseTimes[responseTimes.length - 1];

  let label, cssClass, warn = false;
  if (slope > 400) {
    label = 'CRITICAL'; cssClass = 'trend-status critical'; warn = true;
  } else if (slope > 150) {
    label = 'DEGRADING'; cssClass = 'trend-status degrading'; warn = true;
  } else if (slope < -150) {
    label = 'IMPROVING'; cssClass = 'trend-status improving';
  } else {
    label = 'STABLE'; cssClass = 'trend-status stable';
  }

  trendStatus.textContent = label;
  trendStatus.className = cssClass;
  trendSlope.textContent = (slope >= 0 ? '+' : '') + Math.round(slope) + ' ms/resp';
  trendLastRT.textContent = last + ' ms';
  trendWarn.style.display = warn ? 'block' : 'none';
  const pts = document.getElementById('trendPoints');
  if (pts) pts.textContent = responseTimes.length;

  drawTrendSparkline(trendSparkEl, responseTimes, slope);

  if (warn) addLog(`⚠ Cognitive trend: ${label} (slope ${Math.round(slope)}ms/resp)`, 'warn');
}

function drawTrendSparkline(canvas, data, slope) {
  if (!canvas) return;
  const W = canvas.offsetWidth || 220, H = 36;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  if (data.length < 2) return;

  const minV = Math.min(...data), maxV = Math.max(...data);
  const range = maxV - minV || 1;
  const pad = 4;

  const color = slope > 400 ? '#ff2d2d' : slope > 150 ? '#ffc107' : slope < -150 ? '#39ff14' : '#00e5ff';
  ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
  data.forEach((v, i) => {
    const x = pad + (i / (data.length - 1)) * (W - pad * 2);
    const y = H - pad - ((v - minV) / range) * (H - pad * 2);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  const { slope: s, intercept } = linearRegression(data);
  const x0 = pad, x1 = W - pad;
  const yAt = i => H - pad - ((s * i + intercept - minV) / range) * (H - pad * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(x0, yAt(0));
  ctx.lineTo(x1, yAt(data.length - 1));
  ctx.stroke(); ctx.setLineDash([]);
}

function recordIntervention(type, question, category) {
  const now = Date.now(), gapSec = lastInterventionAt !== null ? (now - lastInterventionAt) / 1000 : null;
  lastInterventionAt = now;
  if (gapSec !== null) gapTimes.push(gapSec);
  const entry = { id: sessionData.length + 1, time: new Date(), mode: currentMode, type, question: question || null, category: category || null, outcome: null, interventionAt: now, reAlertSec: null, responseMsec: null, gapSec };
  sessionData.push(entry);
  sessionCounts.total++;
  if (type === 'alarm') { sessionCounts.alarms++; entry.outcome = 'alarm'; finalizeEntry(entry); }
  updateSummary(); return entry;
}

function finalizeEntry(entry) {
  if (entry.outcome === 'responded' && entry.reAlertSec !== null) reAlertTimes.push(entry.reAlertSec);
  if (entry.outcome === 'responded' && entry.responseMsec !== null) {
    responseTimes.push(entry.responseMsec);
    updateTrendDisplay();
  }
  renderHistory(); updateSummary();
}

function updateSummary() {
  document.getElementById('sumTotal').textContent = sessionCounts.total;
  document.getElementById('sumResponded').textContent = sessionCounts.responded;
  document.getElementById('sumNoResponse').textContent = sessionCounts.noResponse;
  document.getElementById('sumAlarms').textContent = sessionCounts.alarms;
  const ttsT = sessionCounts.responded + sessionCounts.noResponse;
  document.getElementById('responseRate').textContent = ttsT > 0 ? Math.round(sessionCounts.responded / ttsT * 100) + '%' : '-';
  document.getElementById('avgReAlert').textContent = reAlertTimes.length > 0 ? (reAlertTimes.reduce((s, v) => s + v, 0) / reAlertTimes.length).toFixed(1) + ' s' : '- s';
  document.getElementById('avgGap').textContent = gapTimes.length > 0 ? (gapTimes.reduce((s, v) => s + v, 0) / gapTimes.length).toFixed(1) + ' s' : '- s';
  const math = sessionData.filter(e => e.category === 'math').length;
  const trivia = sessionData.filter(e => e.category === 'trivia').length;
  const mem = sessionData.filter(e => e.category === 'memory').length;
  const maxC = Math.max(math, trivia, mem, 1);
  document.getElementById('mathCount').textContent = math;
  document.getElementById('triviaCount').textContent = trivia;
  document.getElementById('memoryCount').textContent = mem;
  document.getElementById('mathBar').style.width = (math / maxC * 100) + '%';
  document.getElementById('triviaBar').style.width = (trivia / maxC * 100) + '%';
  document.getElementById('memoryBar').style.width = (mem / maxC * 100) + '%';
}

function renderHistory() {
  const historyList = document.getElementById('historyList');
  const recent = [...sessionData].reverse().slice(0, 10);
  if (!recent.length) {
    historyList.innerHTML = '<div style="font-family:\'Share Tech Mono\',monospace;font-size:0.57rem;color:var(--muted);text-align:center;padding:16px 0">No interventions yet.</div>';
    return;
  }
  historyList.innerHTML = recent.map(e => {
    const t = [e.time.getHours(), e.time.getMinutes(), e.time.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
    const oc = e.outcome || 'pending';
    const outC = oc === 'responded' ? 'responded' : oc === 'no-response' ? 'no-response' : oc === 'alarm' ? 'alarm' : '';
    return `<div class="history-item outcome-${outC}">
      <div class="h-top"><span class="h-type ${e.type}">#${e.id} ${e.type.toUpperCase()}${e.category ? ' · ' + e.category.toUpperCase() : ''}</span><span class="h-time">${t}</span></div>
      ${e.question ? `<div class="h-question">${e.question}</div>` : ''}
      <div class="h-meta"><span class="h-outcome ${outC}">${oc}</span>${e.gapSec !== null ? `<span class="h-gap">+${e.gapSec.toFixed(1)}s</span>` : ''}</div>
    </div>`;
  }).join('');
}

function clearSession() {
  sessionData.length = 0;
  sessionCounts = { total: 0, responded: 0, noResponse: 0, alarms: 0 };
  reAlertTimes = []; gapTimes = []; lastInterventionAt = null; sessionStartTime = Date.now();
  responseTimes.length = 0;
  catIdx.math = 0; catIdx.trivia = 0; catIdx.memory = 0; catRot = 0;
  chartMarkers.length = 0; earChartSeries.length = 0; frameCount = 0;
  updateSummary(); renderHistory(); updateTrendDisplay(); addLog('Session cleared', 'good');
}
window.clearSession = clearSession;

function openModal() { buildReport(); document.getElementById('resultsModal').classList.add('open'); }
function closeModal() { document.getElementById('resultsModal').classList.remove('open'); }
window.openModal = openModal;
window.closeModal = closeModal;

function buildReport() {
  const dur = Math.floor((Date.now() - sessionStartTime) / 1000);
  const mm = String(Math.floor(dur / 60)).padStart(2, '0'), ss = String(dur % 60).padStart(2, '0');
  const ttsT = sessionCounts.responded + sessionCounts.noResponse;
  const rateStr = ttsT > 0 ? Math.round(sessionCounts.responded / ttsT * 100) + '%' : 'N/A';
  const avgRA = reAlertTimes.length > 0 ? (reAlertTimes.reduce((s, v) => s + v, 0) / reAlertTimes.length).toFixed(1) + ' s' : 'N/A';
  const avgGp = gapTimes.length > 0 ? (gapTimes.reduce((s, v) => s + v, 0) / gapTimes.length).toFixed(1) + ' s' : 'N/A';

  let trendSummary = 'N/A (insufficient data)';
  if (responseTimes.length >= 2) {
    const { slope } = linearRegression(responseTimes);
    const avgRT = Math.round(responseTimes.reduce((s, v) => s + v, 0) / responseTimes.length);
    const label = slope > 400 ? 'CRITICAL' : slope > 150 ? 'DEGRADING' : slope < -150 ? 'IMPROVING' : 'STABLE';
    trendSummary = `${label} · slope ${(slope >= 0 ? '+' : '') + Math.round(slope)} ms/response · avg ${avgRT} ms`;
  }

  const tableRows = sessionData.map(e => {
    const t = [e.time.getHours(), e.time.getMinutes(), e.time.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
    const oc = e.outcome || 'pending';
    return `<tr>
      <td>${e.id}</td><td>${t}</td>
      <td style="color:${e.type === 'alarm' ? 'var(--red)' : 'var(--amber)'}">${e.type.toUpperCase()}</td>
      <td>${e.category ? e.category.toUpperCase() : '-'}</td>
      <td style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${e.question || '-'}</td>
      <td><span class="outcome-pill ${oc}">${oc}</span></td>
      <td>${e.reAlertSec != null ? e.reAlertSec.toFixed(1) + 's' : '-'}</td>
      <td>${e.responseMsec != null ? e.responseMsec + 'ms' : '-'}</td>
      <td>${e.gapSec != null ? e.gapSec.toFixed(1) + 's' : '-'}</td>
    </tr>`;
  }).join('');

  document.getElementById('reportContent').innerHTML = `
    <div class="report-section">
      <div class="report-section-title">Overview</div>
      <div class="report-grid">
        <div class="report-cell"><div class="report-num">${sessionCounts.total}</div><div class="report-lbl">TOTAL INTERVENTIONS</div></div>
        <div class="report-cell"><div class="report-num ok">${sessionCounts.responded}</div><div class="report-lbl">RESPONDED</div></div>
        <div class="report-cell"><div class="report-num amber">${sessionCounts.noResponse}</div><div class="report-lbl">NO RESPONSE</div></div>
        <div class="report-cell"><div class="report-num red">${sessionCounts.alarms}</div><div class="report-lbl">ALARMS</div></div>
        <div class="report-cell"><div class="report-num">${rateStr}</div><div class="report-lbl">RESPONSE RATE</div></div>
        <div class="report-cell"><div class="report-num">${mm}:${ss}</div><div class="report-lbl">SESSION DURATION</div></div>
      </div>
      <div class="report-stats">
        <div class="report-stat"><span class="rs-label">Average Time to Re-Alert</span><span class="rs-value">${avgRA}</span></div>
        <div class="report-stat"><span class="rs-label">Average Gap Between Interventions</span><span class="rs-value">${avgGp}</span></div>
        <div class="report-stat"><span class="rs-label">Cognitive Load Trend</span><span class="rs-value">${trendSummary}</span></div>
        <div class="report-stat"><span class="rs-label">Calibrated EAR Threshold</span><span class="rs-value">${EAR_THRESH}${calibPersonalMean !== null ? ' (personal)' : ' (default)'}</span></div>
        <div class="report-stat"><span class="rs-label">Mode Used</span><span class="rs-value">${currentMode === 'alarm' ? 'ALARM ONLY' : 'CONVERSATION'}</span></div>
        <div class="report-stat"><span class="rs-label">Fatigue / Severe Frames</span><span class="rs-value">${FATIGUE_FRAMES} / ${SEVERE_FRAMES}</span></div>
      </div>
    </div>
    ${sessionData.length > 0 ? `
    <div class="report-section">
      <div class="report-section-title">Intervention Log</div>
      <div style="overflow-x:auto">
        <table class="report-table">
          <thead><tr><th>#</th><th>Time</th><th>Type</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </div>` : ''}`;
}