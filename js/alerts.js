'use strict';

let alertSoundEnabled = true;
let ttsSoundEnabled   = true;

let interventionFired    = false;
let cooldownUntil        = 0;
let cooldownInterval     = null;
let activeIntervention   = null;
let currentEntry         = null;
let audioCtx             = null;

let responseWindowActive = false;
let responseWindowEnd    = 0;
let responseWindowTimer  = null;

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition       = null;
let recognitionActive = false;
let recognitionEnabled = false;

if (SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.continuous     = true;
  recognition.interimResults = true;
  recognition.lang = 'en-US';

  recognition.onresult = () => {
    if (responseWindowActive) onSpeechDetected();
  };

  recognition.onerror = (e) => {
    if (e.error === 'not-allowed') {
      addLog('⚠ Mic permission denied - grant access and refresh', 'warn');
      recognitionActive = false;
    }
  };

  recognition.onend = () => {
    recognitionActive = false;
    if (recognitionEnabled) {
      try { recognition.start(); recognitionActive = true; } catch (e) { }
    }
  };
} else {
  addLog('⚠ Speech recognition not supported - use Chrome or Edge', 'warn');
}

function startMicListening() {
  if (!recognition) return;
  recognitionEnabled = true;
  if (recognitionActive) return;
  try {
    recognition.start();
    recognitionActive = true;
    addLog('🎙 Listening for voice response…', 'iv');
  } catch (e) {
    addLog('Mic start error: ' + e.message, 'warn');
  }
}

function stopMicListening() {
  recognitionEnabled = false;
  if (!recognition || !recognitionActive) return;
  try { recognition.abort(); } catch (e) { }
  recognitionActive = false;
}

function playAlarm() {
  if (!alertSoundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    [0, 0.35, 0.70].forEach(off => {
      const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
      osc.connect(g); g.connect(audioCtx.destination);
      osc.type = 'square';
      osc.frequency.setValueAtTime(880, audioCtx.currentTime + off);
      g.gain.setValueAtTime(0.55, audioCtx.currentTime + off);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + off + 0.28);
      osc.start(audioCtx.currentTime + off);
      osc.stop(audioCtx.currentTime + off + 0.30);
    });
  } catch (e) { addLog('Audio: ' + e.message, 'warn'); }
}

function speakQuestion(text) {
  return new Promise(resolve => {
    if (!ttsSoundEnabled || !window.speechSynthesis) {
      if (!window.speechSynthesis) addLog('TTS not supported', 'warn');
      resolve(); return;
    }
    try { window.speechSynthesis.cancel(); } catch (e) { }
    const utt = new SpeechSynthesisUtterance(text);
    utt.rate = 0.92; utt.pitch = 1.0; utt.volume = 1.0;
    const fallbackMs = Math.max(3000, text.length * 70);
    const fallback = setTimeout(resolve, fallbackMs);
    utt.onend  = () => { clearTimeout(fallback); resolve(); };
    utt.onerror = () => { clearTimeout(fallback); resolve(); };
    setTimeout(() => {
      try { window.speechSynthesis.speak(utt); } catch (e) { addLog('TTS: ' + e.message, 'warn'); resolve(); }
    }, 100);
  });
}

let ttsStartedAt = null;

function startResponseWindow() {
  responseWindowActive = true;
  responseWindowEnd    = Date.now() + RESPONSE_SEC * 1000;
  ttsStartedAt         = Date.now();

  const responseWrap  = document.getElementById('responseWrap');
  const questionBox   = document.getElementById('questionBox');
  const responseTimer = document.getElementById('responseTimer');
  const responseFill  = document.getElementById('responseFill');

  responseWrap.style.display = 'block';
  questionBox.className = 'question-box listening';

  if (responseWindowTimer) clearInterval(responseWindowTimer);
  responseWindowTimer = setInterval(() => {
    const rem = Math.max(0, responseWindowEnd - Date.now());
    const pct = ((RESPONSE_SEC * 1000 - rem) / (RESPONSE_SEC * 1000)) * 100;
    responseTimer.textContent    = Math.ceil(rem / 1000) + 's';
    responseFill.style.width     = pct + '%';

    if (rem <= 0) {
      clearInterval(responseWindowTimer); responseWindowTimer = null; responseWindowActive = false;
      stopMicListening();
      responseFill.classList.add('missed');
      if (currentEntry && currentEntry.outcome === null) {
        currentEntry.outcome = 'no-response';
        sessionCounts.noResponse++;
        finalizeEntry(currentEntry);
        addLog('No voice response - missed', 'warn');
        questionBox.textContent = '⚠ No response - ' + (currentEntry.question || '');
        questionBox.className   = 'question-box missed';
      }
      setTimeout(() => {
        responseWrap.style.display   = 'none';
        responseFill.classList.remove('missed');
        responseFill.style.width     = '0%';
      }, 2000);
    }
  }, 100);
}

function checkResponseInWindow() { }

