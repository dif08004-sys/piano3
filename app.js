// Konfigūracija ir būsena
let savedMidis = JSON.parse(localStorage.getItem('piano_saved_midis') || '[]');
let currentMidiJson = null;
let parsedNotes = [];
let score = 0;
let combo = 0;
let isGameRunning = false;
let gameSpeed = 4;
let gameTime = 0; // seconds
let lastFrameTime = 0;
let wakeLock = null;
let handMode = 'right'; // 'right' or 'both'
let waitMode = 'continuous'; // 'continuous' or 'wait'
let timeLimit = 60; // seconds or 'full'

let minMidi = 60;
let maxMidi = 72;

// Audio Synth
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function playNoteSound(midiNote) {
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
    const freq = 440 * Math.pow(2, (midiNote - 69) / 12);
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    
    gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.5, audioCtx.currentTime + 0.05);
    gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 1);
    
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    osc.start();
    osc.stop(audioCtx.currentTime + 1);
}

// UI Elements
const setupScreen = document.getElementById('setup-screen');
const gameScreen = document.getElementById('game-screen');
const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const midiStatus = document.getElementById('midi-status');
const speedSlider = document.getElementById('speed-slider');
const scoreDisplay = document.getElementById('score');
const comboDisplay = document.getElementById('combo');
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const midiUpload = document.getElementById('midi-upload');
const midiSelect = document.getElementById('midi-select');
const timeSelect = document.getElementById('time-select');
const waitModeSelect = document.getElementById('wait-mode-select');
const handModeSelect = document.getElementById('hand-mode-select');

function initUI() {
    updateMidiSelect();

    midiUpload.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const arrayBuffer = await file.arrayBuffer();
        if (typeof Midi === 'undefined') {
            alert("Tone.js Midi biblioteka dar neužsikrovė, bandykite dar kartą.");
            return;
        }
        const midi = new Midi(arrayBuffer);
        const json = midi.toJSON();
        
        savedMidis.push({ name: file.name, data: json });
        if (savedMidis.length > 10) savedMidis.shift(); // keep last 10
        localStorage.setItem('piano_saved_midis', JSON.stringify(savedMidis));
        
        updateMidiSelect();
        midiSelect.selectedIndex = savedMidis.length; // 0 is default empty option
        currentMidiJson = json;
        updateHighscoreDisplay();
    });

    midiSelect.addEventListener('change', (e) => {
        const idx = parseInt(e.target.value);
        if (!isNaN(idx) && savedMidis[idx - 1]) {
            currentMidiJson = savedMidis[idx - 1].data;
        } else {
            currentMidiJson = null;
        }
        updateHighscoreDisplay();
    });

    startBtn.addEventListener('click', startGame);
    stopBtn.addEventListener('click', stopGame);
    speedSlider.addEventListener('input', (e) => {
        gameSpeed = parseInt(e.target.value);
    });

    if (handModeSelect) {
        handModeSelect.addEventListener('change', (e) => {
            handMode = e.target.value;
            updateHighscoreDisplay();
        });
    }

    if (timeSelect) {
        timeSelect.addEventListener('change', (e) => {
            timeLimit = e.target.value === 'full' ? 'full' : parseInt(e.target.value);
        });
    }

    if (waitModeSelect) {
        waitModeSelect.addEventListener('change', (e) => {
            waitMode = e.target.value;
        });
    }

    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();
}

function updateMidiSelect() {
    midiSelect.innerHTML = '<option value="">-- Pasirinkite dainą --</option>';
    savedMidis.forEach((midi, index) => {
        const opt = document.createElement('option');
        opt.value = index + 1; // +1 because 0 is empty option
        opt.textContent = midi.name;
        midiSelect.appendChild(opt);
    });
}

function resizeCanvas() {
    canvas.width = canvas.parentElement.clientWidth;
    canvas.height = canvas.parentElement.clientHeight;
}

// Wake Lock API
async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            wakeLock = await navigator.wakeLock.request('screen');
        }
    } catch (err) {
        console.error(`${err.name}, ${err.message}`);
    }
}