function onSpeechDetected() {
  if (!responseWindowActive) return;
  responseWindowActive = false;
  stopMicListening();
  if (responseWindowTimer) { clearInterval(responseWindowTimer); responseWindowTimer = null; }

  const responseFill = document.getElementById('responseFill');
  const questionBox  = document.getElementById('questionBox');
  const responseWrap = document.getElementById('responseWrap');

  responseFill.classList.add('done');
  responseFill.style.width = '100%';

  if (currentEntry && currentEntry.outcome === null) {
    const responseMsec = ttsStartedAt !== null ? Date.now() - ttsStartedAt : null;
    currentEntry.outcome      = 'responded';
    currentEntry.reAlertSec   = (Date.now() - currentEntry.interventionAt) / 1000;
    currentEntry.responseMsec = responseMsec;
    sessionCounts.responded++;
    finalizeEntry(currentEntry);
    addLog(`✅ Voice response detected${responseMsec !== null ? ` (${responseMsec}ms)` : ''}`, 'good');
    questionBox.textContent = '✓ Responded: ' + (currentEntry.question || '');
    questionBox.className   = 'question-box success';
  }
  setTimeout(() => {
    responseWrap.style.display = 'none';
    responseFill.classList.remove('done');
    responseFill.style.width = '0%';
  }, 2000);
}

function startCooldown() {
  cooldownUntil = Date.now() + COOLDOWN_SEC * 1000;
  const ivCooldownRow   = document.getElementById('ivCooldownRow');
  const ivCooldownBadge = document.getElementById('ivCooldownBadge');
  if (cooldownInterval) clearInterval(cooldownInterval);
  cooldownInterval = setInterval(() => {
    const rem = Math.ceil((cooldownUntil - Date.now()) / 1000);
    if (rem <= 0) {
      clearInterval(cooldownInterval); cooldownInterval = null;
      ivCooldownRow.className   = 'iv-row';
      ivCooldownBadge.textContent = '-';
      addLog('Cooldown ended', 'good');
    } else {
      ivCooldownRow.className   = 'iv-row cooldown';
      ivCooldownBadge.textContent = rem + 's';
    }
  }, 250);
}

function isInCooldown() { return Date.now() < cooldownUntil; }

function triggerIntervention(type) {
  if (interventionFired || isInCooldown()) return;
  interventionFired = true; activeIntervention = type;

  const effectiveType = (currentMode === 'alarm') ? 'alarm' : type;
  chartMarkers.push({ frameIndex: frameCount, type: effectiveType });
  if (chartMarkers.length > 60) chartMarkers.shift();

  const ivAlarmRow   = document.getElementById('ivAlarmRow');
  const ivAlarmBadge = document.getElementById('ivAlarmBadge');
  const ivTtsRow     = document.getElementById('ivTtsRow');
  const ivTtsBadge   = document.getElementById('ivTtsBadge');
  const questionBox  = document.getElementById('questionBox');
  const catBadge     = document.getElementById('catBadge');

  if (effectiveType === 'alarm') {
    playAlarm();
    currentEntry = recordIntervention('alarm', null, null);
    ivAlarmRow.className   = 'iv-row active-alarm';
    ivAlarmBadge.textContent = 'FIRING';
    questionBox.textContent  = '🔔 ALARM - WAKE UP!';
    questionBox.className    = 'question-box';
    catBadge.style.display   = 'none';
    addLog('🔔 ALARM triggered', 'severe');
  } else {
    const { text, category } = nextQuestion();
    currentEntry = recordIntervention('tts', text, category);
    ivTtsRow.className     = 'iv-row active-tts';
    ivTtsBadge.textContent = 'SPEAKING';
    questionBox.textContent = text;
    questionBox.className   = 'question-box active';
    catBadge.textContent  = category.toUpperCase();
    catBadge.className    = 'cat-badge ' + category;
    catBadge.style.display = 'inline-block';
    addLog(`💬 [${category.toUpperCase()}] "${text}"`, 'iv');
    speakQuestion(text).then(() => {
      if (!interventionFired) return;
      questionBox.textContent = `🎙 Speak your answer… - "${text}"`;
      ivTtsBadge.textContent  = 'LISTENING';
      startResponseWindow();
      startMicListening();
    });
  }
}

function resetIntervention() {
  if (!interventionFired) return;
  interventionFired = false; activeIntervention = null; currentEntry = null;
  stopMicListening();

  const ivAlarmRow   = document.getElementById('ivAlarmRow');
  const ivAlarmBadge = document.getElementById('ivAlarmBadge');
  const ivTtsRow     = document.getElementById('ivTtsRow');
  const ivTtsBadge   = document.getElementById('ivTtsBadge');
  const questionBox  = document.getElementById('questionBox');
  const catBadge     = document.getElementById('catBadge');

  ivAlarmRow.className   = 'iv-row'; ivTtsRow.className = 'iv-row';
  ivAlarmBadge.textContent = isInCooldown() ? 'COOLDOWN' : 'ARMED';
  ivTtsBadge.textContent   = isInCooldown() ? 'COOLDOWN' : 'ARMED';
  if (!responseWindowActive) {
    questionBox.textContent = 'No question active.';
    questionBox.className   = 'question-box';
    catBadge.style.display  = 'none';
  }
  startCooldown();
  addLog('Driver recovered', 'good');
}

function updateIvBadges() {
  if (!interventionFired) {
    const cd = isInCooldown();
    document.getElementById('ivAlarmBadge').textContent = cd ? 'COOLDOWN' : 'ARMED';
    document.getElementById('ivTtsBadge').textContent   = cd ? 'COOLDOWN' : 'ARMED';
  }
}