function releaseWakeLock() {
    if (wakeLock !== null) {
        wakeLock.release().then(() => { wakeLock = null; });
    }
}

// Web MIDI
function initMIDI() {
    if (navigator.requestMIDIAccess) {
        navigator.requestMIDIAccess({ sysex: false })
            .then(onMIDISuccess, onMIDIFailure);
    } else {
        midiStatus.textContent = 'Web MIDI API nepalaikomas naršyklėje.';
        midiStatus.className = 'status-box error';
    }
}

function onMIDISuccess(midiAccess) {
    midiStatus.textContent = 'Laukiama MIDI įrenginio...';
    
    const inputs = midiAccess.inputs.values();
    let deviceFound = false;

    for (let input = inputs.next(); input && !input.done; input = inputs.next()) {
        input.value.onmidimessage = onMIDIMessage;
        deviceFound = true;
        midiStatus.textContent = `Prisijungta prie: ${input.value.name} ✅`;
        midiStatus.className = 'status-box connected';
        startBtn.disabled = false;
    }

    if (!deviceFound) {
        midiStatus.textContent = 'Nerastas MIDI įrenginys. Susiekite pianiną.';
        startBtn.disabled = false; // Leidžiame pradėti net ir be MIDI (pvz., testavimui)
    }

    midiAccess.onstatechange = (e) => {
        if (e.port.type === 'input' && e.port.state === 'connected') {
            e.port.onmidimessage = onMIDIMessage;
            midiStatus.textContent = `Prisijungta prie: ${e.port.name} ✅`;
            midiStatus.className = 'status-box connected';
            startBtn.disabled = false;
        }
    };
}

function onMIDIFailure() {
    midiStatus.textContent = 'Nepavyko pasiekti MIDI įrenginių.';
    midiStatus.className = 'status-box error';
    startBtn.disabled = false;
}

function onMIDIMessage(message) {
    const command = message.data[0];
    const note = message.data[1];
    const velocity = (message.data.length > 2) ? message.data[2] : 0;

    if (command >= 144 && command <= 159 && velocity > 0) {
        handleKeyPress(note);
        playNoteSound(note);
    }
}

// Game Logic
function getHighscoreKey() {
    const midiName = midiSelect.options[midiSelect.selectedIndex]?.textContent || 'unknown';
    return `piano_highscore_${handMode}_${midiName}`;
}

function updateHighscoreDisplay() {
    const key = getHighscoreKey();
    const highscore = localStorage.getItem(key) || 0;
    document.getElementById('highscore-notes-count').textContent = "Daina";
    document.getElementById('highscore-display').textContent = highscore;
}

function startGame() {
    if (!currentMidiJson) {
        alert('Prašome pasirinkti arba įkelti MIDI dainą!');
        return;
    }

    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
    
    // Parse Notes
    parsedNotes = [];
    currentMidiJson.tracks.forEach(track => {
        track.notes.forEach(note => {
            parsedNotes.push({
                time: note.time,
                midi: note.midi,
                duration: note.duration,
                name: note.name,
                played: false,
                type: Math.random() < 0.05 ? 'bomb' : (Math.random() < 0.15 ? 'golden' : 'normal')
            });
        });
    });
    
    if (parsedNotes.length === 0) {
        alert('Šiame MIDI faile nerasta jokių natų!');
        return;
    }

    parsedNotes.sort((a, b) => a.time - b.time);
    
    minMidi = Math.min(...parsedNotes.map(n => n.midi));
    maxMidi = Math.max(...parsedNotes.map(n => n.midi));
    if (minMidi === maxMidi) {
        minMidi -= 5;
        maxMidi += 5;
    }

    setupScreen.classList.remove('active');
    gameScreen.classList.add('active');
    
    resizeCanvas();
    requestWakeLock();
    
    score = 0;
    combo = 0;
    // Prieš pirmą natą duodame 2 sekundes laiko pasiruošti (natos kris iš viršaus)
    gameTime = parsedNotes[0].time - 2; 
    
    updateScore();
    
    isGameRunning = true;
    lastFrameTime = performance.now();
    requestAnimationFrame(gameLoop);
}

function stopGame(completed = false) {
    isGameRunning = false;
    releaseWakeLock();
    
    const key = getHighscoreKey();
    const currentHighscore = parseInt(localStorage.getItem(key)) || 0;
    
    if (score > currentHighscore && score > 0) {
        localStorage.setItem(key, score);
        document.getElementById('highscore-overlay-score').textContent = score;
        document.getElementById('highscore-overlay').classList.add('active');
        createCelebrationParticles();
    } else if (completed) {
        alert(`Daina baigėsi! Jūsų taškai: ${score}`);
    } else {
        alert(`Žaidimas nutrauktas. Jūsų taškai: ${score}`);
    }
    
    updateHighscoreDisplay();
    
    gameScreen.classList.remove('active');
    setupScreen.classList.add('active');
}

function getNoteX(midiNum) {
    const padding = canvas.width * 0.1;
    const innerWidth = canvas.width - padding * 2;
    const range = maxMidi - minMidi;
    const ratio = range === 0 ? 0.5 : (midiNum - minMidi) / range;
    return padding + ratio * innerWidth;
}

function handleKeyPress(midiNote) {
    if (!isGameRunning) return;

    const hitZoneY = canvas.height * 0.8;
    // pixels per second (speed slider 1..10 maps to 50..500)
    const fallSpeed = gameSpeed * 50; 
    
    let closestNote = null;
    let minDiff = Infinity;

    for (let note of parsedNotes) {
        if (note.played) continue;
        if (note.midi === midiNote) {
            const y = hitZoneY - (note.time - gameTime) * fallSpeed;
            const diff = Math.abs(y - hitZoneY);
            
            // Allow clicking if note is reasonably close to hit zone (tolerance 100px)
            if (diff < 100) {
                if (diff < minDiff) {
                    minDiff = diff;
                    closestNote = note;
                }
            }
        }
    }

    if (closestNote) {
        closestNote.played = true;

        if (closestNote.type === 'bomb') {
            score = Math.max(0, score - 50);
            combo = 0;
            createParticles(getNoteX(closestNote.midi), hitZoneY, '#ef4444');
        } else if (closestNote.type === 'golden') {
            score += 50 + (combo * 5);
            combo++;
            createParticles(getNoteX(closestNote.midi), hitZoneY, '#eab308');
        } else {
            score += 10 + (combo * 2);
            combo++;
            createParticles(getNoteX(closestNote.midi), hitZoneY, '#10b981'); // nice green
        }
        
        updateScore();
    } else {
        combo = 0;
        updateScore();
    }
}

function updateScore() {
    scoreDisplay.textContent = score;
    comboDisplay.textContent = combo;
}

function updateTimerDisplay() {
    const elapsed = Math.max(0, gameTime);
    let total = timeLimit === 'full' ? (parsedNotes[parsedNotes.length - 1]?.time || 0) + 5 : timeLimit;
    let timeLeftStr = Math.max(0, total - elapsed);
    
    const minutes = Math.floor(timeLeftStr / 60);
    const seconds = Math.floor(timeLeftStr % 60);
    document.getElementById('timer').textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// Visuals
let particles = [];
function createParticles(x, y, color) {
    for (let i = 0; i < 15; i++) {
        particles.push({
            x, y,
            vx: (Math.random() - 0.5) * 10,
            vy: (Math.random() - 0.5) * 10,
            life: 1,
            color
        });
    }
}

let celebrationInterval = null;
function createCelebrationParticles() {
    for (let i = 0; i < 150; i++) {
        createParticles(
            canvas.width * Math.random(), 
            canvas.height * Math.random(), 
            Math.random() > 0.5 ? '#eab308' : '#10b981'
        );
    }
    if (celebrationInterval) clearInterval(celebrationInterval);
    celebrationInterval = setInterval(() => {
        if(!document.getElementById('highscore-overlay').classList.contains('active')) {
            clearInterval(celebrationInterval);
            ctx.clearRect(0,0, canvas.width, canvas.height);
            return;
        }
        ctx.clearRect(0,0, canvas.width, canvas.height);
        for (let i = particles.length - 1; i >= 0; i--) {
            particles[i].x += particles[i].vx;
            particles[i].y += particles[i].vy;
            particles[i].life -= 0.02;
            if (particles[i].life <= 0) particles.splice(i, 1);
        }
        particles.forEach(p => {
            ctx.globalAlpha = p.life;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.globalAlpha = 1;
        if(particles.length < 50 && Math.random() < 0.1) {
            for (let i = 0; i < 150; i++) {
                createParticles(
                    canvas.width * Math.random(), 
                    canvas.height * Math.random(), 
                    Math.random() > 0.5 ? '#eab308' : '#10b981'
                );
            }
        }
    }, 16);
}


function drawStaff(hitZoneY) {
    const lineSpacing = 20;
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 2;
    
    for (let i = -2; i <= 2; i++) {
        const y = hitZoneY + (i * lineSpacing);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
    }
    
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(0, hitZoneY - (3 * lineSpacing), canvas.width, 6 * lineSpacing);
}

function gameLoop(time) {
    if (!isGameRunning) return;

    const delta = (time - lastFrameTime) / 1000;
    lastFrameTime = time;

    const hitZoneY = canvas.height * 0.8;
    const fallSpeed = gameSpeed * 50;
    
    let isWaiting = false;
    
    if (waitMode === 'wait') {
        for (let note of parsedNotes) {
            if (note.played) continue;
            const y = hitZoneY - (note.time - gameTime) * fallSpeed;
            if (y >= hitZoneY) {
                isWaiting = true;
                break;
            }
        }
    }

    if (!isWaiting) {
        gameTime += delta;
    }

    let total = timeLimit === 'full' ? (parsedNotes[parsedNotes.length - 1]?.time || 0) + 5 : timeLimit;
    if (gameTime >= total) {
        stopGame(true);
        return;
    }

    updateTimerDisplay();

    // Check missed notes
    for (let note of parsedNotes) {
        if (note.played) continue;
        const y = hitZoneY - (note.time - gameTime) * fallSpeed;
        if (y > canvas.height + 50) {
            note.played = true;
            if (note.type !== 'bomb') combo = 0;
            updateScore();
        }
    }

    // Move particles
    for (let i = particles.length - 1; i >= 0; i--) {
        particles[i].x += particles[i].vx;
        particles[i].y += particles[i].vy;
        particles[i].life -= 0.05;
        if (particles[i].life <= 0) {
            particles.splice(i, 1);
        }
    }

    // Draw
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawStaff(hitZoneY);

    // Draw active notes
    parsedNotes.forEach(note => {
        if (note.played) return;
        
        const y = hitZoneY - (note.time - gameTime) * fallSpeed;
        if (y < -50 || y > canvas.height + 50) return; // don't draw offscreen

        const x = getNoteX(note.midi);

        let fillColor = '#fff';
        let strokeColor = 'transparent';
        let symbol = note.name;
        
        if (note.type === 'golden') {
            fillColor = '#eab308';
            strokeColor = '#fff';
        } else if (note.type === 'bomb') {
            fillColor = '#ef4444';
            symbol = '💣';
        } else {
            // Give different colors based on octave
            const colors = ['#60a5fa', '#34d399', '#fbbf24', '#f87171', '#a78bfa'];
            fillColor = colors[note.midi % colors.length];
        }

        ctx.fillStyle = fillColor;
        ctx.beginPath();
        ctx.arc(x, y, 20, 0, Math.PI * 2);
        ctx.fill();
        
        if (strokeColor !== 'transparent') {
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        
        ctx.fillStyle = note.type === 'bomb' ? '#000' : '#fff';
        ctx.font = note.type === 'bomb' ? 'bold 16px Outfit' : 'bold 16px Outfit';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(symbol, x, y);
    });

    // Draw particles
    particles.forEach(p => {
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.globalAlpha = 1;

    requestAnimationFrame(gameLoop);
}

// Start
initUI();
initMIDI();
