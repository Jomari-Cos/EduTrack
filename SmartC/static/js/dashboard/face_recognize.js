// Global variables
let recognitionInterval = null;
let animationFrameId = null; // For requestAnimationFrame
let isProcessing = false;
let isProcessingA = false;
let isProcessingB = false;
let autoRecognition = true;
let enableTracking = true;
let enableHandDetection = true;
let debugMode = false;
let showHandLandmarks = true;
let showPoseJoints = true;
let selectedSection = '';
let availableSections = [];
let lastRecognitionTime = null;
let sessionId = null;
let sessionIdA = null;
let sessionIdB = null;
// Latest recognition results per camera (render asynchronously at display rate)
let lastResultsA = [];
let lastResultsB = [];
let lastSourceFrameSizeA = null;
let lastSourceFrameSizeB = null;
let renderAnimationId = null;
let renderFPS = 60;
let streamHealthInterval = null;
let attendanceToggle = false; // ADDED
let markedAttendance = new Set(); // ADDED - Track already marked attendance today
const attendanceSyncCooldownMs = 15000;
const attendanceLastRequestByKey = new Map();

const preferredCam1StorageKey = 'preferredCam1DeviceId';
const preferredCam2StorageKey = 'preferredCam2DeviceId';
const swapCameraStorageKey = 'swapCameraMapping';
let swapCameraMapping = false;

// WebSocket variables
let ws = null;
let wsConnected = false;
let wsReconnectAttempts = 0;
let wsMaxReconnectAttempts = 5;
let wsReconnectDelay = 2000;
let useWebSocket = true; // Toggle between WebSocket and HTTP
let lastFrameTime = 0;
const RECOGNITION_FPS_STORAGE_KEY = 'recognitionTargetFps';
const RECOGNITION_FPS_DEFAULT = 20;
const RECOGNITION_FPS_MIN = 3;
const RECOGNITION_FPS_MAX = 20;
const WS_ADAPTIVE_FPS_ENABLED = false;
let targetFPS = RECOGNITION_FPS_DEFAULT;

// Face overlay smoothing (render-side only, does not change recognition outputs)
const FACE_MIN_SMOOTHING_ALPHA = 0.50;
const FACE_MAX_SMOOTHING_ALPHA = 0.96;
const FACE_TURBO_SMOOTHING_ALPHA = 0.985;
const FACE_SMOOTHING_MOTION_SCALE = 360; // lower scale = faster catch-up during motion
const FACE_FAST_MOTION_THRESHOLD = 320; // trigger turbo follow earlier
const FACE_PREDICTION_RATIO = 0.24; // slight lead helps fast head turns feel attached
const FACE_PREDICTION_BASE_MS = 55;
const FACE_PREDICTION_MAX_MS = 140;
const FACE_MAX_MOVE_PX_PER_SEC = 1450;
const FACE_STALE_MS = 1400;
const RESULT_HOLD_MS = 2500;
const FACE_DUPLICATE_IOU_THRESHOLD = 0.62;
const FACE_DUPLICATE_CENTER_RATIO = 0.22;
const FACE_FOLLOW_AGGRESSIVENESS_STORAGE_KEY = 'faceFollowAggressiveness';
let faceFollowAggressiveness = 1.15;
let smoothedFacesA = new Map();
let smoothedFacesB = new Map();

// Tracking statistics
let trackingStats = {
    totalFrames: 0,
    recognitionCalls: 0,
    recognitionCallsA: 0,
    recognitionCallsB: 0,
    trackedFaces: 0,
    activeTracks: 0,
    handCount: 0
};

// Modal management variables
let modalTimer = null;
let modalCountdown = 5;
let currentModalTrackId = null;
let currentModalSessionId = null;
let isSavingPoints = false;
let modal = null;

// DOM Elements
let video, video2, overlay, overlay2, overlayHands, overlayHands2, toggleCameraBtn, retryCameraBtn, noCameraDiv;
let retryCamera2Btn, noCamera2Div, swapCamerasBtn;
let autoRecognitionCheck, enableTrackingCheck, enableHandDetectionCheck;
let debugModeCheck, showTrackIDsCheck, showLandmarksCheck, showHandLandmarksCheck, showPoseJointsCheck;
let detectedFacesEl, recognizedFacesEl, detectedHandsEl, facesList;
let sectionFilter, selectedSectionInfo, sectionPersonCount, trackingStatus;
let searchSpeed, lastRecognitionTimeEl, processingTimeEl;
let dbSections, dbPersons, sessionIdEl, activeTracksEl;
let recognitionCountEl, recognitionCountAEl, recognitionCountBEl, optimizationRateEl, handCountEl, trackedFacesCountEl;
let attendanceToggleCheck, attendanceStatus; // ADDED
let faceFollowAggressivenessRange, faceFollowAggressivenessValue;

// Camera state
let cameraActive = false;
let currentStream = null;
let currentStreamB = null;
let wsFrameCanvasA = null;
let wsFrameCanvasB = null;
let wsFrameCtxA = null;
let wsFrameCtxB = null;
const WS_FRAME_SIDE_MIN = 1200;
const WS_FRAME_SIDE_MAX = 1920;
let wsCurrentMaxFrameSide = 1400;
let wsCurrentJpegQuality = 0.66;
let wsLatencyEMA = 0;
let wsLastSentAtByCamera = { A: 0, B: 0 };
let wsFrameSeqByCamera = { A: 0, B: 0 };
let wsLastAppliedFrameSeqByCamera = { A: 0, B: 0 };
let lastNonEmptyResultAtByCamera = { A: 0, B: 0 };
let wsAdaptiveLastTuneAt = 0;
const WS_ADAPTIVE_TUNE_INTERVAL_MS = 1500;
let wsLastConfigAiInputMaxSide = null;
let diagnosticsPanel = null;
let diagnosticsInterval = null;
let diagnosticsPrevRecognitionCalls = 0;
let diagnosticsPrevHandFrames = 0;
let handFramesProcessedA = 0;
let handFramesProcessedB = 0;
let diagnosticsSmallestHandArea = null;
let recognitionEventTimes = [];
const RECOGNITION_FPS_WINDOW_MS = 5000;

function recordRecognitionEvent() {
    const now = performance.now();
    recognitionEventTimes.push(now);
    const cutoff = now - RECOGNITION_FPS_WINDOW_MS;
    while (recognitionEventTimes.length && recognitionEventTimes[0] < cutoff) {
        recognitionEventTimes.shift();
    }
}

// ===================================================================
// HELPER FUNCTIONS FOR CURRENT CLASS FILTERING
// ===================================================================

// Helper functions for getting current class info
function getCurrentSection() {
    const sectionEl = document.getElementById('currentSection');
    return sectionEl ? sectionEl.textContent.trim() : '';
}

function getCurrentGrade() {
    const gradeEl = document.getElementById('currentGrade');
    return gradeEl ? gradeEl.textContent.trim() : '';
}

function getCurrentSubject() {
    const subjectEl = document.getElementById('currentSubject');
    return subjectEl ? subjectEl.textContent.trim() : '';
}

function getCurrentClassInfo() {
    return {
        section: getCurrentSection(),
        grade: getCurrentGrade(),
        subject: getCurrentSubject()
    };
}

// Update all section filters when current class changes
function updateAllSectionFilters() {
    // Refresh recitation points
    loadLiveRecitationPoints();
    
    // Refresh students list if modal is open
    const studentsModal = document.getElementById('studentsListModal');
    if (studentsModal && studentsModal.classList.contains('show')) {
        loadStudentsList();
    }
    
    // Refresh manual attendance if modal is open
    const manualModal = document.getElementById('manualAttendanceModal');
    if (manualModal && manualModal.classList.contains('show')) {
        loadManualAttendanceList();
    }
    
    // Refresh attendance summary if modal is open
    const attendanceModal = document.getElementById('attendanceSummaryModal');
    if (attendanceModal && attendanceModal.classList.contains('show')) {
        showAttendanceSummary();
    }
    
    // Update section filter indicator
    updateSectionFilterIndicator();
}

// Add section filter indicator to UI
function updateSectionFilterIndicator() {
    let indicator = document.getElementById('sectionFilterIndicator');
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    
    if (!indicator) {
        indicator = document.createElement('div');
        indicator.id = 'sectionFilterIndicator';
        indicator.className = 'alert alert-info alert-sm mt-2';
        indicator.style.fontSize = '12px';
        indicator.style.padding = '8px 12px';
        indicator.style.margin = '10px 0';
        
        const sectionFilterContainer = document.querySelector('.section-filter-container') || sectionFilter?.parentElement;
        if (sectionFilterContainer) {
            sectionFilterContainer.appendChild(indicator);
        }
    }
    

}

// ===================================================================
// EXISTING FUNCTIONS (keep your existing implementations)
// ===================================================================

function clampRecognitionFps(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return RECOGNITION_FPS_DEFAULT;
    return Math.min(RECOGNITION_FPS_MAX, Math.max(RECOGNITION_FPS_MIN, Math.round(numeric)));
}

function applyRecognitionFps(value, options = {}) {
    const fps = clampRecognitionFps(value);
    targetFPS = fps;

    if (options.persist !== false) {
        localStorage.setItem(RECOGNITION_FPS_STORAGE_KEY, String(fps));
    }

    if (options.log !== false) {
        console.log(`[Recognition] Target FPS set to ${fps}`);
    }

    return fps;
}

function loadRecognitionFpsPreference() {
    const stored = localStorage.getItem(RECOGNITION_FPS_STORAGE_KEY);
    if (!stored) {
        return applyRecognitionFps(RECOGNITION_FPS_DEFAULT, { persist: true, log: false });
    }
    return applyRecognitionFps(stored, { persist: false, log: false });
}

window.setRecognitionFPS = function setRecognitionFPS(fps) {
    const applied = applyRecognitionFps(fps, { persist: true, log: true });
    return {
        success: true,
        targetFPS: applied,
        minFPS: RECOGNITION_FPS_MIN,
        maxFPS: RECOGNITION_FPS_MAX
    };
};

// Higher capture resolution helps detect small/far hands in back rows.
const CAMERA_CAPTURE_CONSTRAINTS = {
    width: { ideal: 3840, max: 3840 },
    height: { ideal: 2160, max: 2160 },
    frameRate: { ideal: 30, max: 30 }
};
const CAMERA_RESOLUTION_PRESETS = [
    { width: 3840, height: 2160, label: '4K UHD' },
    { width: 2560, height: 1440, label: '1440p' },
    { width: 1920, height: 1080, label: '1080p' },
    { width: 1280, height: 720, label: '720p' }
];

function buildExactVideoConstraints(deviceId, preset) {
    return {
        deviceId: { exact: deviceId },
        width: { exact: preset.width },
        height: { exact: preset.height },
        frameRate: { ideal: 30, max: 30 }
    };
}

async function openCameraStreamForPreset(deviceId, preset) {
    return navigator.mediaDevices.getUserMedia({
        video: buildExactVideoConstraints(deviceId, preset),
        audio: false
    });
}

function stopStreamSafe(stream) {
    if (!stream) return;
    try {
        stream.getTracks().forEach(track => track.stop());
    } catch (err) {
        console.warn('Unable to stop stream cleanly:', err);
    }
}

async function enforceTrackResolution(stream, preset, label = 'camera') {
    const track = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
    if (!track || typeof track.applyConstraints !== 'function') return;

    try {
        await track.applyConstraints({
            width: { exact: preset.width },
            height: { exact: preset.height },
            frameRate: { ideal: 30, max: 30 }
        });
    } catch (error) {
        console.warn(`[Camera] ${label} exact resolution enforce failed (${preset.width}x${preset.height}):`, error);
    }
}

async function openDualStreamsWithCommonPreset(deviceIdA, deviceIdB) {
    // Locked to 3840x2160 - no preset fallback loop
    const preset = { width: 3840, height: 2160, label: '4K UHD' };
    let streamA = null;
    let streamB = null;
    try {
        streamA = await openCameraStreamForPreset(deviceIdA, preset);
        streamB = await openCameraStreamForPreset(deviceIdB, preset);
        await Promise.all([
            enforceTrackResolution(streamA, preset, 'camera A'),
            enforceTrackResolution(streamB, preset, 'camera B')
        ]);
        console.log(`[Camera] Using locked resolution ${preset.label} (${preset.width}x${preset.height}) for both cameras`);
        return { streamA, streamB, preset };
    } catch (error) {
        stopStreamSafe(streamA);
        stopStreamSafe(streamB);
        console.error(`[Camera] Failed to start dual cameras at 3840x2160:`, error);
        throw error;
    }
}

async function openSingleStreamBestPreset(deviceId) {
    // Locked to 3840x2160 - no preset fallback loop
    const preset = { width: 3840, height: 2160, label: '4K UHD' };
    let stream = null;
    try {
        stream = await openCameraStreamForPreset(deviceId, preset);
        await enforceTrackResolution(stream, preset, 'camera');
        console.log(`[Camera] Using locked resolution ${preset.label} (${preset.width}x${preset.height}) for single camera`);
        return { stream, preset };
    } catch (error) {
        stopStreamSafe(stream);
        console.error(`[Camera] Failed to start single camera at 3840x2160:`, error);
        throw error;
    }
}

// Voice recognition
let speechRecognition = null;
let isListening = false;
let lastCommandTime = 0;
let commandCooldown = 1000;
let voiceRecognitionBlocked = false; // Flag to prevent auto-restart after blocking errors

// MediaPipe Hands variables
let handsA = null;
let handsB = null;
let handsInitialized = false;
let detectedHands = [];
let handBoundingBoxes = [];
// Per-camera hand detection buffers
let detectedHandsA = [];
let detectedHandsB = [];
let handBoundingBoxesA = [];
let handBoundingBoxesB = [];
// handProcessingCamera no longer used when using per-camera Hands instances
let handProcessingCamera = null; // kept for backwards compatibility
let lastHandDetectionTimeByCamera = { A: 0, B: 0 };
let handDetectionThrottle = 50; // 10 FPS (100ms between detections)
// Error tracking for hand detection per camera
let handDetectionErrorCountByCamera = { A: 0, B: 0 };
let handDetectionDisabledByCamera = { A: false, B: false };
const HAND_DETECTION_MAX_CONSECUTIVE_ERRORS = 5;

function getFaceKey(face, index) {
    if (face && face.track_id) return `track:${face.track_id}`;
    if (face && face.id_number && face.id_number !== 'N/A') return `id:${face.id_number}`;
    if (face && face.bbox && face.bbox.length >= 4) {
        const x1 = Number(face.bbox[0]) || 0;
        const y1 = Number(face.bbox[1]) || 0;
        const x2 = Number(face.bbox[2]) || 0;
        const y2 = Number(face.bbox[3]) || 0;
        const cx = Math.round((x1 + x2) / 2 / 24);
        const cy = Math.round((y1 + y2) / 2 / 24);
        return `approx:${cx}:${cy}`;
    }
    return `face:${face && face.name ? face.name : 'unknown'}:${index}`;
}

function clampDelta(previousValue, targetValue, dtMs) {
    const maxStep = (FACE_MAX_MOVE_PX_PER_SEC * Math.max(1, dtMs)) / 1000;
    const delta = targetValue - previousValue;
    if (delta > maxStep) return previousValue + maxStep;
    if (delta < -maxStep) return previousValue - maxStep;
    return targetValue;
}

function smoothFacesForRender(faces, cache) {
    const now = performance.now();
    const visibleKeys = new Set();
    const smoothed = [];

    (faces || []).forEach((face, index) => {
        if (!face || !face.bbox || face.bbox.length < 4) return;

        const key = getFaceKey(face, index);
        visibleKeys.add(key);

        const target = face.bbox.map(v => Number(v) || 0);
        const previous = cache.get(key);

        let nextBbox = target;
        let velocity = [0, 0, 0, 0];
        if (previous && previous.bbox && previous.bbox.length === 4) {
            const dt = Math.max(1, now - (previous.ts || now));
            const rawVelocity = [
                (target[0] - previous.bbox[0]) / dt,
                (target[1] - previous.bbox[1]) / dt,
                (target[2] - previous.bbox[2]) / dt,
                (target[3] - previous.bbox[3]) / dt
            ];

            const prevVelocity = previous.velocity || [0, 0, 0, 0];
            velocity = [
                prevVelocity[0] * 0.55 + rawVelocity[0] * 0.45,
                prevVelocity[1] * 0.55 + rawVelocity[1] * 0.45,
                prevVelocity[2] * 0.55 + rawVelocity[2] * 0.45,
                prevVelocity[3] * 0.55 + rawVelocity[3] * 0.45
            ];

            const centerDx = ((target[0] + target[2]) - (previous.bbox[0] + previous.bbox[2])) * 0.5;
            const centerDy = ((target[1] + target[3]) - (previous.bbox[1] + previous.bbox[3])) * 0.5;
            const motionPxPerSec = (Math.hypot(centerDx, centerDy) / dt) * 1000;
            const motionFactor = Math.min(1, motionPxPerSec / FACE_SMOOTHING_MOTION_SCALE);
            const curvedMotion = 1 - Math.pow(1 - motionFactor, 2);
            let adaptiveAlpha = FACE_MIN_SMOOTHING_ALPHA + (FACE_MAX_SMOOTHING_ALPHA - FACE_MIN_SMOOTHING_ALPHA) * curvedMotion;

            // Global aggressiveness control: >1 follows faster, <1 prioritizes stability.
            const aggressionBoost = Math.max(0, faceFollowAggressiveness - 1) * 0.18;
            const aggressionDamp = Math.max(0, 1 - faceFollowAggressiveness) * 0.12;
            adaptiveAlpha = Math.min(
                FACE_TURBO_SMOOTHING_ALPHA,
                Math.max(0.20, adaptiveAlpha + aggressionBoost - aggressionDamp)
            );

            const fastMotionThreshold = FACE_FAST_MOTION_THRESHOLD / Math.max(0.70, faceFollowAggressiveness);
            if (motionPxPerSec >= fastMotionThreshold) {
                adaptiveAlpha = Math.max(adaptiveAlpha, FACE_TURBO_SMOOTHING_ALPHA);
            }

            const alphaBbox = [
                previous.bbox[0] + (target[0] - previous.bbox[0]) * adaptiveAlpha,
                previous.bbox[1] + (target[1] - previous.bbox[1]) * adaptiveAlpha,
                previous.bbox[2] + (target[2] - previous.bbox[2]) * adaptiveAlpha,
                previous.bbox[3] + (target[3] - previous.bbox[3]) * adaptiveAlpha
            ];

            nextBbox = [
                clampDelta(previous.bbox[0], alphaBbox[0], dt),
                clampDelta(previous.bbox[1], alphaBbox[1], dt),
                clampDelta(previous.bbox[2], alphaBbox[2], dt),
                clampDelta(previous.bbox[3], alphaBbox[3], dt)
            ];
        }

        const predictionMs = Math.min(
            FACE_PREDICTION_MAX_MS,
            Math.max(
                FACE_PREDICTION_BASE_MS,
                (wsLatencyEMA || 0) * FACE_PREDICTION_RATIO +
                Math.min(45, Math.hypot(velocity[0], velocity[1]) * 220)
            )
        );
        const aggressivePredictionMs = predictionMs * (0.90 + faceFollowAggressiveness * 0.25);
        const predictedBbox = [
            nextBbox[0] + velocity[0] * aggressivePredictionMs,
            nextBbox[1] + velocity[1] * aggressivePredictionMs,
            nextBbox[2] + velocity[2] * aggressivePredictionMs,
            nextBbox[3] + velocity[3] * aggressivePredictionMs
        ];

        cache.set(key, { bbox: nextBbox, velocity, ts: now });
        smoothed.push({ ...face, bbox: predictedBbox });
    });

    cache.forEach((value, key) => {
        if (visibleKeys.has(key)) return;
        if (!value || !value.ts || now - value.ts > FACE_STALE_MS) {
            cache.delete(key);
        }
    });

    return smoothed;
}

// Initialize DOM elements and event listeners
function initializeDOM() {
    video = document.getElementById('video');
    video2 = document.getElementById('video2');
    overlay = document.getElementById('overlay');
    overlay2 = document.getElementById('overlay2');
    overlayHands = document.getElementById('overlayHands');
    overlayHands2 = document.getElementById('overlayHands2');
    toggleCameraBtn = document.getElementById('toggleCamera');
    retryCameraBtn = document.getElementById('retryCamera');
    noCameraDiv = document.getElementById('noCamera');
    retryCamera2Btn = document.getElementById('retryCamera2');
    noCamera2Div = document.getElementById('noCamera2');
    swapCamerasBtn = document.getElementById('swapCameras');
    autoRecognitionCheck = document.getElementById('autoRecognition');
    enableTrackingCheck = document.getElementById('enableTracking');
    enableHandDetectionCheck = document.getElementById('enableHandDetection');
    debugModeCheck = document.getElementById('debugMode');
    showTrackIDsCheck = document.getElementById('showTrackIDs');
    showLandmarksCheck = document.getElementById('showLandmarks');
    showHandLandmarksCheck = document.getElementById('showHandLandmarks');
    showPoseJointsCheck = document.getElementById('showPoseJoints');
    detectedFacesEl = document.getElementById('detectedFaces');
    recognizedFacesEl = document.getElementById('recognizedFaces');
    detectedHandsEl = document.getElementById('detectedHands');
    facesList = document.getElementById('facesList');
    sectionFilter = document.getElementById('sectionFilter');
    selectedSectionInfo = document.getElementById('selectedSectionInfo');
    sectionPersonCount = document.getElementById('sectionPersonCount');
    trackingStatus = document.getElementById('trackingStatus');
    searchSpeed = document.getElementById('searchSpeed');
    lastRecognitionTimeEl = document.getElementById('lastRecognitionTime');
    processingTimeEl = document.getElementById('processingTime');
    dbSections = document.getElementById('dbSections');
    dbPersons = document.getElementById('dbPersons');
    sessionIdEl = document.getElementById('sessionId');
    activeTracksEl = document.getElementById('activeTracks');
    recognitionCountEl = document.getElementById('recognitionCount');
    recognitionCountAEl = document.getElementById('recognitionCountA');
    recognitionCountBEl = document.getElementById('recognitionCountB');
    optimizationRateEl = document.getElementById('optimizationRate');
    handCountEl = document.getElementById('handCount');
    trackedFacesCountEl = document.getElementById('trackedFacesCount');
    faceFollowAggressivenessRange = document.getElementById('faceFollowAggressiveness');
    faceFollowAggressivenessValue = document.getElementById('faceFollowAggressivenessValue');
    
    // ADDED: Attendance elements
    attendanceToggleCheck = document.getElementById('attendanceToggle');
    attendanceStatus = document.getElementById('attendanceStatus');
}

function ensurePersistentToggle() {
    let persistentToggle = document.getElementById('diagnosticsPersistentToggle');
    if (persistentToggle) return persistentToggle;
    
    persistentToggle = document.createElement('button');
    persistentToggle.id = 'diagnosticsPersistentToggle';
    persistentToggle.className = 'diagnostics-persistent-toggle';
    persistentToggle.innerHTML = '📊';
    persistentToggle.title = 'Show Diagnostics Panel';
    persistentToggle.addEventListener('click', showDiagnosticsPanel);
    document.body.appendChild(persistentToggle);
    
    return persistentToggle;
}

function ensureDiagnosticsPanel() {
    if (diagnosticsPanel) return diagnosticsPanel;

    diagnosticsPanel = document.createElement('div');
    diagnosticsPanel.id = 'liveDiagnosticsPanel';
    diagnosticsPanel.className = 'diagnostics-panel';

    diagnosticsPanel.innerHTML = '<div class="diagnostics-panel-title">Live Diagnostics<div class="diagnostics-panel-buttons"><button class="diagnostics-toggle-btn" id="diagnosticsCloseBtn">−</button></div></div><div class="diagnostics-panel-content" id="liveDiagnosticsContent">Loading...</div>';
    document.body.appendChild(diagnosticsPanel);
    
    // Add event listener for close button
    const closeBtn = diagnosticsPanel.querySelector('#diagnosticsCloseBtn');
    if (closeBtn) {
        closeBtn.addEventListener('click', hideDiagnosticsPanel);
    }
    
    // Restore previous visibility state from localStorage
    if (localStorage.getItem('diagnosticsPanelHidden') === 'true') {
        diagnosticsPanel.classList.add('hidden');
        ensurePersistentToggle().style.display = 'flex';
    } else {
        ensurePersistentToggle().style.display = 'none';
    }
    
    return diagnosticsPanel;
}

function toggleDiagnosticsPanel() {
    const panel = document.getElementById('liveDiagnosticsPanel');
    if (panel) {
        panel.classList.toggle('hidden');
        localStorage.setItem('diagnosticsPanelHidden', panel.classList.contains('hidden'));
        const persistentToggle = ensurePersistentToggle();
        persistentToggle.style.display = panel.classList.contains('hidden') ? 'flex' : 'none';
    }
}

function showDiagnosticsPanel() {
    const panel = document.getElementById('liveDiagnosticsPanel');
    if (panel) {
        panel.classList.remove('hidden');
        localStorage.setItem('diagnosticsPanelHidden', false);
    }
    const persistentToggle = document.getElementById('diagnosticsPersistentToggle');
    if (persistentToggle) {
        persistentToggle.style.display = 'none';
    }
}

function hideDiagnosticsPanel() {
    const panel = document.getElementById('liveDiagnosticsPanel');
    if (panel) {
        panel.classList.add('hidden');
        localStorage.setItem('diagnosticsPanelHidden', true);
    }
    const persistentToggle = ensurePersistentToggle();
    persistentToggle.style.display = 'flex';
}

function getVideoResolutionText(videoEl) {
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return 'n/a';
    return `${videoEl.videoWidth}x${videoEl.videoHeight}`;
}

function updateDiagnosticsPanel() {
    const panel = ensureDiagnosticsPanel();
    const content = panel.querySelector('#liveDiagnosticsContent');
    if (!content) return;

    const currentRecognitionCalls = Number(trackingStats.recognitionCalls || 0);
    const currentHandFrames = handFramesProcessedA + handFramesProcessedB;

    const recognitionFps = Math.max(0, currentRecognitionCalls - diagnosticsPrevRecognitionCalls);
    const handFps = Math.max(0, currentHandFrames - diagnosticsPrevHandFrames);

    const now = performance.now();
    const cutoff = now - RECOGNITION_FPS_WINDOW_MS;
    while (recognitionEventTimes.length && recognitionEventTimes[0] < cutoff) {
        recognitionEventTimes.shift();
    }
    const recognitionFpsWindowed = recognitionEventTimes.length > 0
        ? (recognitionEventTimes.length * 1000) / RECOGNITION_FPS_WINDOW_MS
        : 0;

    diagnosticsPrevRecognitionCalls = currentRecognitionCalls;
    diagnosticsPrevHandFrames = currentHandFrames;

    const resA = getVideoResolutionText(video);
    const resB = video2 ? getVideoResolutionText(video2) : 'off';
    const latencyMs = wsLatencyEMA ? Math.round(wsLatencyEMA) : 0;
    const wsState = wsConnected ? 'connected' : (useWebSocket ? 'reconnecting' : 'http mode');

    content.innerHTML = [
        `<div class="diagnostics-panel-line">Cam A: <strong>${resA}</strong> | Cam B: <strong>${resB}</strong></div>`,
        `<div class="diagnostics-panel-line">Recognition FPS: <strong>${recognitionFpsWindowed.toFixed(1)}</strong> (inst: ${recognitionFps}) | Hand FPS: <strong>${handFps}</strong></div>`,
        `<div class="diagnostics-panel-line">Latency: <strong>${latencyMs}ms</strong> | Target FPS: <strong>${targetFPS}</strong></div>`,
        `<div class="diagnostics-panel-line">TX Side: <strong>${wsCurrentMaxFrameSide}</strong> | JPEG: <strong>${wsCurrentJpegQuality.toFixed(2)}</strong></div>`,
        `<div class="diagnostics-panel-line">WS: <strong>${wsState}</strong> | Hands: <strong>${trackingStats.handCount || 0}</strong></div>`
    ].join('');
}

function startDiagnosticsPanel() {
    ensureDiagnosticsPanel();
    updateDiagnosticsPanel();
    if (diagnosticsInterval) clearInterval(diagnosticsInterval);
    diagnosticsInterval = setInterval(updateDiagnosticsPanel, 1000);
}

// Initialize modal when DOM loads
document.addEventListener('DOMContentLoaded', function() {
    initializeDOM();
    
    // Disable automatic focus to prevent virtual keyboard from opening on mobile
    modal = new bootstrap.Modal(document.getElementById('handRaiseModal'), { focus: false });
    
    // When modal is hidden, reset state
    document.getElementById('handRaiseModal').addEventListener('hidden.bs.modal', function() {
        if (currentModalTrackId) {
            closeModalOnServer();
        }
        resetModal();
    });
    
    // Add event listeners for checkboxes
    showHandLandmarksCheck.addEventListener('change', function(e) {
        showHandLandmarks = e.target.checked;
        if (cameraActive && autoRecognition) {
            recognizeFrame();
        }
    });

    showPoseJointsCheck.addEventListener('change', function(e) {
        showPoseJoints = e.target.checked;
        if (cameraActive && autoRecognition) {
            recognizeFrame();
        }
    });
    
    // Initialize the application
    initializeApp();
    
    // Setup modal voice recognition
    setupModalVoiceRecognition();

});

function isHandRaiseModalVisible() {
    const modalElement = document.getElementById('handRaiseModal');
    if (!modalElement) return false;
    return modalElement.classList.contains('show');
}

// Initialize the application
function initializeApp() {
    loadRecognitionFpsPreference();

    // Generate initial per-camera session IDs
    sessionIdA = generateSessionId();
    sessionIdB = generateSessionId();
    sessionId = sessionIdA; // keep legacy sessionId pointing to primary
    if (sessionIdEl) sessionIdEl.textContent = sessionIdA.substr(0, 12) + '... / ' + sessionIdB.substr(0,12) + '...';
    
    // Load sections and current class
    loadSections();
    refreshDatabase();
    loadCurrentClass();
    
    // Load previously marked attendance
    loadMarkedAttendanceFromStorage(); // ADDED
    
    // Add attendance status indicator
    addAttendanceStatusIndicator(); // ADDED
    
    // Try to auto-start camera if user previously allowed
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ video: true })
            .then(() => {
                console.log('Camera access granted');
            })
            .catch(() => {
                console.log('Camera access not granted');
            });
    }
    
    // Event listeners
    toggleCameraBtn.addEventListener('click', toggleCamera);
    retryCameraBtn.addEventListener('click', retryCamera);
    if (retryCamera2Btn) retryCamera2Btn.addEventListener('click', retryCamera);
    if (swapCamerasBtn) {
        swapCameraMapping = localStorage.getItem(swapCameraStorageKey) === '1';
        updateSwapButtonLabel();
        swapCamerasBtn.addEventListener('click', toggleSwapCameras);
    }
    autoRecognitionCheck.addEventListener('change', toggleAutoRecognition);
    enableTrackingCheck.addEventListener('change', toggleTracking);
    enableHandDetectionCheck.addEventListener('change', toggleHandDetection);
    debugModeCheck.addEventListener('change', toggleDebugMode);
    sectionFilter.addEventListener('change', handleSectionChange);
    const handleVideoReady = (event) => {
        if (event && event.target) {
            applyVideoContainerAspect(event.target);
        }
        resizeCanvasToVideo();
    };

    video.addEventListener('resize', resizeCanvasToVideo);
    video.addEventListener('loadedmetadata', handleVideoReady);
    video.addEventListener('loadeddata', handleVideoReady); // Ensure canvas resizes when video is ready
    if (video2) {
        video2.addEventListener('resize', resizeCanvasToVideo);
        video2.addEventListener('loadedmetadata', handleVideoReady);
        video2.addEventListener('loadeddata', handleVideoReady);
    }
    window.addEventListener('resize', resizeCanvasToVideo);
    
    // ADDED: Attendance event listener
    attendanceToggleCheck.addEventListener('change', toggleAttendance);

    if (faceFollowAggressivenessRange) {
        const storedAggressiveness = Number(localStorage.getItem(FACE_FOLLOW_AGGRESSIVENESS_STORAGE_KEY));
        const initialAggressiveness = Number.isFinite(storedAggressiveness) && storedAggressiveness > 0
            ? storedAggressiveness
            : Number(faceFollowAggressivenessRange.value || 1.15);
        setFaceFollowAggressiveness(initialAggressiveness);

        faceFollowAggressivenessRange.addEventListener('input', function() {
            setFaceFollowAggressiveness(this.value);
        });
    }
    
    // Initialize attendance
    checkAndResetAttendance();
    
    // Initialize MediaPipe Hands for hand detection
    initializeMediaPipeHands();
    startDiagnosticsPanel();

    // Resume camera/AI after tab restore or focus changes.
    document.addEventListener('visibilitychange', handleResumeRecovery);
    window.addEventListener('focus', handleResumeRecovery);
    window.addEventListener('pageshow', handleResumeRecovery);
}

function setFaceFollowAggressiveness(value) {
    const numericValue = Math.min(1.60, Math.max(0.70, Number(value) || 1));
    faceFollowAggressiveness = numericValue;

    if (faceFollowAggressivenessRange) {
        faceFollowAggressivenessRange.value = numericValue.toFixed(2);
    }
    if (faceFollowAggressivenessValue) {
        faceFollowAggressivenessValue.textContent = `${numericValue.toFixed(2)}x`;
    }

    localStorage.setItem(FACE_FOLLOW_AGGRESSIVENESS_STORAGE_KEY, numericValue.toFixed(2));
}

function updateSwapButtonLabel() {
    if (!swapCamerasBtn) return;
    swapCamerasBtn.innerHTML = `<i class="fas fa-exchange-alt me-2"></i>Swap Cameras: ${swapCameraMapping ? 'ON' : 'OFF'}`;
}

function toggleSwapCameras() {
    swapCameraMapping = !swapCameraMapping;
    localStorage.setItem(swapCameraStorageKey, swapCameraMapping ? '1' : '0');
    updateSwapButtonLabel();

    if (cameraActive) {
        retryCamera();
    }
}

function isVirtualCameraLabel(label) {
    const text = String(label || '').toLowerCase();
    return [
        'iriun', 'obs virtual', 'obs-camera', 'manycam', 'youcam',
        'droidcam', 'epoccam', 'snap camera', 'xsplit', 'camtwist'
    ].some(keyword => text.includes(keyword));
}

function startStreamHealthWatchdog() {
    stopStreamHealthWatchdog();
    streamHealthInterval = setInterval(() => {
        if (!cameraActive) return;

        const cam1Dead = !currentStream || !currentStream.getVideoTracks().some(t => t.readyState === 'live');
        // Only check camera 2 if it's actually being used (has an active stream)
        const cam2Needed = !!currentStreamB;
        const cam2Dead = cam2Needed && (!currentStreamB || !currentStreamB.getVideoTracks().some(t => t.readyState === 'live'));

        if (cam1Dead || cam2Dead) {
            console.warn('[Watchdog] Camera stream unhealthy, restarting cameras...');
            retryCamera();
        }
    }, 2500);
}

function stopStreamHealthWatchdog() {
    if (streamHealthInterval) {
        clearInterval(streamHealthInterval);
        streamHealthInterval = null;
    }
}

function handleResumeRecovery() {
    if (!cameraActive) return;

    setTimeout(() => {
        if (!cameraActive) return;

        const cam1Ready = !!(currentStream && currentStream.getVideoTracks().some(t => t.readyState === 'live'));
        // Only check camera 2 if it's actually being used (has an active stream)
        const cam2Ready = !currentStreamB || !!(currentStreamB && currentStreamB.getVideoTracks().some(t => t.readyState === 'live'));
        if (!cam1Ready || !cam2Ready) {
            retryCamera();
        }
    }, 300);
}

// ===================================================================
// SESSION & ATTENDANCE FUNCTIONS
// ===================================================================

// Generate session ID for tracking
function generateSessionId() {
    return 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// Load marked attendance from localStorage
function loadMarkedAttendanceFromStorage() {
    const today = new Date().toISOString().split('T')[0];
    markedAttendance.clear();
    
    // Load all attendance keys from localStorage
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('attendance_')) {
            // Extract student ID and date from key
            const parts = key.replace('attendance_', '').split('_');
            if (parts.length === 2 && parts[1] === today) {
                markedAttendance.add(key.replace('attendance_', ''));
            }
        }
    }
    
    console.log(`Loaded ${markedAttendance.size} previously marked attendance records`);
    updateAttendanceCounter(); // Update counter display
}

// Update attendance counter display
function updateAttendanceCounter() {
    const markedCountEl = document.getElementById('markedCount');
    if (markedCountEl) {
        markedCountEl.textContent = markedAttendance.size;
    }
}

// Check and reset attendance for new day
function checkAndResetAttendance() {
    const today = new Date().toDateString();
    const lastMarkedDate = localStorage.getItem('lastAttendanceDate');
    
    // If it's a new day, clear the marked attendance set
    if (lastMarkedDate !== today) {
        markedAttendance.clear();
        localStorage.setItem('lastAttendanceDate', today);
        
        // Clear old attendance records from localStorage
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key.startsWith('attendance_') && !key.includes(today.split('T')[0])) {
                localStorage.removeItem(key);
            }
        }
        
        console.log('New day - attendance tracking reset');
        updateAttendanceCounter();
    }
}

// ===================================================================
// MEDIAPIPE HANDS INITIALIZATION
// ===================================================================

// Initialize MediaPipe Hands for hand detection
function initializeMediaPipeHands() {
    if (typeof Hands === 'undefined') {
        console.warn('MediaPipe Hands library not loaded');
        return;
    }
    
    console.log('[MediaPipe] Initializing MediaPipe Hands...');
    
    // Create separate Hands instances for each camera for deterministic results
    handsA = new Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
    });
    handsA.setOptions({
        maxNumHands: 8,
        modelComplexity: 1,
        minDetectionConfidence: 0.30,
        minTrackingConfidence: 0.35
    });
    handsA.onResults((results) => processHandResults(results, 'A'));

    // Initialize handsB only if a secondary video exists; otherwise keep null
    if (video2) {
        handsB = new Hands({ locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}` });
        handsB.setOptions({
            maxNumHands: 8,
            modelComplexity: 1,
            minDetectionConfidence: 0.30,
            minTrackingConfidence: 0.35
        });
        handsB.onResults((results) => processHandResults(results, 'B'));
    }

    handsInitialized = true;
    
    console.log('[MediaPipe] MediaPipe Hands initialized successfully');
}

// Handle hand detection results from MediaPipe
// Generic handler used by per-camera instances
function processHandResults(results, cam) {
    if (!enableHandDetection) return;

    const currentTime = Date.now();
    const camKey = (cam === 'B') ? 'B' : 'A';
    const lastTime = lastHandDetectionTimeByCamera[camKey] || 0;
    if (currentTime - lastTime < handDetectionThrottle) {
        return; // Throttle to 10 FPS
    }
    lastHandDetectionTimeByCamera[camKey] = currentTime;

    const handsResult = results.multiHandLandmarks || [];
    const targetOverlay = (cam === 'B' && overlayHands2) ? overlayHands2 : overlayHands;
    if (!targetOverlay || !targetOverlay.width || !targetOverlay.height) {
        console.warn('[MediaPipe] Target overlay not ready, skipping hand detection frame for', cam);
        return;
    }

    if (cam === 'B') {
        handFramesProcessedB += 1;
    } else {
        handFramesProcessedA += 1;
    }

    const videoWidth = targetOverlay.width;
    const videoHeight = targetOverlay.height;
    const handsForCamera = [];
    const boxesForCamera = [];

    handsResult.forEach((landmarks, handIndex) => {
        const keyIndices = [0, 4, 8, 12, 16, 20];

        let minX = Infinity, minY = Infinity;
        let maxX = -Infinity, maxY = -Infinity;
        keyIndices.forEach(index => {
            if (landmarks[index]) {
                const landmark = landmarks[index];
                const x = landmark.x * videoWidth;
                const y = landmark.y * videoHeight;
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                maxX = Math.max(maxX, x);
                maxY = Math.max(maxY, y);
            }
        });

        const baseWidth = maxX - minX;
        const baseHeight = maxY - minY;
        const handSize = Math.max(baseWidth, baseHeight);

        let paddingPercent = 0.25;
        if (handSize < 100) paddingPercent = 0.30;
        else if (handSize < 150) paddingPercent = 0.25;
        else paddingPercent = 0.20;

        const paddingX = baseWidth * paddingPercent;
        const paddingY = baseHeight * paddingPercent;

        const finalX = Math.max(0, Math.round(minX - paddingX));
        const finalY = Math.max(0, Math.round(minY - paddingY));
        const finalWidth = Math.min(videoWidth - finalX, Math.round(baseWidth + paddingX * 2));
        const finalHeight = Math.min(videoHeight - finalY, Math.round(baseHeight + paddingY * 2));

        boxesForCamera.push({ x: finalX, y: finalY, width: finalWidth, height: finalHeight });
        handsForCamera.push(landmarks);

        if (debugMode && handIndex === 0) {
            console.log(`[MediaPipe] Hand ${handIndex + 1} (cam ${cam}): overlay=(${videoWidth}x${videoHeight}), bbox=(${finalX}, ${finalY}, ${finalWidth}, ${finalHeight})`);
        }
    });

    if (cam === 'B') {
        detectedHandsB = handsForCamera;
        handBoundingBoxesB = boxesForCamera;
    } else {
        detectedHandsA = handsForCamera;
        handBoundingBoxesA = boxesForCamera;
    }

    const allBoxes = [...(handBoundingBoxesA || []), ...(handBoundingBoxesB || [])];
    if (allBoxes.length > 0) {
        diagnosticsSmallestHandArea = Math.min(...allBoxes.map(box => Math.max(1, (box.width || 0) * (box.height || 0))));
    } else {
        diagnosticsSmallestHandArea = null;
    }

    const totalHands = (detectedHandsA.length || 0) + (detectedHandsB.length || 0);
    trackingStats.handCount = totalHands;
    if (handCountEl) handCountEl.textContent = totalHands;
    if (detectedHandsEl) detectedHandsEl.textContent = totalHands;

    // Draw immediately on dedicated hand layer so hand visibility does not depend on recognition loop cadence.
    const handOverlay = cam === 'B' ? overlayHands2 : overlayHands;
    if (handOverlay) {
        const handCtx = handOverlay.getContext('2d');
        handCtx.clearRect(0, 0, handOverlay.width || 0, handOverlay.height || 0);
        if (enableHandDetection && showHandLandmarks) {
            drawHandsOnOverlay(handCtx);
        }
    }
}

// Draw hands on overlay canvas
function drawHandsOnOverlay(ctx) {
    // Get the context if not provided
    if (!ctx) {
        if (!overlayHands) return;
        ctx = overlayHands.getContext('2d');
    }

    // Determine which canvas we're drawing on and pick the corresponding hand buffers
    let handsArr = detectedHandsA;
    let boxesArr = handBoundingBoxesA;
    if (ctx && ctx.canvas && overlayHands2 && ctx.canvas === overlayHands2) {
        handsArr = detectedHandsB;
        boxesArr = handBoundingBoxesB;
    }

    if (!handsArr || handsArr.length === 0) return;

    const canvasWidth = (ctx && ctx.canvas) ? ctx.canvas.width : (overlayHands ? overlayHands.width : 0);
    const canvasHeight = (ctx && ctx.canvas) ? ctx.canvas.height : (overlayHands ? overlayHands.height : 0);

    // Draw each hand
    handsArr.forEach((landmarks, handIndex) => {
        const bbox = boxesArr[handIndex];

        if (!bbox) return;

        const drawX = bbox.x;

        // Draw adaptive bounding box to reduce clutter in crowded scenes.
        const boxArea = Math.max(1, bbox.width * bbox.height);
        const adaptiveLineWidth = boxArea > 28000 ? 2 : (boxArea > 14000 ? 1.6 : 1.2);
        const labelHeight = boxArea > 22000 ? 24 : 20;
        const labelWidth = boxArea > 22000 ? 100 : 88;
        const labelFont = boxArea > 22000 ? 'bold 12px Arial' : 'bold 11px Arial';

        // Draw bounding box
        ctx.strokeStyle = '#9C27B0'; // Purple color for hands
        ctx.lineWidth = adaptiveLineWidth;
        ctx.strokeRect(drawX, bbox.y, bbox.width, bbox.height);
        
        // Draw label
        ctx.fillStyle = 'rgba(156, 39, 176, 0.8)';
        ctx.fillRect(drawX, bbox.y - labelHeight, labelWidth, labelHeight);
        ctx.fillStyle = 'white';
        ctx.font = labelFont;
        ctx.fillText(`Hand ${handIndex + 1} ⚡`, drawX + 5, bbox.y - 8);
        
        // OPTIMIZED: Draw only wrist + fingertips (6 landmarks instead of 21)
        const keyIndices = [0, 4, 8, 12, 16, 20];
        const keyNames = ['Wrist', 'Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
        
        keyIndices.forEach((index, keyIndex) => {
            if (landmarks[index]) {
                const landmark = landmarks[index];
                const x = landmark.x * canvasWidth;
                const y = landmark.y * canvasHeight;

                const landmarkX = x;
                
                // Draw key points with larger size
                const isWrist = index === 0;
                ctx.fillStyle = isWrist ? '#00E5FF' : '#FFD700'; // Cyan for wrist, gold for fingertips
                ctx.beginPath();
                ctx.arc(landmarkX, y, isWrist ? 5 : 6, 0, Math.PI * 2);
                ctx.fill();
                
                // Draw label in debug mode
                if (debugMode) {
                    ctx.fillStyle = 'white';
                    ctx.font = 'bold 9px Arial';
                    ctx.strokeStyle = 'black';
                    ctx.lineWidth = 2;
                    ctx.strokeText(keyNames[keyIndex], landmarkX + 8, y + 4);
                    ctx.fillText(keyNames[keyIndex], landmarkX + 8, y + 4);
                }
            }
        });
        
        // Draw simplified connections in debug mode
        if (debugMode) {
            // Connect wrist to fingertips for simplified visualization
            const keyIndices = [0, 4, 8, 12, 16, 20];
            const wrist = landmarks[0];
            
            if (wrist) {
                ctx.strokeStyle = 'rgba(0, 229, 255, 0.4)'; // Cyan for wrist connections
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 5]);
                
                // Draw lines from wrist to each fingertip
                for (let i = 1; i < keyIndices.length; i++) {
                    const fingertip = landmarks[keyIndices[i]];
                    
                    if (fingertip) {
                        const wristX = wrist.x * canvasWidth;
                        const tipX = fingertip.x * canvasWidth;
                        
                        ctx.beginPath();
                        ctx.moveTo(wristX, wrist.y * canvasHeight);
                        ctx.lineTo(tipX, fingertip.y * canvasHeight);
                        ctx.stroke();
                    }
                }
            }
            
            ctx.setLineDash([]); // Reset dash
        }
    });
}

// ===================================================================
// POSE JOINTS VISUALIZATION - FULL SKELETON
// ===================================================================

/**
 * Draw full skeleton structure on overlay canvas
 * Shows all 17 YOLO keypoints with connecting lines
 */
function drawFullSkeleton(ctx, skeleton) {
    if (!skeleton || !skeleton.keypoints) return;
    
    const keypoints = skeleton.keypoints;
    const connections = skeleton.connections || [];
    
    // First draw the connections (lines) in the background
    ctx.strokeStyle = 'rgba(100, 200, 255, 0.6)';
    ctx.lineWidth = 2;
    
    connections.forEach(([startIdx, endIdx]) => {
        const startKp = keypoints[startIdx];
        const endKp = keypoints[endIdx];
        
        // Only draw line if both keypoints are valid (have coordinates)
        if (startKp && startKp.x !== null && endKp && endKp.x !== null) {
            ctx.beginPath();
            ctx.moveTo(startKp.x, startKp.y);
            ctx.lineTo(endKp.x, endKp.y);
            ctx.stroke();
        }
    });
    
    // Then draw the keypoints (circles)
    keypoints.forEach((kp, index) => {
        if (kp.x === null || kp.y === null) return;
        
        // Color code by body part
        let color = '#FFD700';  // Default gold
        let radius = 4;
        
        // Head keypoints (larger)
        if (index === 0) {
            color = '#FF6347';  // Tomato - nose
            radius = 5;
        } else if (index === 1 || index === 2) {
            color = '#87CEEB';  // Sky blue - eyes
            radius = 4;
        } else if (index === 3 || index === 4) {
            color = '#98FB98';  // Pale green - ears
            radius = 4;
        }
        // Shoulders
        else if (index === 5 || index === 6) {
            color = '#FF1493';  // Deep pink - shoulders
            radius = 5;
        }
        // Elbows
        else if (index === 7 || index === 8) {
            color = '#FFB6C1';  // Light pink - elbows
            radius = 4;
        }
        // Wrists
        else if (index === 9 || index === 10) {
            color = '#00BFFF';  // Deep sky blue - wrists
            radius = 5;
        }
        // Hips
        else if (index === 11 || index === 12) {
            color = '#DDA0DD';  // Plum - hips
            radius = 5;
        }
        // Knees
        else if (index === 13 || index === 14) {
            color = '#90EE90';  // Light green - knees
            radius = 4;
        }
        // Ankles
        else if (index === 15 || index === 16) {
            color = '#F0E68C';  // Khaki - ankles
            radius = 4;
        }
        
        // Draw main circle
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(kp.x, kp.y, radius, 0, Math.PI * 2);
        ctx.fill();
        
        // Draw white outline
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        // Draw label in debug mode
        if (debugMode && kp.name) {
            ctx.fillStyle = 'white';
            ctx.font = 'bold 9px Arial';
            ctx.strokeStyle = 'black';
            ctx.lineWidth = 3;
            ctx.strokeText(kp.name, kp.x + 8, kp.y - 5);
            ctx.fillText(kp.name, kp.x + 8, kp.y - 5);
        }
    });
}

/**
 * Draw pose keypoints (joints) on overlay canvas
 * YOLO pose uses 17 keypoints:
 * 0: Nose, 1-2: Eyes, 3-4: Ears, 5-6: Shoulders
 * 7-8: Elbows, 9-10: Wrists, 11-12: Hips
 * 13-14: Knees, 15-16: Ankles
 */
function drawPoseJointsFromResult(ctx, pose_result) {
    if (!pose_result) return;
    
    // Draw left wrist and shoulder if raised
    if (pose_result.left_raised && pose_result.left_wrist_pos && pose_result.left_shoulder_pos) {
        drawPoseKeypoint(ctx, pose_result.left_wrist_pos, '#FF69B4', 'Left Wrist', 6);
        drawPoseKeypoint(ctx, pose_result.left_shoulder_pos, '#00BFFF', 'Left Shoulder', 4);
        
        // Draw connecting line
        ctx.strokeStyle = 'rgba(255, 105, 180, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(pose_result.left_wrist_pos[0], pose_result.left_wrist_pos[1]);
        ctx.lineTo(pose_result.left_shoulder_pos[0], pose_result.left_shoulder_pos[1]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
    
    // Draw right wrist and shoulder if raised
    if (pose_result.right_raised && pose_result.right_wrist_pos && pose_result.right_shoulder_pos) {
        drawPoseKeypoint(ctx, pose_result.right_wrist_pos, '#FF1493', 'Right Wrist', 6);
        drawPoseKeypoint(ctx, pose_result.right_shoulder_pos, '#1E90FF', 'Right Shoulder', 4);
        
        // Draw connecting line
        ctx.strokeStyle = 'rgba(255, 20, 147, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(pose_result.right_wrist_pos[0], pose_result.right_wrist_pos[1]);
        ctx.lineTo(pose_result.right_shoulder_pos[0], pose_result.right_shoulder_pos[1]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
}

/**
 * Draw pose keypoints (joints) on overlay canvas - legacy version for modal_info
 * YOLO pose uses 17 keypoints:
 * 0: Nose, 1-2: Eyes, 3-4: Ears, 5-6: Shoulders
 * 7-8: Elbows, 9-10: Wrists, 11-12: Hips
 * 13-14: Knees, 15-16: Ankles
 */
function drawPoseJoints(ctx, modal_info) {
    if (!showPoseJoints || !modal_info) return;
    
    const pose_result = modal_info.pose_result;
    if (!pose_result) return;
    
    const canvasWidth = ctx && ctx.canvas ? ctx.canvas.width : 640;
    const canvasHeight = ctx && ctx.canvas ? ctx.canvas.height : 480;
    
    // Draw left wrist and shoulder if raised
    if (pose_result.left_raised && pose_result.left_wrist_pos && pose_result.left_shoulder_pos) {
        drawPoseKeypoint(ctx, pose_result.left_wrist_pos, '#FF69B4', 'Left Wrist', 6);
        drawPoseKeypoint(ctx, pose_result.left_shoulder_pos, '#00BFFF', 'Left Shoulder', 4);
        
        // Draw connecting line
        ctx.strokeStyle = 'rgba(255, 105, 180, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(pose_result.left_wrist_pos[0], pose_result.left_wrist_pos[1]);
        ctx.lineTo(pose_result.left_shoulder_pos[0], pose_result.left_shoulder_pos[1]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
    
    // Draw right wrist and shoulder if raised
    if (pose_result.right_raised && pose_result.right_wrist_pos && pose_result.right_shoulder_pos) {
        drawPoseKeypoint(ctx, pose_result.right_wrist_pos, '#FF1493', 'Right Wrist', 6);
        drawPoseKeypoint(ctx, pose_result.right_shoulder_pos, '#1E90FF', 'Right Shoulder', 4);
        
        // Draw connecting line
        ctx.strokeStyle = 'rgba(255, 20, 147, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(pose_result.right_wrist_pos[0], pose_result.right_wrist_pos[1]);
        ctx.lineTo(pose_result.right_shoulder_pos[0], pose_result.right_shoulder_pos[1]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
}

/**
 * Draw a single pose keypoint
 */
function drawPoseKeypoint(ctx, pos, color, label, radius) {
    if (!pos || pos.length < 2) return;
    
    const x = pos[0];
    const y = pos[1];
    
    // Draw circle
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    
    // Draw outline
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 2;
    ctx.stroke();
    
    // Draw label
    if (debugMode && label) {
        ctx.fillStyle = 'white';
        ctx.font = 'bold 10px Arial';
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 3;
        ctx.strokeText(label, x + 10, y - 5);
        ctx.fillText(label, x + 10, y - 5);
    }
}

// ===================================================================
// ATTENDANCE FUNCTIONS
// ===================================================================

// Toggle attendance on/off
function toggleAttendance() {
    attendanceToggle = this.checked;
    
    if (attendanceToggle) {
        attendanceStatus.textContent = 'ON';
        attendanceStatus.className = 'badge bg-success';
        console.log('Attendance tracking enabled');
        
        // Clear previous day's tracking if it's a new day
        checkAndResetAttendance();
    } else {
        attendanceStatus.textContent = 'OFF';
        attendanceStatus.className = 'badge bg-secondary';
        console.log('Attendance tracking disabled');
    }
}

// Mark attendance for a student
async function markAttendance(studentId, studentName, section) {
    // Only proceed if attendance toggle is ON and student has valid ID
    if (!attendanceToggle) {
        console.log('Attendance toggle is OFF');
        return { success: false, reason: 'toggle_off' };
    }
    
    if (!studentId || studentId === 'N/A' || studentId === 'Unknown') {
        console.log(`Invalid student ID: ${studentId}`);
        return { success: false, reason: 'invalid_id' };
    }
    
    // Create unique key for today's attendance
    const today = new Date().toISOString().split('T')[0];
    const attendanceKey = `${studentId}_${today}`;
    
    // Keep syncing with server periodically so DB status remains accurate,
    // but throttle repeated recognition calls for the same student/day.
    const nowMs = Date.now();
    const lastRequestMs = attendanceLastRequestByKey.get(attendanceKey) || 0;
    if (nowMs - lastRequestMs < attendanceSyncCooldownMs) {
        return { success: true, reason: 'cooldown' };
    }
    attendanceLastRequestByKey.set(attendanceKey, nowMs);
    
    try {
        const response = await fetch('/api/mark_attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                student_id: studentId,
                student_name: studentName,
                section: section,
                date: today,
                status: 'Present'
            })
        });
        
        const result = await response.json();
        
        if (result.success) {
            // Mark as recorded for today
            markedAttendance.add(attendanceKey);
            
            // Store in localStorage for persistence across page reloads
            localStorage.setItem(`attendance_${attendanceKey}`, 'marked');
            
            // Update counter
            updateAttendanceCounter();
            
            console.log(`✅ Attendance SUCCESSFULLY marked for ${studentName} (${studentId})`);
                document.dispatchEvent(new CustomEvent('faceRecognitionAttendance', {
                    detail: {
                        studentId: studentId,
                        studentName: studentName,
                        section: section
                    }
                }));

            // Show toast notification when auto attendance is recorded.
            showAutoAttendanceToast(studentName, result.status || 'Present', result.message || 'Recorded');
            
            return { 
                success: true, 
                reason: 'marked',
                data: result 
            };
        } else {
            console.error(`❌ Failed to mark attendance for ${studentName}:`, result.message);
            
            // Show error notification
            showAttendanceNotification(studentName, false, result.message);
            
            return { 
                success: false, 
                reason: 'api_error',
                message: result.message 
            };
        }
    } catch (error) {
        console.error('❌ Error marking attendance:', error);
        
        // Show error notification
        showAttendanceNotification(studentName, false, 'Network error');
        
        return { 
            success: false, 
            reason: 'network_error',
            message: error.message 
        };
    }
}

function showAutoAttendanceToast(studentName, status = 'Present', message = '') {
    let container = document.getElementById('autoAttendanceToastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'autoAttendanceToastContainer';
        container.style.cssText = 'position: fixed; top: 82px; right: 20px; z-index: var(--z-tooltip); display: flex; flex-direction: column; gap: 10px; max-width: 360px; pointer-events: none;';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = 'attendance-toast';
    toast.innerHTML = `
        <div class="attendance-toast-content">
            <i class="fas fa-user-check attendance-toast-icon"></i>
            <div class="attendance-toast-text">
                <div class="attendance-toast-title">Auto Attendance Recorded</div>
                <div class="attendance-toast-name">${studentName} - ${status}</div>
                ${message ? `<div class="attendance-toast-message">${message}</div>` : ''}
            </div>
        </div>
    `;

    container.prepend(toast);

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => {
            if (toast.parentNode) {
                toast.remove();
            }
        }, 150);
    }, 2500);
}

// Show attendance notification
function showAttendanceNotification(studentName, success = true, message = '') {
    // Remove existing attendance notification
    const existingNotification = document.getElementById('attendanceNotification');
    if (existingNotification) {
        existingNotification.remove();
    }
    
    const icon = success ? 'fa-user-check' : 'fa-exclamation-triangle';
    const title = success ? 'Attendance Recorded' : 'Attendance Failed';
    const statusClass = success ? 'success' : 'error';
    
    // Create notification element using CSS classes
    const notification = document.createElement('div');
    notification.id = 'attendanceNotification';
    notification.className = `attendance-notification ${statusClass}`;
    notification.innerHTML = `
        <div class="attendance-notification-content">
            <i class="fas ${icon} attendance-notification-icon"></i>
            <div class="attendance-notification-text">
                <div class="attendance-notification-title">${title}</div>
                <div class="attendance-notification-detail">
                    ${studentName}
                    ${message ? `<br><small>${message}</small>` : ''}
                </div>
            </div>
        </div>
    `;
    
    document.body.appendChild(notification);
    
    // Auto-remove after appropriate time
    setTimeout(() => {
        if (notification.parentNode) {
            notification.remove();
        }
    }, success ? 2000 : 4000);
}

// Add attendance status indicator
function addAttendanceStatusIndicator() {
    const statusHTML = `
        <div id="attendanceStatusBar" class="attendance-status-bar">
            <div class="attendance-status-info">
                <div class="attendance-status-line"><i class="fas fa-calendar-check me-2"></i>Today's Attendance</div>
                <div class="attendance-status-line" id="attendanceCounter">Marked: <span id="markedCount">0</span></div>
            </div>
            <button onclick="showAttendanceSummary()" class="btn btn-sm btn-info" title="View attendance summary">
                <i class="fas fa-list"></i>
            </button>
            <button onclick="showConsecutiveAbsenceNotifications()" class="btn btn-sm btn-warning" title="3 consecutive absents">
                <i class="fas fa-bell"></i>
            </button>
        </div>
    `;
    
    // Add to body
    document.body.insertAdjacentHTML('beforeend', statusHTML);
    updateAttendanceCounter();
}

// Show attendance summary - UPDATED with current section filtering
async function showAttendanceSummary() {
    try {
        const response = await fetch('/api/today_attendance');
        const result = await response.json();
        
        if (result.success) {
            // Get current year and section from UI
            const currentSection = getCurrentSection();
            const currentGrade = getCurrentGrade();

            // Filter attendance list by current year and section
            let filteredAttendanceList = result.attendance_list || [];
            if (currentSection || currentGrade) {
                filteredAttendanceList = filteredAttendanceList.filter(student => {
                    const matchSection = currentSection ? String(student.section || '').trim() === currentSection : true;
                    const matchGrade = currentGrade ? String(student.grade_level || student.grade || '').trim() === currentGrade : true;
                    return matchSection && matchGrade;
                });
            }

            const statusSummary = result.status_summary || {};
            const presentCount = filteredAttendanceList.filter(s => s.status === 'Present').length;
            const totalCount = filteredAttendanceList.length;
            
            // Compose badge for year and section
            let badgeText = '';
            if (currentGrade) badgeText += currentGrade + ' ';
            if (currentSection) badgeText += currentSection;

            const modalHTML = `
                <div class="modal fade" id="attendanceSummaryModal" tabindex="-1">
                    <div class="modal-dialog modal-xl">
                        <div class="modal-content">
                            <div class="modal-header bg-primary text-white">
                                <h5 class="modal-title">
                                    <i class="fas fa-clipboard-list me-2"></i>
                                    Attendance Summary
                                    ${badgeText ? `<span class='badge bg-info ms-2'>${badgeText.trim()}</span>` : ''}
                                </h5>
                                <button type="button" class="btn btn-success" style="padding: 0.6rem 1.5rem;" onclick="exportAttendance()" id="exportAttendanceBtn">
                                    <span class="spinner-border spinner-border-sm me-2" style="display:none;" role="status" aria-hidden="true" id="exportAttendanceSpinner"></span>
                                    <i class="fas fa-download me-2"></i>Export
                                </button>
                                <button id="notifyAbsenteesBtn" type="button" class="btn btn-warning" style="padding: 0.6rem 1.5rem; margin-left: 0.5rem;">
                                    <i class="fas fa-bell me-2"></i>Notify Absentees
                                </button>
                                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body">
                                <div class="alert alert-success" style="padding: 1.25rem; font-size: 1.1rem; border-radius: 8px;">
                                    <i class="fas fa-calendar-check me-2"></i>
                                    Date: ${result.date} | Present: ${presentCount} / ${totalCount}
                                </div>

                                <div class="d-flex flex-wrap gap-2 mb-3">
                                    <span class="badge bg-success">Present: ${filteredAttendanceList.filter(s => s.status === 'Present').length}</span>
                                    <span class="badge bg-secondary">Absent: ${filteredAttendanceList.filter(s => s.status === 'Absent').length}</span>
                                    <span class="badge bg-warning text-dark">Late: ${filteredAttendanceList.filter(s => s.status === 'Late').length}</span>
                                    <span class="badge bg-info text-dark">Excused: ${filteredAttendanceList.filter(s => s.status === 'Excused').length}</span>
                                </div>
                                
                                <div class="table-responsive">
                                    <table class="table table-hover">
                                        <thead class="table-light">
                                            <tr>
                                                <th style="padding: 1rem;">#</th>
                                                <th style="padding: 1rem;">Student Name</th>
                                                <th style="padding: 1rem;">Student ID</th>
                                                <th style="padding: 1rem;">College</th>
                                                <th style="padding: 1rem;">Department</th>
                                                <th style="padding: 1rem;">Level</th>
                                                <th style="padding: 1rem;">Section</th>
                                                <th style="padding: 1rem;">Status</th>
                                             </tr>
                                        </thead>
                                        <tbody style="font-size: 1rem;">
                                            ${filteredAttendanceList.length > 0 ? 
                                                filteredAttendanceList.map((student, index) => `
                                                    <tr>
                                                        <td style="padding: 0.9rem;">${index + 1}</td>
                                                        <td style="padding: 0.9rem;">${student.name}</td>
                                                        <td style="padding: 0.9rem;"><span class="badge bg-info" style="font-size: 0.9rem; padding: 0.4rem 0.8rem;">${student.student_id}</span></td>
                                                        <td style="padding: 0.9rem;">${student.college || '-'}</td>
                                                        <td style="padding: 0.9rem;">${student.department || '-'}</td>
                                                        <td style="padding: 0.9rem;">${student.grade_level || '-'}</td>
                                                        <td style="padding: 0.9rem;"><span class="badge bg-secondary" style="font-size: 0.9rem; padding: 0.4rem 0.8rem;">${student.section}</span></td>
                                                        <td style="padding: 0.9rem;">
                                                            <span class="badge ${
                                                                student.status === 'Present' ? 'bg-success' :
                                                                student.status === 'Late' ? 'bg-warning text-dark' :
                                                                student.status === 'Excused' ? 'bg-info text-dark' :
                                                                'bg-secondary'
                                                            }">${student.status || ''}</span
                                                        </td>
                                                    </tr>
                                                `).join('') : 
                                                `<tr><td colspan="8" class="text-center text-muted">No attendance records for today</td></tr>`
                                            }
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <div class="modal-footer" style="padding: 1.5rem;">
                                <button type="button" class="btn btn-secondary" style="padding: 0.6rem 1.5rem;" data-bs-dismiss="modal">Close</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;
            
            // Remove existing modal
            const existingModal = document.getElementById('attendanceSummaryModal');
            if (existingModal) existingModal.remove();
            
            // Add modal to DOM
            document.body.insertAdjacentHTML('beforeend', modalHTML);

            const notifyAbsenteesBtn = document.getElementById('notifyAbsenteesBtn');
            if (notifyAbsenteesBtn) {
                notifyAbsenteesBtn.addEventListener('click', showConsecutiveAbsenceNotifications);
            }
            
            // Show modal
            const attendanceModal = new bootstrap.Modal(document.getElementById('attendanceSummaryModal'));
            attendanceModal.show();
        }
    } catch (error) {
        console.error('Error fetching attendance summary:', error);
        showNotification('Error loading attendance summary', 'error');
    }
}

async function showConsecutiveAbsenceNotifications() {
    try {
        const response = await fetch('/api/consecutive_absentees?days=2');
        const result = await response.json();

        if (!result.success) {
            throw new Error(result.message || 'Unable to load consecutive absentees');
        }

        const students = Array.isArray(result.students) ? result.students : [];
        const twoDayCount = students.filter(student => Number(student.absence_streak || 0) === 2).length;
        const threePlusCount = students.filter(student => Number(student.absence_streak || 0) >= 3).length;
        const modalHTML = `
            <div class="modal fade" id="consecutiveAbsenceModal" tabindex="-1">
                <div class="modal-dialog modal-lg">
                    <div class="modal-content" style="border-radius: 12px;">
                        <div class="modal-header bg-warning text-dark">
                            <h5 class="modal-title">
                                <i class="fas fa-bell me-2"></i>
                                Consecutive Absents Notification (2+ Days)
                            </h5>
                            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                        </div>
                        <div class="modal-body">
                            <div class="alert alert-warning">
                                <strong>Total Students:</strong> ${Number(result.count || 0)}
                                <span class="ms-3"><i class="fas fa-exclamation-triangle text-warning me-1"></i>2 days: ${twoDayCount}</span>
                                <span class="ms-3"><i class="fas fa-radiation text-danger me-1"></i>3+ days: ${threePlusCount}</span>
                            </div>
                            <div class="table-responsive">
                                <table class="table table-hover align-middle">
                                    <thead class="table-light">
                                        <tr>
                                            <th>#</th>
                                            <th>Warning</th>
                                            <th>Student Name</th>
                                            <th>Student ID</th>
                                            <th>Section</th>
                                            <th>Absence Streak</th>
                                            <th>Latest Absent Dates</th>
                                            <th>Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${students.length > 0
                                            ? students.map((student, index) => `
                                                <tr>
                                                    <td>${index + 1}</td>
                                                    <td>
                                                        ${Number(student.absence_streak || 0) >= 3
                                                            ? '<i class="fas fa-radiation text-danger" title="High risk: 3+ consecutive absences"></i>'
                                                            : '<i class="fas fa-exclamation-triangle text-warning" title="Warning: 2 consecutive absences"></i>'
                                                        }
                                                    </td>
                                                    <td>${student.name || '-'}</td>
                                                    <td><span class="badge bg-secondary">${student.student_id || '-'}</span></td>
                                                    <td>${student.section || '-'}</td>
                                                    <td>
                                                        <span class="badge ${Number(student.absence_streak || 0) >= 3 ? 'bg-danger' : 'bg-warning text-dark'}" data-role="streak-value">
                                                            ${Number(student.absence_streak || 0)} days
                                                        </span>
                                                    </td>
                                                    <td>${Array.isArray(student.streak_dates) && student.streak_dates.length ? student.streak_dates.slice(0, 3).join(', ') : '-'}</td>
                                                    <td>
                                                        ${Number(student.absence_streak || 0) >= 3
                                                            ? `<div class="d-flex gap-1">
                                                                <button type="button" class="btn btn-sm btn-info js-consecutive-action" data-action="excuse" data-student-id="${encodeURIComponent(String(student.student_id || ''))}">Excused</button>
                                                                <button type="button" class="btn btn-sm btn-outline-secondary js-consecutive-action" data-action="dismiss" title="Dismiss warning">X</button>
                                                            </div>`
                                                            : '<span class="text-muted small">-</span>'
                                                        }
                                                    </td>
                                                </tr>
                                            `).join('')
                                            : '<tr><td colspan="8" class="text-center text-muted">No students with 2 or more consecutive absences.</td></tr>'
                                        }
                                    </tbody>
                                </table>
                            </div>
                        </div>
                        <div class="modal-footer">
                            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Close</button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const existingModal = document.getElementById('consecutiveAbsenceModal');
        if (existingModal) existingModal.remove();

        document.body.insertAdjacentHTML('beforeend', modalHTML);
        const modalEl = document.getElementById('consecutiveAbsenceModal');
        const absenceModal = new bootstrap.Modal(modalEl);

        const tbody = modalEl ? modalEl.querySelector('tbody') : null;
        if (tbody) {
            tbody.addEventListener('click', handleConsecutiveAbsenceAction);
        }

        if (modalEl) {
            modalEl.addEventListener('hidden.bs.modal', () => {
                if (tbody) {
                    tbody.removeEventListener('click', handleConsecutiveAbsenceAction);
                }
                modalEl.remove();
            }, { once: true });
        }

        absenceModal.show();
    } catch (error) {
        console.error('Error fetching consecutive absentees:', error);
        showNotification('Error loading consecutive absentees', 'error');
    }
}

async function handleConsecutiveAbsenceAction(event) {
    const button = event.target.closest('.js-consecutive-action');
    if (!button) return;

    const row = button.closest('tr');
    if (!row) return;

    const action = button.dataset.action;

    if (action === 'dismiss') {
        row.remove();
        return;
    }

    if (action !== 'excuse') return;

    const studentId = decodeURIComponent(String(button.dataset.studentId || '').trim());
    const studentName = String(row.children[2]?.textContent || '').trim() || studentId;

    if (!studentId) {
        showNotification('Student ID is missing.', 'error');
        return;
    }

    button.disabled = true;
    button.textContent = 'Saving...';

    try {
        const response = await fetch('/update_attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                student_id: studentId,
                status: 'Excused'
            })
        });

        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || 'Failed to update attendance status');
        }

        const warningCell = row.children[1];
        if (warningCell) {
            warningCell.innerHTML = '<i class="fas fa-check-circle text-info" title="Marked as excused"></i>';
        }

        const streakBadge = row.querySelector('[data-role="streak-value"]');
        if (streakBadge) {
            streakBadge.className = 'badge bg-info text-dark';
            streakBadge.textContent = 'Excused';
        }

        const actionCell = row.children[7];
        if (actionCell) {
            actionCell.innerHTML = '<span class="badge bg-info text-dark">Excused</span>';
        }

        showNotification(`${studentName} marked as Excused`, 'success');
    } catch (error) {
        console.error('Failed to mark consecutive absence as excused:', error);
        button.disabled = false;
        button.textContent = 'Excused';
        showNotification(error.message || 'Unable to mark as Excused.', 'error');
    }
}

// Export attendance function
async function exportAttendance() {
    const btn = document.getElementById('exportAttendanceBtn');
    const spinner = document.getElementById('exportAttendanceSpinner');
    const modalBody = document.querySelector('#attendanceSummaryModal .modal-body');
    const tableDiv = modalBody ? modalBody.querySelector('.table-responsive') : null;
    if (tableDiv) tableDiv.style.display = 'none';
    if (spinner) spinner.style.display = '';
    if (btn) btn.disabled = true;

    // Build CSV from table
    const rows = [];
    const table = document.querySelector('#attendanceSummaryModal table tbody');
    const csvEscape = (value) => {
        const text = String(value ?? "").replace(/"/g, '""');
        return `"${text}"`;
    };
    if (table) {
        table.querySelectorAll('tr').forEach(row => {
            const cells = row.querySelectorAll('td');
            if (cells.length >= 8) {
                const rowData = [
                    cells[0].textContent.trim(),
                    cells[1].textContent.trim(),
                    cells[2].querySelector('.badge')?.textContent?.trim() || cells[2].textContent.trim(),
                    cells[3].textContent.trim(),
                    cells[4].textContent.trim(),
                    cells[5].textContent.trim(),
                    cells[6].querySelector('.badge')?.textContent?.trim() || cells[6].textContent.trim(),
                    cells[7].querySelector('.badge')?.textContent?.trim() || cells[7].textContent.trim(),
                ];
                rows.push(rowData.map(csvEscape).join(','));
            }
        });
    }
    let resultMsg = '';
    if (rows.length > 0) {
        const csvContent = ["No.,Name,Student ID,College,Department,Level,Section,Status", ...rows].join("\n");
        try {
            const response = await fetch('/send-score-attendance-csv', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    csv_content: csvContent,
                    filename: `attendance_${new Date().toISOString().split('T')[0]}.csv`
                })
            });
            const result = await response.json();
            resultMsg = result.message || (result.success ? 'Attendance CSV sent to your email!' : 'Failed to send attendance email.');
            if (result.success) {
                showNotification(resultMsg, 'success');
            } else {
                showNotification(resultMsg, 'error');
            }
        } catch (error) {
            showNotification('Error sending attendance email.', 'error');
        }
    } else {
        showNotification('No attendance data to export.', 'error');
    }
    // Hide spinner, show table
    if (spinner) spinner.style.display = 'none';
    if (btn) btn.disabled = false;
    if (tableDiv) tableDiv.style.display = '';
}

// Test the attendance API directly
async function testAttendanceAPI() {
    const testData = {
        student_id: 'TEST123',
        student_name: 'Test Student',
        section: 'Test Section',
        date: new Date().toISOString().split('T')[0],
        status: 'Present'
    };
    
    console.log('Testing attendance API with:', testData);
    
    try {
        const response = await fetch('/api/mark_attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(testData)
        });
        
        const result = await response.json();
        console.log('API Response:', result);
        
        if (result.success) {
            showNotification(`✅ Test successful!\n${result.message}`, 'success');
        } else {
            showNotification(`❌ Test failed:\n${result.message}`, 'error');
        }
    } catch (error) {
        console.error('Test error:', error);
        showNotification(`❌ Network error: ${error.message}`, 'error');
    }
}

// ===================================================================
// SECTION MANAGEMENT
// ===================================================================

// Load sections from API
async function loadSections() {
    try {
        const response = await fetch('/api/sections');
        const data = await response.json();
        availableSections = data.sections;
        
        sectionFilter.innerHTML = '<option value="">All Sections (Full Database Search)</option>';
        
        // Add existing sections
        data.sections.forEach(section => {
            const option = document.createElement('option');
            option.value = section.name;
            option.textContent = `${section.name} (${section.person_count} persons)`;
            sectionFilter.appendChild(option);
        });
        
        // Load section persons count
        updateSectionInfo();
        
        // After loading sections, check if we have a current class section to select
        const current = await getCurrentClassFromSession();
        if (current && current.section) {
            selectSectionInFilter(current.section);
        }
    } catch (error) {
        console.error('Error loading sections:', error);
    }
}

function refreshSections() {
    loadSections();
}

// Handle section filter change
function handleSectionChange() {
    selectedSection = this.value;
    updateSectionInfo();
    loadLiveRecitationPoints();
    
    // Clear current results if section changed
    resetRecognitionResults();
}

// Update section info display
function updateSectionInfo() {
    if (!selectedSection) {
        selectedSectionInfo.textContent = 'All Sections';
        selectedSectionInfo.className = 'section-badge';
        sectionPersonCount.textContent = 'All persons';
        searchSpeed.textContent = enableTracking ? 'Optimized search' : 'Full search';
    } else {
        selectedSectionInfo.textContent = selectedSection;
        selectedSectionInfo.className = 'section-badge';
        
        // Get person count for selected section
        const selectedSectionData = availableSections.find(s => s.name === selectedSection);
        if (selectedSectionData) {
            sectionPersonCount.textContent = `${selectedSectionData.person_count} persons`;
            searchSpeed.textContent = enableTracking ? 'Optimized search' : 'Section search';
        } else {
            sectionPersonCount.textContent = '0 persons';
            searchSpeed.textContent = 'Section empty';
        }
    }
}

// Get current class from session
async function getCurrentClassFromSession() {
    try {
        const response = await fetch("/get-current-class");
        if (!response.ok) {
            throw new Error("Failed to fetch current class");
        }

        const data = await response.json();
        return data;
    } catch (error) {
        console.error("Error getting current class from session:", error);
        return null;
    }
}

// Load current class info - UPDATED with filter updates
async function loadCurrentClass() {
    const current = await getCurrentClassFromSession();

    if (current) {
        console.log("Grade:", current.grade);
        console.log("Section:", current.section);
        console.log("Subject:", current.subject);
        
        document.getElementById("currentGrade").textContent = current.grade || '';
        document.getElementById("currentSection").textContent = current.section || '';
        document.getElementById("currentSubject").textContent = current.subject || '';

        // Update all filters with the new section
        updateAllSectionFilters();

        // Select the section in the sectionFilter dropdown if it exists
        selectSectionInFilter(current.section);
    }

    loadLiveRecitationPoints();
}

function renderRecitationLeaderboard(rows = []) {
    const container = document.getElementById('recitationLeaderboard');
    if (!container) return;

    if (!rows.length) {
        container.innerHTML = '<div class="text-center text-muted small py-2">No recitation points yet for this filter.</div>';
        return;
    }

    container.innerHTML = rows.slice(0, 12).map((row, index) => `
        <div class="recitation-row">
            <div class="small">
                <span class="text-muted me-1">#${index + 1}</span>
                <strong>${row.name || row.student_id || 'Unknown'}</strong>
                <div class="text-muted" style="font-size: 0.72rem;">${row.section || '-'}</div>
            </div>
            <div class="recitation-points">${Number(row.total_points || 0)} pts</div>
        </div>
    `).join('');
}

async function loadLiveRecitationPoints() {
    const container = document.getElementById('recitationLeaderboard');
    if (!container) return;

    const subject = (document.getElementById('currentSubject')?.textContent || '').trim();
    const params = new URLSearchParams();

    if (selectedSection) {
        params.set('section', selectedSection);
    }
    if (subject && subject.toUpperCase() !== 'SUBJECT') {
        params.set('subject', subject);
    }

    container.innerHTML = '<div class="text-center text-muted small py-2">Loading...</div>';

    try {
        const response = await fetch(`/api/live-recitation-points?${params.toString()}`);
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Unable to load recitation totals');
        }

        renderRecitationLeaderboard(data.rows || []);
    } catch (error) {
        console.error('Failed to load live recitation points:', error);
        container.innerHTML = '<div class="text-center text-danger small py-2">Failed to load recitation totals.</div>';
    }
}

function selectSectionInFilter(sectionName) {
    setTimeout(() => {
        const sectionFilter = document.getElementById('sectionFilter');
        if (!sectionFilter) {
            console.warn('sectionFilter element not found');
            return;
        }
        
        for (let i = 0; i < sectionFilter.options.length; i++) {
            const option = sectionFilter.options[i];
            if (option.value === sectionName) {
                sectionFilter.selectedIndex = i;
                selectedSection = sectionName;
                console.log(`Auto-selected section: ${sectionName}`);
                updateSectionInfo();
                break;
            }
        }
    }, 100);
}

// ===================================================================
// CAMERA FUNCTIONS
// ===================================================================

async function startCamera() {
    try {
        // Stop any existing streams
        if (currentStream) {
            currentStream.getTracks().forEach(track => track.stop());
            currentStream = null;
        }
        if (currentStreamB) {
            currentStreamB.getTracks().forEach(track => track.stop());
            currentStreamB = null;
        }

        // Enumerate devices and prioritize physical cameras over virtual webcams.
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter(d => d.kind === 'videoinput');
        let physicalInputs = videoInputs.filter(d => !isVirtualCameraLabel(d.label));
        if (physicalInputs.length === 0) {
            physicalInputs = videoInputs;
        }

        const preferred1 = localStorage.getItem(preferredCam1StorageKey);
        const preferred2 = localStorage.getItem(preferredCam2StorageKey);

        if (preferred1) {
            physicalInputs.sort((a, b) => {
                if (a.deviceId === preferred1) return -1;
                if (b.deviceId === preferred1) return 1;
                return 0;
            });
        }

        let selectedA = physicalInputs[0] || null;
        let selectedB = null;

        if (physicalInputs.length >= 2) {
            if (preferred2) {
                const preferredSecondary = physicalInputs.find(d => d.deviceId === preferred2 && d.deviceId !== (selectedA && selectedA.deviceId));
                if (preferredSecondary) {
                    selectedB = preferredSecondary;
                }
            }
            if (!selectedB) {
                selectedB = physicalInputs.find(d => !selectedA || d.deviceId !== selectedA.deviceId) || null;
            }
        }

        if (swapCameraMapping && selectedA && selectedB) {
            const temp = selectedA;
            selectedA = selectedB;
            selectedB = temp;
        }

        let dualCameraSuccess = false;
        
        if (video2 && selectedA && selectedB) {
            const idA = selectedA.deviceId;
            const idB = selectedB.deviceId;

            try {
                const opened = await openDualStreamsWithCommonPreset(idA, idB);
                const streamA = opened.streamA;
                const streamB = opened.streamB;

                video.srcObject = streamA;
                video2.srcObject = streamB;
                currentStream = streamA;
                currentStreamB = streamB;

                // Wait for both to be ready
                await Promise.all([
                    new Promise((resolve) => { video.onloadedmetadata = () => { video.play(); resolve(); }; }),
                    new Promise((resolve) => { video2.onloadedmetadata = () => { video2.play(); resolve(); }; })
                ]);

                localStorage.setItem(preferredCam1StorageKey, idA);
                localStorage.setItem(preferredCam2StorageKey, idB);

                // Resize overlays after both streams start
                resizeCanvasToVideo();
                if (noCamera2Div) noCamera2Div.style.display = 'none';
                dualCameraSuccess = true;
            } catch (dualError) {
                console.warn('[Camera] Dual camera setup failed, falling back to single camera mode:', dualError);
            }
        }
        
        if (!dualCameraSuccess) {
            // Fallback to single camera
            const openedSingle = selectedA
                ? await openSingleStreamBestPreset(selectedA.deviceId)
                : {
                    stream: await navigator.mediaDevices.getUserMedia({
                        video: { ...CAMERA_CAPTURE_CONSTRAINTS, facingMode: 'user' },
                        audio: false
                    }),
                    preset: null
                };

            const stream = openedSingle.stream;

            video.srcObject = stream;
            currentStream = stream;
            if (selectedA) {
                localStorage.setItem(preferredCam1StorageKey, selectedA.deviceId);
            }
            if (noCamera2Div) {
                noCamera2Div.style.display = video2 ? 'flex' : 'none';
            }

            // Wait for video to be ready
            await new Promise((resolve) => {
                video.onloadedmetadata = () => {
                    video.play();
                    resizeCanvasToVideo();
                    resolve();
                };
            });
        }
        
        return true;
    } catch (error) {
        console.error('Camera error:', error);
        return false;
    }
}

function stopCamera() {
    stopStreamHealthWatchdog();

    if (currentStream) {
        currentStream.getTracks().forEach(track => track.stop());
        currentStream = null;
    }
    if (currentStreamB) {
        currentStreamB.getTracks().forEach(track => track.stop());
        currentStreamB = null;
    }

    if (video) {
        video.srcObject = null;
    }
    if (video2) {
        video2.srcObject = null;
    }
    
    // Reset hand detection errors when stopping camera
    resetHandDetectionErrors('A');
    resetHandDetectionErrors('B');
}

function applyVideoContainerAspect(videoEl) {
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return;

    const container = videoEl.closest('.video-container');
    if (!container) return;

    container.style.aspectRatio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
}

function resizeCanvasToVideo() {
    function resizeFor(videoEl, overlayEl, retryAttempt = 0) {
        if (!videoEl || !overlayEl) return;

        applyVideoContainerAspect(videoEl);

        const containerWidth = Math.round(videoEl.clientWidth || 0);
        const containerHeight = Math.round(videoEl.clientHeight || 0);
        const hasVideoDimensions = !!(videoEl.videoWidth && videoEl.videoHeight);

        if (!hasVideoDimensions || !containerWidth || !containerHeight) {
            // Video metadata can lag after stream start; retry briefly to avoid stale overlay size.
            if (retryAttempt < 15) {
                window.setTimeout(() => resizeFor(videoEl, overlayEl, retryAttempt + 1), 60);
            }
            return;
        }

        const videoAspect = videoEl.videoWidth / videoEl.videoHeight;
        const containerAspect = containerWidth / containerHeight;

        let displayWidth;
        let displayHeight;
        let offsetX = 0;
        let offsetY = 0;

        if (containerAspect > videoAspect) {
            displayHeight = containerHeight;
            displayWidth = Math.round(displayHeight * videoAspect);
            offsetX = Math.round((containerWidth - displayWidth) / 2);
        } else {
            displayWidth = containerWidth;
            displayHeight = Math.round(displayWidth / videoAspect);
            offsetY = Math.round((containerHeight - displayHeight) / 2);
        }

        overlayEl.style.left = `${offsetX}px`;
        overlayEl.style.top = `${offsetY}px`;
        overlayEl.style.width = `${displayWidth}px`;
        overlayEl.style.height = `${displayHeight}px`;

        overlayEl.width = displayWidth;
        overlayEl.height = displayHeight;

        if (debugMode) {
            console.log(`[Canvas] Resized overlay to display: ${displayWidth}x${displayHeight}, offset(${offsetX},${offsetY}), src:${videoEl.videoWidth}x${videoEl.videoHeight}`);
        }
    }

    // Resize primary overlays
    resizeFor(video, overlay);
    resizeFor(video, overlayHands);
    // Resize secondary overlays if present
    if (video2 && overlay2) {
        resizeFor(video2, overlay2);
        resizeFor(video2, overlayHands2);
    }
}

// Validate video element before processing
function isVideoElementValid(videoEl, cameraLabel = 'A') {
    if (!videoEl) {
        if (debugMode) console.warn(`[MediaPipe] Video element ${cameraLabel} is null`);
        return false;
    }
    
    // Check readyState
    if (videoEl.readyState !== videoEl.HAVE_ENOUGH_DATA) {
        if (debugMode) console.warn(`[MediaPipe] Video ${cameraLabel} readyState not HAVE_ENOUGH_DATA (${videoEl.readyState})`);
        return false;
    }
    
    // Check video dimensions
    if (!videoEl.videoWidth || !videoEl.videoHeight || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
        if (debugMode) console.warn(`[MediaPipe] Video ${cameraLabel} has invalid dimensions: ${videoEl.videoWidth}x${videoEl.videoHeight}`);
        return false;
    }
    
    // Check if video track is alive
    const tracks = videoEl.srcObject?.getVideoTracks?.();
    if (!tracks || tracks.length === 0 || tracks.some(t => t.readyState !== 'live')) {
        if (debugMode) console.warn(`[MediaPipe] Video ${cameraLabel} track is not live`);
        return false;
    }
    
    return true;
}

// Reset error count for a camera
function resetHandDetectionErrors(cameraLabel) {
    handDetectionErrorCountByCamera[cameraLabel] = 0;
    handDetectionDisabledByCamera[cameraLabel] = false;
}

// Handle hand detection error with recovery
function handleHandDetectionError(cameraLabel, err) {
    handDetectionErrorCountByCamera[cameraLabel] = (handDetectionErrorCountByCamera[cameraLabel] || 0) + 1;
    
    console.error(`MediaPipe send error (${cameraLabel}):`, err, `(${handDetectionErrorCountByCamera[cameraLabel]} consecutive)`);
    
    // If too many consecutive errors, disable hand detection for this camera
    if (handDetectionErrorCountByCamera[cameraLabel] >= HAND_DETECTION_MAX_CONSECUTIVE_ERRORS) {
        handDetectionDisabledByCamera[cameraLabel] = true;
        console.warn(`[MediaPipe] Hand detection disabled for camera ${cameraLabel} due to repeated errors`);
        
        // Clear any detected hands for this camera
        if (cameraLabel === 'B') {
            detectedHandsB = [];
            handBoundingBoxesB = [];
        } else {
            detectedHandsA = [];
            handBoundingBoxesA = [];
        }
    }
}

// Process video frames for hand detection
async function processHandDetection() {
    if (!cameraActive || !handsInitialized || !enableHandDetection) {
        if (cameraActive && enableHandDetection) {
            // Continue checking even if not initialized yet
            requestAnimationFrame(processHandDetection);
        }
        return;
    }
    
    // Process camera A (primary)
    if (isVideoElementValid(video, 'A') && handsA && !handDetectionDisabledByCamera.A) {
        try {
            await handsA.send({ image: video });
            // Success: reset error count
            resetHandDetectionErrors('A');
        } catch (err) {
            handleHandDetectionError('A', err);
        }
    }

    // Process camera B (secondary) if available and not disabled
    if (video2 && !handDetectionDisabledByCamera.B && isVideoElementValid(video2, 'B') && handsB) {
        try {
            await handsB.send({ image: video2 });
            // Success: reset error count
            resetHandDetectionErrors('B');
        } catch (err) {
            handleHandDetectionError('B', err);
        }
    }
    
    // Continue processing
    if (cameraActive) {
        requestAnimationFrame(processHandDetection);
    }
}

// Toggle camera
async function toggleCamera() {
    if (!cameraActive) {
        const success = await startCamera();
        if (success) {
            // Reset hand detection errors for new camera session
            resetHandDetectionErrors('A');
            resetHandDetectionErrors('B');
            
            cameraActive = true;
            toggleCameraBtn.innerHTML = '<i class="fas fa-pause me-2"></i>Stop Camera';
            toggleCameraBtn.classList.remove('btn-primary');
            toggleCameraBtn.classList.add('btn-danger');
            noCameraDiv.style.display = 'none';
            
            // Generate new session ID if not exists
            if (!sessionId) {
                sessionId = generateSessionId();
                sessionIdEl.textContent = sessionId.substr(0, 12) + '...';
            }
            
            // Start recognition if auto is enabled
            if (autoRecognition) {
                startRecognition();
            }
            
            // Start hand detection processing
            if (enableHandDetection && handsInitialized) {
                processHandDetection();
            }

            startStreamHealthWatchdog();
        } else {
            noCameraDiv.style.display = 'flex';
        }
    } else {
        stopCamera();
        cameraActive = false;
        toggleCameraBtn.innerHTML = '<i class="fas fa-play me-2"></i>Start Camera';
        toggleCameraBtn.classList.remove('btn-danger');
        toggleCameraBtn.classList.add('btn-primary');
        
        // Stop recognition
        stopRecognition();
        
        // Clear all overlay layers
        clearAllOverlays();
        
        // Reset counters
        resetRecognitionResults();
    }
}

// Retry camera
async function retryCamera() {
    noCameraDiv.style.display = 'none';
    if (noCamera2Div) noCamera2Div.style.display = 'none';
    const success = await startCamera();
    if (success) {
        // Reset hand detection errors for retry
        resetHandDetectionErrors('A');
        resetHandDetectionErrors('B');
        
        cameraActive = true;
        toggleCameraBtn.innerHTML = '<i class="fas fa-pause me-2"></i>Stop Camera';
        toggleCameraBtn.classList.remove('btn-primary');
        toggleCameraBtn.classList.add('btn-danger');
        
        if (autoRecognition) {
            startRecognition();
        }
        
        // Start hand detection processing
        if (enableHandDetection && handsInitialized) {
            processHandDetection();
        }

        startStreamHealthWatchdog();
    } else {
        if (noCamera2Div && video2) noCamera2Div.style.display = 'flex';
    }
}

// Auto recognition toggle
function toggleAutoRecognition(e) {
    autoRecognition = e.target.checked;
    if (cameraActive) {
        if (autoRecognition) {
            startRecognition();
        } else {
            stopRecognition();
        }
    }
}

// ===================================================================
// TRACKING FUNCTIONS
// ===================================================================

// Handle tracking toggle
function toggleTracking() {
    enableTracking = this.checked;
    trackingStatus.textContent = enableTracking ? 'Tracking ON' : 'Tracking OFF';
    trackingStatus.className = enableTracking ? 'tracking-badge' : 'badge bg-secondary';
    
    if (!enableTracking) {
        // Clear tracking if disabled
        clearTracking();
    }
}

// Handle hand detection toggle
function toggleHandDetection() {
    enableHandDetection = this.checked;
    if (!enableHandDetection) {
        // Close any active modal
        if (currentModalTrackId) {
            modal.hide();
        }
        // Clear hand detections
        detectedHandsA = [];
        detectedHandsB = [];
        handBoundingBoxesA = [];
        handBoundingBoxesB = [];
        trackingStats.handCount = 0;
        if (handCountEl) handCountEl.textContent = '0';
        if (detectedHandsEl) detectedHandsEl.textContent = '0';
        clearOverlayCanvas(overlayHands);
        clearOverlayCanvas(overlayHands2);
    } else {
        // Start hand detection if camera is active
        if (cameraActive && handsInitialized) {
            processHandDetection();
        }
    }
}

// Handle debug mode toggle
function toggleDebugMode() {
    debugMode = this.checked;
}

// Clear tracking
async function clearTracking() {
    if (!sessionId) return;
    
    try {
        const response = await fetch('/api/clear_tracking', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_id: sessionId })
        });
        
        const result = await response.json();
        if (result.success) {
            // Save recognition counters before reset (they persist across tracking clears)
            const savedCounterA = trackingStats.recognitionCallsA || 0;
            const savedCounterB = trackingStats.recognitionCallsB || 0;
            
            // Reset tracking stats (but NOT recognition counters)
            trackingStats = {
                totalFrames: 0,
                recognitionCalls: 0,
                recognitionCallsA: savedCounterA,  // PRESERVE this
                recognitionCallsB: savedCounterB,  // PRESERVE this
                trackedFaces: 0,
                activeTracks: 0,
                handCount: 0
            };
            
            // Generate new session ID
            sessionId = generateSessionId();
            sessionIdEl.textContent = sessionId.substr(0, 12) + '...';
            
            // Update UI
            updateTrackingStats([]);
            handCountEl.textContent = '0';
            detectedHandsEl.textContent = '0';
            alert('Tracking cleared successfully!');
        }
    } catch (error) {
        console.error('Error clearing tracking:', error);
    }
}

// ===================================================================
// FACE RECOGNITION FUNCTIONS
// ===================================================================

// Manual recognition
async function recognizeFrame() {
    if (!cameraActive) return;

    // Helper to capture and send frame for a given video element and camera id
    async function captureAndSend(videoEl, cameraId) {
        if (cameraId === 'A' && isProcessingA) return null;
        if (cameraId === 'B' && isProcessingB) return null;
        if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return null;
        const startTime = performance.now();

        if (cameraId === 'A') isProcessingA = true;
        if (cameraId === 'B') isProcessingB = true;

        // Create canvas and capture frame
        const canvas = document.createElement('canvas');
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        const ctx = canvas.getContext('2d');

        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

        const imageData = canvas.toDataURL('image/jpeg', 0.8);

        const requestData = {
            image: imageData,
            session_id: enableTracking ? (cameraId === 'B' ? sessionIdB : sessionIdA) : null,
            enable_hand_detection: enableHandDetection,
            camera: cameraId
        };
        if (selectedSection) requestData.section = selectedSection;

        trackingStats.totalFrames++;
        try {
            const response = await fetch('/api/recognize_face', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestData)
            });
            const result = await response.json();
            if (result.success) {
                // Counter is incremented in WebSocket handler (line 3442) to avoid double-counting
                recordRecognitionEvent();
                lastRecognitionTime = new Date();
                lastRecognitionTimeEl.textContent = lastRecognitionTime.toLocaleTimeString();

                if (result.session_id) {
                    if (cameraId === 'B') {
                        sessionIdB = result.session_id;
                    } else {
                        sessionIdA = result.session_id;
                        sessionId = result.session_id;
                    }
                    if (sessionIdEl) {
                        sessionIdEl.textContent = `${String(sessionIdA || '').substr(0, 12)}... / ${String(sessionIdB || '').substr(0, 12)}...`;
                    }
                }

                // Apply per-camera result with short hold to avoid track flicker.
                applyRecognitionResultForCamera(cameraId, result.faces || [], result.frame_size || null);

                const combined = ([]).concat(lastResultsA || [], lastResultsB || []);
                updateRecognitionResults(combined);
            }
        } catch (err) {
            console.error('Recognition request failed:', err);
        } finally {
            if (cameraId === 'A') isProcessingA = false;
            if (cameraId === 'B') isProcessingB = false;
            isProcessing = isProcessingA || isProcessingB;
        }

        return true;
    }

    const jobs = [captureAndSend(video, 'A')];
    if (video2) jobs.push(captureAndSend(video2, 'B'));
    await Promise.all(jobs);
}

// Update recognition results
async function updateRecognitionResults(faces) {
    detectedFacesEl.textContent = faces.length;
    
    const recognized = faces.filter(face => face.name !== 'Unknown').length;
    recognizedFacesEl.textContent = recognized;
    
    // Count tracked faces
    const tracked = faces.filter(face => face.tracked).length;
    trackedFacesCountEl.textContent = tracked;
    
    // ========== ATTENDANCE MARKING CODE ==========
    // Mark attendance for recognized faces
    for (const face of faces) {
        if (face.name !== 'Unknown' && face.id_number && face.id_number !== 'N/A') {
            markAttendance(
                face.id_number, 
                face.name, 
                face.section || selectedSection
            ).then(result => {
                if (result.reason === 'api_error' || result.reason === 'network_error') {
                    console.error(`Attendance failed for ${face.name}:`, result.message);
                }
            }).catch(err => {
                console.error(`Attendance exception for ${face.name}:`, err);
            });
        }
    }
    // ========== END OF ATTENDANCE CODE ==========
    
    // Update faces list
    if (faces.length > 0) {
        facesList.innerHTML = faces.map(face => {
            const confidencePercent = Math.round(face.confidence * 100);
            const isUnknown = face.name === 'Unknown';
            const isTracked = face.tracked;
            const trackId = face.track_id;
            const hasModal = face.modal_info && face.modal_info.modal_active;
            
            const sectionInfo = face.section && face.section !== 'Unknown' ? 
                `<span class="badge bg-secondary ms-2">${face.section}</span>` : '';
            
            const trackInfo = isTracked && trackId ? 
                `<span class="track-id ms-2">ID: ${trackId}</span>` : '';
            
            const optimizationBadge = isTracked ? 
                `<span class="optimization-badge ms-2">Tracked</span>` : '';
            
            const handRaiseBadge = hasModal ? 
                `<span class="raised-hand-badge ms-2">✋ Hand Raised</span>` : '';
            
            return `
                <div class="face-card ${isUnknown ? 'unknown-face' : (isTracked ? 'tracking-face' : '')}">
                    <div class="d-flex justify-content-between align-items-start">
                        <div>
                            <h6 class="mb-1">
                                ${face.name} 
                                ${face.id_number && face.id_number !== 'N/A' ? `<span class="badge bg-info ms-2">ID: ${face.id_number}</span>` : ''}
                                ${sectionInfo}
                                ${trackInfo}
                                ${optimizationBadge}
                                ${handRaiseBadge}
                            </h6>
                            <p class="mb-0 text-muted small">
                                <i class="fas fa-bullseye me-1"></i>Confidence: ${confidencePercent}%<br>
                                <i class="fas fa-eye me-1"></i>Detection: ${Math.round(face.det_score * 100)}%
                            </p>
                        </div>
                        <span class="recognition-badge ${isUnknown ? 'bg-danger' : (isTracked ? 'bg-primary' : 'bg-success')} text-white">
                            <i class="fas ${isUnknown ? 'fa-question' : (isTracked ? 'fa-id-card' : 'fa-check')} me-1"></i>
                            ${isUnknown ? 'Unknown' : (isTracked ? 'Tracked' : 'Recognized')}
                        </span>
                    </div>
                    <div class="mt-2">
                        <small class="text-muted">
                            <i class="fas fa-map-marker-alt me-1"></i>
                            Position: X:${Math.round(face.bbox[0])}, Y:${Math.round(face.bbox[1])}
                            ${face.needs_recognition ? '<span class="text-warning ms-2"><i class="fas fa-exclamation-triangle"></i> Needs recognition</span>' : ''}
                        </small>
                    </div>
                </div>
            `;
        }).join('');
    } else {
        facesList.innerHTML = `
            <div class="text-center text-muted p-4">
                <i class="fas fa-user-slash fa-2x mb-3"></i>
                <p>No faces detected.</p>
            </div>
        `;
    }
}

// Update tracking statistics
function updateTrackingStats(faces) {
    const trackedFaces = faces.filter(face => face.tracked);
    const recognizedFaces = faces.filter(face => face.recognized);
    
    trackingStats.activeTracks = trackedFaces.length;
    trackingStats.trackedFaces = trackedFaces.length;
    trackingStats.recognizedFaces = recognizedFaces.length;
    
    // Update UI
    activeTracksEl.textContent = trackingStats.activeTracks;
    // Global recognition count = sum of both cameras
    recognitionCountEl.textContent = (trackingStats.recognitionCallsA || 0) + (trackingStats.recognitionCallsB || 0);
    
    // Update per-camera recognition counters
    if (recognitionCountAEl) recognitionCountAEl.textContent = trackingStats.recognitionCallsA;
    if (recognitionCountBEl) recognitionCountBEl.textContent = trackingStats.recognitionCallsB;
    
    // Count tracked but not yet recognized faces
    const trackedButUnknown = faces.filter(face => face.tracked && !face.recognized);
    const trackIds = new Set(faces.map(face => face.track_id).filter(id => id));
    
    if (trackIds.size > 0) {
        optimizationRateEl.textContent = `${Math.round((trackingStats.activeTracks / trackIds.size) * 100)}%`;
    }
    
    // Show track optimization info
    if (trackedFaces.length > 0) {
        const optimizationText = `${trackedFaces.length} tracked, ${recognizedFaces.length} recognized`;
        searchSpeed.textContent = optimizationText;
    }
}

// Start/stop recognition
function startRecognition() {
    if (useWebSocket) {
        // Connect WebSocket first
        connectWebSocket();
    }
    
    // Start animation loop
    if (!animationFrameId) {
        lastFrameTime = performance.now();
        requestAnimationLoop();
    }
    // Start continuous render loop (independent of recognition)
    if (!renderAnimationId) {
        startRenderLoop();
    }
}

function stopRecognition() {
    // Cancel animation frame
    if (animationFrameId) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
    }
    // Stop render loop
    if (renderAnimationId) {
        cancelAnimationFrame(renderAnimationId);
        renderAnimationId = null;
    }
    
    // Close WebSocket if connected
    if (ws && wsConnected) {
        ws.close();
        ws = null;
        wsConnected = false;
    }
}

// Continuous render loop: draws overlays at display rate (approx 60fps)
function startRenderLoop() {
    function renderFrame() {
        try {
            // Only render camera 1 if it has an active stream
            if (video && video.srcObject && overlay) {
                const facesA = smoothFacesForRender(lastResultsA || [], smoothedFacesA);
                drawRecognitionResults(facesA, null, overlay, video, lastSourceFrameSizeA);
            }
            
            // Only render camera 2 if it has an active stream AND overlay2 exists
            if (video2 && video2.srcObject && overlay2) {
                const facesB = smoothFacesForRender(lastResultsB || [], smoothedFacesB);
                drawRecognitionResults(facesB, null, overlay2, video2, lastSourceFrameSizeB);
            }
        } catch (err) {
            console.error('Render loop error:', err);
        }
        renderAnimationId = requestAnimationFrame(renderFrame);
    }
    renderAnimationId = requestAnimationFrame(renderFrame);
}

function getAdaptiveAiInputMaxSide() {
    // Keep backend AI side proportional to current transport quality while bounded.
    return Math.max(1200, Math.min(1800, Math.round(wsCurrentMaxFrameSide * 0.90)));
}

function getFaceBox(face) {
    if (!face || !Array.isArray(face.bbox) || face.bbox.length < 4) return null;
    const x1 = Number(face.bbox[0]) || 0;
    const y1 = Number(face.bbox[1]) || 0;
    const x2 = Number(face.bbox[2]) || 0;
    const y2 = Number(face.bbox[3]) || 0;
    if (x2 <= x1 || y2 <= y1) return null;
    return [x1, y1, x2, y2];
}

function faceIou(a, b) {
    const x1 = Math.max(a[0], b[0]);
    const y1 = Math.max(a[1], b[1]);
    const x2 = Math.min(a[2], b[2]);
    const y2 = Math.min(a[3], b[3]);
    if (x2 <= x1 || y2 <= y1) return 0;
    const inter = (x2 - x1) * (y2 - y1);
    const areaA = (a[2] - a[0]) * (a[3] - a[1]);
    const areaB = (b[2] - b[0]) * (b[3] - b[1]);
    return inter / Math.max(1, areaA + areaB - inter);
}

function faceCenterDistanceRatio(a, b) {
    const acx = (a[0] + a[2]) * 0.5;
    const acy = (a[1] + a[3]) * 0.5;
    const bcx = (b[0] + b[2]) * 0.5;
    const bcy = (b[1] + b[3]) * 0.5;
    const dist = Math.hypot(acx - bcx, acy - bcy);
    const adiag = Math.hypot(a[2] - a[0], a[3] - a[1]);
    const bdiag = Math.hypot(b[2] - b[0], b[3] - b[1]);
    return dist / Math.max(1, Math.min(adiag, bdiag));
}

function scoreFacePriority(face) {
    const recognized = face && face.name && face.name !== 'Unknown' ? 2 : 0;
    const tracked = face && face.tracked ? 1 : 0;
    const detScore = Number(face && face.det_score) || 0;
    return recognized * 100 + tracked * 10 + detScore;
}

function dedupeFacesForDisplay(faces) {
    if (!Array.isArray(faces) || faces.length <= 1) return Array.isArray(faces) ? faces : [];

    const ordered = [...faces].sort((a, b) => scoreFacePriority(b) - scoreFacePriority(a));
    const kept = [];

    ordered.forEach((face) => {
        const box = getFaceBox(face);
        if (!box) return;

        const sameTrack = kept.some(existing => {
            return existing.track_id && face.track_id && String(existing.track_id) === String(face.track_id);
        });
        if (sameTrack) return;

        const hasRecognizedAnchor = kept.some(existing => existing.name && existing.name !== 'Unknown');
        if (hasRecognizedAnchor && (!face.name || face.name === 'Unknown')) {
            const nearRecognized = kept.some((existing) => {
                if (!existing.name || existing.name === 'Unknown') return false;
                const existingBox = getFaceBox(existing);
                if (!existingBox) return false;
                const iou = faceIou(box, existingBox);
                const centerRatio = faceCenterDistanceRatio(box, existingBox);
                return iou >= 0.12 || centerRatio <= 0.95;
            });
            if (nearRecognized) return;
        }

        const overlaps = kept.some((existing) => {
            const existingBox = getFaceBox(existing);
            if (!existingBox) return false;
            const iou = faceIou(box, existingBox);
            const centerRatio = faceCenterDistanceRatio(box, existingBox);
            return iou >= FACE_DUPLICATE_IOU_THRESHOLD || centerRatio <= FACE_DUPLICATE_CENTER_RATIO;
        });

        if (!overlaps) {
            kept.push(face);
        }
    });

    return kept;
}

function applyRecognitionResultForCamera(camera, faces, frameSize) {
    const cam = camera === 'B' ? 'B' : 'A';
    const now = performance.now();
    const hasFaces = Array.isArray(faces) && faces.length > 0;
    const displayFaces = hasFaces ? dedupeFacesForDisplay(faces) : [];

    if (hasFaces) {
        if (cam === 'B') {
            lastResultsB = displayFaces;
            lastSourceFrameSizeB = frameSize || lastSourceFrameSizeB;
        } else {
            lastResultsA = displayFaces;
            lastSourceFrameSizeA = frameSize || lastSourceFrameSizeA;
        }
        lastNonEmptyResultAtByCamera[cam] = now;
        return;
    }

    const lastSeen = lastNonEmptyResultAtByCamera[cam] || 0;
    if (lastSeen && (now - lastSeen) < RESULT_HOLD_MS) {
        return;
    }

    if (cam === 'B') {
        lastResultsB = [];
        lastSourceFrameSizeB = frameSize || lastSourceFrameSizeB;
    } else {
        lastResultsA = [];
        lastSourceFrameSizeA = frameSize || lastSourceFrameSizeA;
    }
}

function sendWebSocketConfig(force = false) {
    if (!ws || !wsConnected) return;

    const aiInputMaxSide = getAdaptiveAiInputMaxSide();
    if (!force && wsLastConfigAiInputMaxSide === aiInputMaxSide) {
        return;
    }

    ws.send(JSON.stringify({
        type: 'config',
        session_id_A: sessionIdA,
        session_id_B: sessionIdB,
        section: selectedSection,
        enable_hand_detection: enableHandDetection,
        enable_tracking: enableTracking,
        ai_input_max_side: aiInputMaxSide
    }));

    wsLastConfigAiInputMaxSide = aiInputMaxSide;
}

async function tryBoostTrackResolution(stream, label = 'camera') {
    try {
        const track = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
        if (!track || typeof track.getCapabilities !== 'function') {
            return;
        }

        const caps = track.getCapabilities();
        const targetWidth = Math.min(3840, (caps.width && caps.width.max) || 1920);
        const targetHeight = Math.min(2160, (caps.height && caps.height.max) || 1080);

        await track.applyConstraints({
            width: { ideal: targetWidth },
            height: { ideal: targetHeight },
            frameRate: { ideal: 30, max: 30 }
        });
    } catch (error) {
        console.warn(`[Camera] Could not boost ${label} resolution:`, error);
    }
}

// Animation loop using requestAnimationFrame
function requestAnimationLoop() {
    if (!cameraActive || !autoRecognition) {
        animationFrameId = null;
        return;
    }
    
    const currentTime = performance.now();
    const deltaTime = currentTime - lastFrameTime;
    const targetInterval = 1000 / targetFPS; // milliseconds per frame
    
    // Only process if enough time has passed (frame rate limiting)
    if (deltaTime >= targetInterval) {
        lastFrameTime = currentTime - (deltaTime % targetInterval);
        
        if (useWebSocket) {
            // Keep WS as the primary transport; avoid auto-poll fallback traffic.
            if (wsConnected) {
                sendFrameViaWebSocket();
            } else if (!ws) {
                connectWebSocket();
            }
        } else {
            recognizeFrame();
        }
    }
    
    // Schedule next frame
    animationFrameId = requestAnimationFrame(requestAnimationLoop);
}

// ===================================================================
// WEBSOCKET FUNCTIONS
// ===================================================================

// Connect to WebSocket server
function connectWebSocket() {
    if (ws && wsConnected) {
        console.log('WebSocket already connected');
        return;
    }
    
    // Get WebSocket protocol (ws:// or wss://)
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/recognize`;
    
    console.log('Connecting to WebSocket:', wsUrl);
    
    try {
        ws = new WebSocket(wsUrl);
        
        ws.onopen = function() {
            console.log('WebSocket connected');
            wsConnected = true;
            wsReconnectAttempts = 0;
            
            // Send initial configuration
            sendWebSocketConfig(true);
            
            // Update UI
            updateConnectionStatus(true);
        };
        
        ws.onmessage = function(event) {
            try {
                const data = JSON.parse(event.data);
                handleWebSocketMessage(data);
            } catch (error) {
                console.error('Error parsing WebSocket message:', error);
            }
        };
        
        ws.onerror = function(error) {
            console.error('WebSocket error:', error);
            wsConnected = false;
            updateConnectionStatus(false);
        };
        
        ws.onclose = function() {
            console.log('WebSocket disconnected');
            wsConnected = false;
            ws = null;
            updateConnectionStatus(false);
            
            // Attempt to reconnect if camera is still active
            if (cameraActive && autoRecognition && wsReconnectAttempts < wsMaxReconnectAttempts) {
                wsReconnectAttempts++;
                console.log(`Reconnecting WebSocket (attempt ${wsReconnectAttempts}/${wsMaxReconnectAttempts})...`);
                setTimeout(connectWebSocket, wsReconnectDelay);
            } else if (wsReconnectAttempts >= wsMaxReconnectAttempts) {
                console.log('Max immediate reconnect attempts reached; keep WS mode and retry shortly');
                setTimeout(connectWebSocket, 5000);
            }
        };
        
    } catch (error) {
        console.error('Error creating WebSocket:', error);
        wsConnected = false;
        // Keep WS mode enabled and retry soon; avoids degrading to HTTP polling.
        setTimeout(connectWebSocket, 3000);
    }
}

// Send frame via WebSocket
function sendFrameViaWebSocket() {
    if (!ws || !wsConnected) return;

    // Recover from dropped/partial WS responses that can leave processing flags stuck.
    const now = performance.now();
    const PROCESSING_TIMEOUT_MS = 2500;
    if (isProcessingA && wsLastSentAtByCamera.A && (now - wsLastSentAtByCamera.A) > PROCESSING_TIMEOUT_MS) {
        console.warn('[WS] Resetting stuck processing flag for camera A');
        isProcessingA = false;
    }
    if (isProcessingB && wsLastSentAtByCamera.B && (now - wsLastSentAtByCamera.B) > PROCESSING_TIMEOUT_MS) {
        console.warn('[WS] Resetting stuck processing flag for camera B');
        isProcessingB = false;
    }
    isProcessing = isProcessingA || isProcessingB;

    const getDownscaledDimensions = (srcW, srcH, maxSide = wsCurrentMaxFrameSide) => {
        if (!srcW || !srcH) return { width: 0, height: 0 };
        const largest = Math.max(srcW, srcH);
        if (largest <= maxSide) return { width: srcW, height: srcH };
        const scale = maxSide / largest;
        return {
            width: Math.max(1, Math.round(srcW * scale)),
            height: Math.max(1, Math.round(srcH * scale))
        };
    };

    // Send primary camera frame if available and not already processing
    if (video && video.videoWidth && video.videoHeight && !isProcessingA) {
        try {
            isProcessingA = true;
            if (!wsFrameCanvasA) {
                wsFrameCanvasA = document.createElement('canvas');
                wsFrameCtxA = wsFrameCanvasA.getContext('2d');
            }
            const dimsA = getDownscaledDimensions(video.videoWidth, video.videoHeight);
            if (wsFrameCanvasA.width !== dimsA.width || wsFrameCanvasA.height !== dimsA.height) {
                wsFrameCanvasA.width = dimsA.width;
                wsFrameCanvasA.height = dimsA.height;
            }
            wsFrameCtxA.drawImage(video, 0, 0, wsFrameCanvasA.width, wsFrameCanvasA.height);
            const imageDataA = wsFrameCanvasA.toDataURL('image/jpeg', wsCurrentJpegQuality);
            wsLastSentAtByCamera.A = performance.now();
            const frameSeqA = ++wsFrameSeqByCamera.A;

            ws.send(JSON.stringify({ type: 'frame', image: imageDataA, timestamp: Date.now(), camera: 'A', frame_seq: frameSeqA }));
            trackingStats.totalFrames++;
        } catch (error) {
            console.error('Error sending primary frame via WebSocket:', error);
            isProcessingA = false;
        }
    }

    // Send secondary camera frame if available and not already processing
    if (video2 && video2.videoWidth && video2.videoHeight && !isProcessingB) {
        try {
            isProcessingB = true;
            if (!wsFrameCanvasB) {
                wsFrameCanvasB = document.createElement('canvas');
                wsFrameCtxB = wsFrameCanvasB.getContext('2d');
            }
            const dimsB = getDownscaledDimensions(video2.videoWidth, video2.videoHeight);
            if (wsFrameCanvasB.width !== dimsB.width || wsFrameCanvasB.height !== dimsB.height) {
                wsFrameCanvasB.width = dimsB.width;
                wsFrameCanvasB.height = dimsB.height;
            }
            // For secondary, assume not mirrored; draw normally
            wsFrameCtxB.drawImage(video2, 0, 0, wsFrameCanvasB.width, wsFrameCanvasB.height);
            const imageDataB = wsFrameCanvasB.toDataURL('image/jpeg', wsCurrentJpegQuality);
            wsLastSentAtByCamera.B = performance.now();
            const frameSeqB = ++wsFrameSeqByCamera.B;

            ws.send(JSON.stringify({ type: 'frame', image: imageDataB, timestamp: Date.now(), camera: 'B', frame_seq: frameSeqB }));
            trackingStats.totalFrames++;
        } catch (error) {
            console.error('Error sending secondary frame via WebSocket:', error);
            isProcessingB = false;
        }
    }

    // Update global processing flag
    isProcessing = isProcessingA || isProcessingB;
}

function tuneWebSocketTransport(latencyMs) {
    const now = performance.now();
    if (now - wsAdaptiveLastTuneAt < WS_ADAPTIVE_TUNE_INTERVAL_MS) {
        return;
    }

    const prevFrameSide = wsCurrentMaxFrameSide;

    // PERF OPTIMIZATION: More conservative tuning to prevent oscillation
    // High latency: reduce transport load to preserve responsiveness.
    // Increased threshold from 420ms to 500ms to avoid aggressive downsizing during brief spikes
    if (latencyMs > 500) {
        if (WS_ADAPTIVE_FPS_ENABLED) {
            targetFPS = Math.max(RECOGNITION_FPS_MIN, targetFPS - 1);
        }
        // Reduced step from 40px to 20px to make adjustments more gradual
        wsCurrentMaxFrameSide = Math.max(WS_FRAME_SIDE_MIN, wsCurrentMaxFrameSide - 20);
        wsCurrentJpegQuality = Math.max(0.62, wsCurrentJpegQuality - 0.010);
        wsAdaptiveLastTuneAt = now;
        if (Math.abs(wsCurrentMaxFrameSide - prevFrameSide) >= 20) {
            sendWebSocketConfig();
        }
        return;
    }

    // Low latency: safely improve visual detail and update rate.
    // Increased threshold from 240ms to 300ms; require better latency before upscaling
    if (latencyMs < 300 && !isProcessingA && !isProcessingB) {
        if (WS_ADAPTIVE_FPS_ENABLED) {
            targetFPS = Math.min(RECOGNITION_FPS_MAX, targetFPS + 1);
        }
        // Reduced step from 60px to 30px to make improvements more gradual
        wsCurrentMaxFrameSide = Math.min(WS_FRAME_SIDE_MAX, wsCurrentMaxFrameSide + 30);
        wsCurrentJpegQuality = Math.min(0.70, wsCurrentJpegQuality + 0.010);
        wsAdaptiveLastTuneAt = now;
        if (Math.abs(wsCurrentMaxFrameSide - prevFrameSide) >= 20) {
            sendWebSocketConfig();
        }
    }
}

// Handle WebSocket messages
function handleWebSocketMessage(data) {
    const normalizedCamera = data && data.camera === 'B' ? 'B' : 'A';

    if (data.type === 'recognition_result') {
        const sentAt = wsLastSentAtByCamera[normalizedCamera] || 0;
        if (sentAt > 0) {
            const sampleLatency = performance.now() - sentAt;
            if (sampleLatency > 0 && sampleLatency < 5000) {
                wsLatencyEMA = wsLatencyEMA ? (wsLatencyEMA * 0.8 + sampleLatency * 0.2) : sampleLatency;
                tuneWebSocketTransport(wsLatencyEMA);
                if (processingTimeEl) {
                    processingTimeEl.textContent = `${Math.round(wsLatencyEMA)}ms`;
                }
            }
        }
    }

    // Clear per-camera processing flags if specified
    if (data.type === 'recognition_result') {
        if (normalizedCamera === 'A') isProcessingA = false;
        if (normalizedCamera === 'B') isProcessingB = false;
    }
    isProcessing = isProcessingA || isProcessingB;

    if (data.type === 'recognition_result') {
        const camera = normalizedCamera;
        const frameSeq = Number(data.frame_seq);
        if (Number.isFinite(frameSeq) && frameSeq > 0) {
            if (frameSeq <= wsLastAppliedFrameSeqByCamera[camera]) {
                return;
            }
            wsLastAppliedFrameSeqByCamera[camera] = frameSeq;
        }
    }

    if (data.type === 'recognition_result') {
        // Track per-camera recognition calls ONLY - global total is calculated as sum
        if (normalizedCamera === 'B') {
            trackingStats.recognitionCallsB++;
            if (trackingStats.recognitionCallsB % 10 === 0 || trackingStats.recognitionCallsB < 5) {
                console.log(`📷 Camera B Recognition: ${trackingStats.recognitionCallsB}`);
            }
        } else {
            trackingStats.recognitionCallsA++;
            if (trackingStats.recognitionCallsA % 10 === 0 || trackingStats.recognitionCallsA < 5) {
                console.log(`📷 Camera A Recognition: ${trackingStats.recognitionCallsA}`);
            }
        }
        recordRecognitionEvent();
        lastRecognitionTime = new Date();
        lastRecognitionTimeEl.textContent = lastRecognitionTime.toLocaleTimeString();

        // Update session ID if returned
        if (data.session_id && !sessionId) {
            sessionId = data.session_id;
            sessionIdEl.textContent = sessionId.substr(0, 12) + '...';
        }

        // Apply per-camera result with short hold to avoid track flicker.
        applyRecognitionResultForCamera(data.camera, data.faces || [], data.frame_size || null);

        const combined = ([]).concat(lastResultsA || [], lastResultsB || []);
        updateRecognitionResults(combined);
        updateTrackingStats(combined);

        // Update optimization statistics
        if (data.optimization_stats) {
            const opt = data.optimization_stats;
            trackingStats.optimizationRate = opt.optimization_rate || 0;

            const optRate = Math.round(opt.optimization_rate);
            const savedCalls = opt.total_faces - opt.recognized_count;

            if (opt.total_faces > 0) {
                searchSpeed.innerHTML = `
                    <i class="fas fa-bolt me-1"></i>
                    <i class="fas fa-wifi me-1"></i>
                    WS Optimization: ${optRate}% (Saved ${savedCalls} calls)
                `;

                // NOTE: Do NOT overwrite recognitionCountEl here!
                // recognitionCountEl shows total recognition CALLS (trackingStats sum)
                // Not recognized_count (which is face matches). They are different metrics.
                // The sum calculation happens in updateTrackingStats() at line 2936.
                
                optimizationRateEl.textContent = `${optRate}%`;

                if (optRate > 80) {
                    optimizationRateEl.className = 'optimization-badge';
                } else if (optRate > 50) {
                    optimizationRateEl.className = 'badge bg-warning';
                } else {
                    optimizationRateEl.className = 'badge bg-danger';
                }
            }
        }

        // Check for hand raise modal on this camera's faces
        if (data.faces && data.faces.length > 0) {
            for (let face of data.faces) {
                if (face.modal_info && face.modal_info.modal_active) {
                    const modalInfo = face.modal_info;
                    if (modalInfo.track_id !== currentModalTrackId && enableHandDetection) {
                        console.log('Hand raise detected for track:', modalInfo.track_id);
                        showHandRaiseModal(modalInfo, null);
                        break;
                    }
                }
            }
        }
    } else if (data.type === 'error') {
        console.error('WebSocket error:', data.message);
    } else if (data.type === 'pong') {
        // Handle ping/pong for connection keep-alive
        console.log('WebSocket pong received');
    }
}

// Update connection status indicator
function updateConnectionStatus(connected) {
    // Find or create status indicator
    let statusIndicator = document.getElementById('wsConnectionStatus');
    
    if (!statusIndicator) {
        statusIndicator = document.createElement('div');
        statusIndicator.id = 'wsConnectionStatus';
        statusIndicator.style.cssText = 'position: fixed; top: 10px; right: 10px; padding: 8px 16px; border-radius: 20px; font-size: 12px; z-index: 9999;';
        document.body.appendChild(statusIndicator);
    }
    
    if (connected) {
        statusIndicator.innerHTML = '<i class="fas fa-wifi"></i> WebSocket Connected';
        statusIndicator.className = 'badge bg-success';
    } else if (useWebSocket) {
        statusIndicator.innerHTML = '<i class="fas fa-exclamation-triangle"></i> WebSocket Disconnected';
        statusIndicator.className = 'badge bg-danger';
    } else {
        statusIndicator.innerHTML = '<i class="fas fa-signal"></i> HTTP Mode';
        statusIndicator.className = 'badge bg-warning';
    }
}

// ===================================================================
// END WEBSOCKET FUNCTIONS
// ===================================================================

function clearOverlayCanvas(canvasEl) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasEl.width || 0, canvasEl.height || 0);
}

function clearAllOverlays() {
    clearOverlayCanvas(overlay);
    clearOverlayCanvas(overlay2);
    clearOverlayCanvas(overlayHands);
    clearOverlayCanvas(overlayHands2);
}


// Reset recognition results
function resetRecognitionResults() {
    detectedFacesEl.textContent = '0';
    recognizedFacesEl.textContent = '0';
    detectedHandsEl.textContent = '0';
    trackedFacesCountEl.textContent = '0';
    facesList.innerHTML = `
        <div class="text-center text-muted p-4">
            <i class="fas fa-filter fa-2x mb-3"></i>
            <p>Section changed or tracking cleared.</p>
            <p>Start recognition again.</p>
        </div>
    `;
    
    // Clear all drawing layers to avoid stale overlap between face and hand overlays.
    clearAllOverlays();

    smoothedFacesA.clear();
    smoothedFacesB.clear();
}

// ===================================================================
// DRAWING FUNCTIONS
// ===================================================================

// NOTE: Old drawHandLandmarks() function removed
// Hand detection is now handled by MediaPipe Hands (browser-based)
// See drawHandsOnOverlay() in MEDIAPIPE HANDS INITIALIZATION section

// Draw results on canvas
function drawRecognitionResults(faces, originalCanvas = null, targetOverlay = null, targetVideo = null, sourceFrameSize = null) {
    const useOverlay = targetOverlay || overlay;
    const useVideo = targetVideo || video;
    const ctx = useOverlay.getContext('2d');
    
    // Clear previous drawings using target overlay dimensions
    ctx.clearRect(0, 0, useOverlay.width || 0, useOverlay.height || 0);

    // Reset transform
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Draw without mirroring so overlays match real left/right movement.
    
    // Draw debug mode indicator
    if (debugMode) {
        ctx.fillStyle = 'rgba(255, 0, 0, 0.8)';
        ctx.fillRect(10, 10, 150, 40);
        ctx.fillStyle = 'white';
        ctx.font = 'bold 16px Arial';
        ctx.fillText('DEBUG MODE', 20, 35);
    }
    
    // Status banners for tracking/hand/attendance/section are intentionally hidden.
    
    // Draw marked attendance count
    if (attendanceToggle && markedAttendance.size > 0) {
        ctx.font = 'bold 14px Arial';
        const markedText = `Marked: ${markedAttendance.size}`;
        const markedWidth = ctx.measureText(markedText).width;
        
        ctx.fillStyle = 'rgba(76, 175, 80, 0.8)';
        ctx.fillRect(10, 150, markedWidth + 20, 30);
        
        ctx.fillStyle = 'white';
        ctx.fillText(markedText, 20, 170);
    }
    
    // Scale from backend source frame pixels to overlay display pixels.
    const srcW = Number(sourceFrameSize && sourceFrameSize.width) || (useVideo && useVideo.videoWidth) || useOverlay.width;
    const srcH = Number(sourceFrameSize && sourceFrameSize.height) || (useVideo && useVideo.videoHeight) || useOverlay.height;
    const scaleX = srcW ? (useOverlay.width / srcW) : 1;
    const scaleY = srcH ? (useOverlay.height / srcH) : 1;

    faces.forEach(face => {
        // Backend bbox coordinates are in source frame pixels; scale to overlay pixels
        let [x1, y1, x2, y2] = face.bbox;
        x1 = Math.round(x1 * scaleX);
        y1 = Math.round(y1 * scaleY);
        x2 = Math.round(x2 * scaleX);
        y2 = Math.round(y2 * scaleY);
        const isUnknown = face.name === 'Unknown';
        const isTracked = face.tracked;
        const trackId = face.track_id;
        const hasModal = face.modal_info && face.modal_info.modal_active;
        
        // Choose color based on tracking status
        let boxColor, labelColor;
        if (hasModal) {
            boxColor = '#FF5722';  // Orange for hand raised
            labelColor = 'rgba(255, 87, 34, 0.8)';
        } else if (isTracked) {
            boxColor = '#2196F3';  // Blue for tracked
            labelColor = 'rgba(33, 150, 243, 0.8)';
        } else if (isUnknown) {
            boxColor = '#ff4444';  // Red for unknown
            labelColor = 'rgba(255, 68, 68, 0.8)';
        } else {
            boxColor = '#44ff44';  // Green for recognized
            labelColor = 'rgba(68, 255, 68, 0.8)';
        }
        
        // Draw bounding box
        ctx.strokeStyle = boxColor;
        ctx.lineWidth = hasModal ? 3 : (isTracked ? 2.5 : 2);
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        
        // Compact transparent tag: display only student name.
        const hasStudentName = face.name && face.name !== 'Unknown';
        if (hasStudentName) {
            const nameLabel = `${face.name}`;
            ctx.font = '600 11px Arial';
            const textWidth = ctx.measureText(nameLabel).width;
            const padX = 6;
            const tagHeight = 16;
            const tagY = Math.max(2, y1 - tagHeight - 2);

            ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
            ctx.fillRect(x1, tagY, textWidth + (padX * 2), tagHeight);

            ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
            ctx.fillText(nameLabel, x1 + padX, tagY + 12);
        }
        
        // Draw landmarks if enabled (scale landmarks to overlay)
        if (showLandmarksCheck.checked && face.landmarks) {
            ctx.fillStyle = '#ffaa00';
            face.landmarks.forEach(point => {
                const lx = Math.round(point[0] * scaleX);
                const ly = Math.round(point[1] * scaleY);
                ctx.beginPath();
                ctx.arc(lx, ly, 4, 0, Math.PI * 2);
                ctx.fill();
            });
        }
        
        // Draw track ID near the box if enabled
        if (showTrackIDsCheck.checked && trackId) {
            ctx.font = '12px monospace';
            const idText = `Track ID:${trackId}`;
            const idWidth = ctx.measureText(idText).width;
            
            ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
            ctx.fillRect(x2 - idWidth - 10, y1 + 10, idWidth + 10, 20);
            
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(idText, x2 - idWidth - 5, y1 + 25);
        }
        
        // Draw hand raise detection zone in debug mode
        if (debugMode && enableHandDetection) {
            const faceWidth = x2 - x1;
            const faceHeight = y2 - y1;
            
            // Calculate distance factor (smaller faces = farther away = larger zone)
            // Assume typical face width is ~150px at normal distance
            const normalFaceWidth = 150;
            const distanceFactor = Math.max(1.0, Math.min(2.5, normalFaceWidth / faceWidth));
            
            // Draw hand raise detection zone (above face)
            ctx.strokeStyle = 'rgba(255, 193, 7, 0.3)';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            
            // Detection area above face - larger and distance-adaptive
            const heightMultiplier = 3.5 * distanceFactor; // Increased from 2.5, scales with distance
            const widthMultiplier = 1.5 * distanceFactor;  // Increased from 1.0, scales with distance
            
            const detectionTop = Math.max(0, y1 - faceHeight * heightMultiplier);
            const detectionBottom = y1 + faceHeight * 0.5; // Increased from 0.3
            const detectionLeft = Math.max(0, x1 - faceWidth * widthMultiplier);
            const detectionRight = Math.min(useOverlay.width, x2 + faceWidth * widthMultiplier);
            
            ctx.strokeRect(detectionLeft, detectionTop, detectionRight - detectionLeft, detectionBottom - detectionTop);
            
            // Draw zone label with distance info
            ctx.fillStyle = 'rgba(255, 193, 7, 0.7)';
            ctx.font = 'bold 11px Arial';
            const zoneLabel = `Hand Raise Zone (${distanceFactor.toFixed(1)}x)`;
            ctx.fillText(zoneLabel, detectionLeft + 5, detectionTop + 15);
            
            ctx.setLineDash([]); // Reset dash
        }
        
        // Draw pose joints if enabled
        // Draw full skeleton from face (all students when "Show Pose Joints" is enabled)
        if (showPoseJoints && face.skeleton) {
            drawFullSkeleton(ctx, face.skeleton);
        }
        
        // Also draw modal pose joints if available
        if (face.modal_info && face.modal_info.modal_active && face.modal_info.pose_result) {
            drawPoseJointsFromResult(ctx, face.modal_info.pose_result);
        }
    });
    
    // Reset transform for next frame
    ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ===================================================================
// HAND RAISE MODAL FUNCTIONS
// ===================================================================

const MODAL_FACE_OUTPUT_SIZE = 320;
const MODAL_FACE_FILL_RATIO = 0.62;

// Normalize camera_slot from backend to camera format ('A' or 'B')
function normalizeCameraSlot(cameraSlotOrCamera) {
    if (!cameraSlotOrCamera) return 'A';
    const normalized = String(cameraSlotOrCamera).toLowerCase().trim();
    
    // Check for Camera 2 / Camera B variants
    if (normalized.match(/^(camera2|camera_b|camera_2|cam2|cam_b|b)$/)) {
        return 'B';
    }
    
    // All other cases default to Camera A
    return 'A';
}

// Show hand raise modal
function showHandRaiseModal(modalInfo, faceImageData = null) {
    // Only show if we don't already have a modal active and hand detection is enabled
    if (currentModalTrackId || isHandRaiseModalVisible() || !enableHandDetection) {
        console.log('Modal already active or hand detection disabled');
        return;
    }
    
    currentModalTrackId = modalInfo.track_id;
    const normalizedCameraForSession = normalizeCameraSlot(modalInfo?.camera || modalInfo?.camera_slot);
    currentModalSessionId =
        modalInfo.modal_session_id ||
        (normalizedCameraForSession === 'B' ? sessionIdB : sessionIdA) ||
        sessionId;
    
    // Update modal content
    document.getElementById('modalPersonName').textContent = modalInfo.person_name || 'Unknown';
    document.getElementById('modalPersonId').textContent = modalInfo.person_id_number || 'N/A';
    document.getElementById('modalPersonSection').textContent = modalInfo.section || 'Unknown';
    document.getElementById('modalPersonConfidence').textContent = 
        modalInfo.confidence ? `${Math.round(modalInfo.confidence * 100)}%` : 'N/A';
    
    // Update hand position text
    const handSideEl = document.getElementById('modalHandSide');
    if (modalInfo.hand_position === 'raised') {
        handSideEl.textContent = '✋ Hand Raised';
        handSideEl.className = 'raised-hand-badge';
    } else {
        handSideEl.textContent = 'Hand at ' + (modalInfo.hand_side || 'Unknown') + ' side';
        handSideEl.className = 'hand-side-badge';
    }
    
    // Prefer provided server-cropped image (already aligned). Fall back to live capture.
    // Determine source video element for live capture and whether it is visually mirrored.
    let srcVideo = video;
    const normalizedCamera = normalizeCameraSlot(modalInfo?.camera || modalInfo?.camera_slot);
    if (normalizedCamera === 'B' && video2) srcVideo = video2;
    let faceImageToShow = faceImageData || captureFaceImageFromVideo(modalInfo, srcVideo);
    const shouldFlip = faceImageData ? false : isVideoElementMirrored(srcVideo);

    // Update face image in modal (flip only for live captures)
    updateFaceImageInModal(faceImageToShow, modalInfo, shouldFlip);
    
    // Show modal
    modal.show();
    
    // Play notification sound
    playNotificationSound();
}

function getModalFaceCaptureContext(modalInfo) {
    if (!modalInfo || !modalInfo.track_id) {
        return null;
    }

    const trackId = String(modalInfo.track_id);
    const preferredCamera = normalizeCameraSlot(modalInfo?.camera || modalInfo?.camera_slot);
    const cameraCandidates = preferredCamera === 'B'
        ? [
            { camera: 'B', faces: lastResultsB, frameSize: lastSourceFrameSizeB },
            { camera: 'A', faces: lastResultsA, frameSize: lastSourceFrameSizeA }
        ]
        : [
            { camera: 'A', faces: lastResultsA, frameSize: lastSourceFrameSizeA },
            { camera: 'B', faces: lastResultsB, frameSize: lastSourceFrameSizeB }
        ];

    for (const candidate of cameraCandidates) {
        const faces = Array.isArray(candidate.faces) ? candidate.faces : [];
        const matched = faces.find(face => String(face.track_id || '') === trackId && Array.isArray(face.bbox) && face.bbox.length >= 4);
        if (matched) {
            return {
                camera: candidate.camera,
                bbox: matched.bbox,
                frameSize: candidate.frameSize || null
            };
        }
    }

    return null;
}

// Helper function to capture face image from video
function captureFaceImageFromVideo(modalInfo, videoEl = null) {
    // Determine which video element to use (respect camera id if provided)
    let srcVideo = videoEl || video;
    const normalizedCamera = normalizeCameraSlot(modalInfo?.camera || modalInfo?.camera_slot);
    if (normalizedCamera === 'B' && video2) srcVideo = video2;

    // Check if video is ready
    if (!srcVideo || srcVideo.readyState !== 4 || !srcVideo.videoWidth || srcVideo.videoWidth <= 0) {
        console.log('Video not ready for capture');
        return null;
    }
    
    // Create canvas with video dimensions
    const canvas = document.createElement('canvas');
    canvas.width = srcVideo.videoWidth;
    canvas.height = srcVideo.videoHeight;
    const ctx = canvas.getContext('2d');

    try {
        // Draw current video frame
        ctx.drawImage(srcVideo, 0, 0, canvas.width, canvas.height);

        const captureContext = getModalFaceCaptureContext(modalInfo);

        // Prefer latest tracked face bbox from recent recognition results.
        let faceBbox =
            (captureContext && captureContext.bbox) ||
            modalInfo.face_bbox ||
            modalInfo.bbox ||
            modalInfo.bbox_px ||
            modalInfo.faceBox;
        if (!faceBbox || faceBbox.length < 4) {
            console.log('No face bbox in modal info:', modalInfo);
            return null;
        }

        const sourceFrameSize =
            (captureContext && captureContext.frameSize) ||
            modalInfo.frame_size ||
            modalInfo.source_frame_size ||
            null;

        const sourceWidth = Number(sourceFrameSize && sourceFrameSize.width) || canvas.width;
        const sourceHeight = Number(sourceFrameSize && sourceFrameSize.height) || canvas.height;
        const bboxToVideoScaleX = sourceWidth > 0 ? (canvas.width / sourceWidth) : 1;
        const bboxToVideoScaleY = sourceHeight > 0 ? (canvas.height / sourceHeight) : 1;

        // Normalize numeric values
        const x1raw = (Number(faceBbox[0]) || 0) * bboxToVideoScaleX;
        const y1raw = (Number(faceBbox[1]) || 0) * bboxToVideoScaleY;
        const x2raw = (Number(faceBbox[2]) || 0) * bboxToVideoScaleX;
        const y2raw = (Number(faceBbox[3]) || 0) * bboxToVideoScaleY;

        const y1 = Math.max(0, Math.round(Math.min(y1raw, y2raw)));
        const y2 = Math.min(canvas.height, Math.round(Math.max(y1raw, y2raw)));

        // Try both non-mirrored and mirrored interpretations (some servers send mirrored coords)
        // Prioritize based on current video mirror state so display aligns with overlay framing.
        const mirrorLikely = isVideoElementMirrored(srcVideo);
        const attempts = mirrorLikely
            ? [
                { actualX1: canvas.width - x2raw, actualX2: canvas.width - x1raw },
                { actualX1: x1raw, actualX2: x2raw }
            ]
            : [
                { actualX1: x1raw, actualX2: x2raw },
                { actualX1: canvas.width - x2raw, actualX2: canvas.width - x1raw }
            ];

        for (const att of attempts) {
            const actualX1 = Math.max(0, Math.round(Math.min(att.actualX1, att.actualX2)));
            const actualX2 = Math.min(canvas.width, Math.round(Math.max(att.actualX1, att.actualX2)));
            const faceWidth = actualX2 - actualX1;
            const faceHeight = Math.max(0, y2 - y1);

            if (faceWidth <= 10 || faceHeight <= 10) {
                continue; // try next interpretation
            }

            // Keep a stable face scale in output: small face -> tighter crop, large face -> wider crop.
            const faceMaxSide = Math.max(faceWidth, faceHeight);
            const maxCropSide = Math.min(canvas.width, canvas.height);
            const squareSide = Math.max(
                96,
                Math.min(maxCropSide, Math.round(faceMaxSide / MODAL_FACE_FILL_RATIO))
            );

            // Center crop on face with slight upward bias for better framing.
            const centerX = Math.round((actualX1 + actualX2) / 2);
            const centerY = Math.round((y1 + y2) / 2 - faceHeight * 0.06);

            let cropX = Math.round(centerX - squareSide / 2);
            let cropY = Math.round(centerY - squareSide / 2);

            // Clamp to canvas bounds
            if (cropX < 0) cropX = 0;
            if (cropY < 0) cropY = 0;
            if (cropX + squareSide > canvas.width) cropX = Math.max(0, canvas.width - squareSide);
            if (cropY + squareSide > canvas.height) cropY = Math.max(0, canvas.height - squareSide);

            const faceCanvas = document.createElement('canvas');
            faceCanvas.width = MODAL_FACE_OUTPUT_SIZE;
            faceCanvas.height = MODAL_FACE_OUTPUT_SIZE;
            const faceCtx = faceCanvas.getContext('2d');

            // Draw and scale into fixed output size for backend-consistent processing.
            faceCtx.drawImage(
                canvas,
                cropX, cropY, squareSide, squareSide,
                0, 0, MODAL_FACE_OUTPUT_SIZE, MODAL_FACE_OUTPUT_SIZE
            );

            return faceCanvas.toDataURL('image/jpeg', 0.92);
        }

        // If all attempts failed
        return null;

    } catch (error) {
        console.error('Error capturing face image:', error);
        return null;
    }
}

// Detect if a video element is visually mirrored via CSS transform
function isVideoElementMirrored(videoEl) {
    if (!videoEl) return false;
    try {
        const style = window.getComputedStyle(videoEl);
        const transform = style && style.transform ? style.transform : '';
        if (!transform || transform === 'none') return false;
        // matrix(a, b, c, d, tx, ty) -> mirrored if a < 0
        const matrixMatch = transform.match(/matrix\(([^)]+)\)/);
        if (matrixMatch) {
            const parts = matrixMatch[1].split(',').map(s => Number(s.trim()));
            if (parts.length >= 1 && parts[0] < 0) return true;
        }
        // scaleX(-1) or -1 in transform string
        if (/scaleX\(-?1\)|-1/.test(transform)) return true;
    } catch (e) {
        console.warn('Failed to detect video mirror state:', e);
    }
    return false;
}

// Helper function to update face image in modal
function updateFaceImageInModal(faceImageData, modalInfo, shouldFlip = true) {
    const faceImageDiv = document.getElementById('modalFaceImage') || document.querySelector('#handRaiseModal #modalFaceImage');

    if (!faceImageDiv) {
        console.warn('modalFaceImage element not found');
        return;
    }

    if (!faceImageData) {
        faceImageDiv.innerHTML = `
            <div class="text-center text-muted">
                <div class="mb-3" style="font-size: 4rem; color: #4facfe;">👤</div>
                <p class="mb-1">${modalInfo.person_name || 'Person'}</p>
                <small class="text-muted">Live face preview unavailable</small>
            </div>
        `;
        return;
    }

    // Use a simple <img> element and CSS flip when required (faster and less error-prone)
    const flipStyle = shouldFlip ? 'transform: scaleX(-1);' : '';
    faceImageDiv.innerHTML = `
        <div class="text-center">
            <img id="modalFaceImageImg" src="${faceImageData}" class="img-fluid rounded shadow" 
                 style="width:${MODAL_FACE_OUTPUT_SIZE}px;height:${MODAL_FACE_OUTPUT_SIZE}px;max-width:100%;border:3px solid #4facfe;object-fit:cover;${flipStyle}" 
                 width="${MODAL_FACE_OUTPUT_SIZE}" height="${MODAL_FACE_OUTPUT_SIZE}"
                 alt="${(modalInfo && modalInfo.person_name) ? modalInfo.person_name + "'s Face" : 'Face'}">
            <p class="text-muted mt-2">${modalInfo.person_name || 'Person'}'s Face</p>
        </div>
    `;
}

// Test modal function
function testModal() {
    const testModalInfo = {
        'modal_active': true,
        'track_id': 'test_' + Date.now(),
        'person_name': 'Test Person',
        'person_id_number': 'TEST001',
        'section': 'Test Section',
        'confidence': 0.95,
        'timestamp': Date.now() / 1000,
        'hand_side': 'right',
        'hand_position': 'raised'
    };
    
    showHandRaiseModal(testModalInfo, null);
}

// Reset modal state
function resetModal() {
    if (modalTimer) clearInterval(modalTimer);
    currentModalTrackId = null;
    currentModalSessionId = null;
    isSavingPoints = false;
    modalCountdown = 5;
    
    // Reset modal content
    document.getElementById('modalFaceImage').innerHTML = `
        <div class="text-center text-muted">
            <i class="fas fa-user fa-3x"></i>
            <p>Face Preview</p>
        </div>
    `;
}

// Acknowledge hand raise and save points
async function acknowledgeHandRaise() {
    if (isSavingPoints) {
        return;
    }

    try {
        const studentId = document.getElementById("modalPersonId").textContent.trim();
        const subject = document.getElementById("currentSubject").textContent.trim();
        const pointsInput = document.getElementById("modalPointsInput");
        const parsedPoints = parseInt(pointsInput?.value, 10);
        const points = Number.isFinite(parsedPoints) ? Math.min(100, Math.max(0, parsedPoints)) : NaN;

        if (!Number.isFinite(points)) {
            showNotification("Please enter valid points from 0 to 100.", "error");
            if (pointsInput) pointsInput.focus();
            return;
        }
        if (pointsInput) pointsInput.value = String(points);

        isSavingPoints = true;
        const acknowledgeBtn = document.getElementById('modalAcknowledgeBtn');
        if (acknowledgeBtn) acknowledgeBtn.disabled = true;

        if (!studentId || studentId === "N/A") {
            alert("This person is not saved in the face embeddings. Please give points manually.");
            showStudentsListModal();
            isSavingPoints = false;
            if (acknowledgeBtn) acknowledgeBtn.disabled = false;
            return;
            
        }

        const payload = {
            student_id: studentId,
            subject: subject,
            points: points,
            date: new Date().toISOString()
        };

        const response = await fetch("/save-points", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (!result.success) {
            console.error("❌ Save failed:", result.message);
            showNotification("Failed to save points: " + result.message, "error");
            return;
        }

        console.log("✅ Points saved:", result.message);
        
        // Show success notification
        showNotification(
            `Points awarded successfully! ${result.points_awarded || points} points saved for ${studentId}`,
            "success"
        );

        loadLiveRecitationPoints();
        
        // Close modal on server to clear backend state
        if (currentModalTrackId) {
            closeModalOnServer();
        }

        // Hide modal and reset local state for next hand raise
        modal.hide();
        resetModal();  // Clear currentModalTrackId and currentModalSessionId

    } catch (err) {
        console.error("❌ Error sending points:", err);
        showNotification("An error occurred while saving points.", "error");
    } finally {
        isSavingPoints = false;
        const acknowledgeBtn = document.getElementById('modalAcknowledgeBtn');
        if (acknowledgeBtn) acknowledgeBtn.disabled = false;
    }
}

// Close modal on server
async function closeModalOnServer() {
    try {
        const effectiveSessionId = currentModalSessionId || sessionId;
        if (!effectiveSessionId || !currentModalTrackId) {
            return;
        }

        const response = await fetch('/api/close_modal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                session_id: effectiveSessionId,
                track_id: currentModalTrackId
            })
        });
        
        const result = await response.json();
        if (!result.success) {
            console.error('Failed to close modal on server:', result.message);
        }
    } catch (error) {
        console.error('Error closing modal:', error);
    }
}

// Play notification sound
function playNotificationSound() {
    try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.frequency.value = 800;
        oscillator.type = 'sine';
        
        gainNode.gain.setValueAtTime(0, audioContext.currentTime);
        gainNode.gain.linearRampToValueAtTime(0.3, audioContext.currentTime + 0.1);
        gainNode.gain.linearRampToValueAtTime(0, audioContext.currentTime + 0.3);
        
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.3);
    } catch (error) {
        console.log('Audio not supported or user blocked it');
    }
}

// ===================================================================
// NOTIFICATION FUNCTIONS
// ===================================================================

// Function to show notification/toast
function showNotification(message, type = "info") {
    // Remove any existing notification
    const existingNotification = document.getElementById("customNotification");
    if (existingNotification) {
        existingNotification.remove();
    }
    
    // Create notification element
    const notification = document.createElement("div");
    notification.id = "customNotification";
    
    // Set styles based on type
    let bgColor, icon, borderColor;
    switch(type) {
        case "success":
            bgColor = "linear-gradient(135deg, #4CAF50, #45a049)";
            icon = "fas fa-check-circle";
            borderColor = "#2E7D32";
            break;
        case "error":
            bgColor = "linear-gradient(135deg, #f44336, #d32f2f)";
            icon = "fas fa-exclamation-circle";
            borderColor = "#B71C1C";
            break;
        case "warning":
            bgColor = "linear-gradient(135deg, #ff9800, #f57c00)";
            icon = "fas fa-exclamation-triangle";
            borderColor = "#E65100";
            break;
        default:
            bgColor = "linear-gradient(135deg, #2196F3, #1976D2)";
            icon = "fas fa-info-circle";
            borderColor = "#0D47A1";
    }
    
    notification.innerHTML = `
        <div style="
            position: fixed;
            top: 80px;
            right: 20px;
            z-index: 9999;
            min-width: 300px;
            background: ${bgColor};
            color: white;
            padding: 15px 20px;
            border-radius: 10px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.2);
            border-left: 5px solid ${borderColor};
            animation: slideInRight 0.3s ease-out, fadeOut 0.3s ease-in 2.7s;
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        ">
            <div style="display: flex; align-items: center; gap: 12px;">
                <i class="${icon}" style="font-size: 24px;"></i>
                <div style="flex: 1;">
                    <div style="font-weight: 600; font-size: 16px; margin-bottom: 3px;">
                        ${type === "success" ? "Success!" : type === "error" ? "Error" : "Notification"}
                    </div>
                    <div style="font-size: 14px; opacity: 0.95;">${message}</div>
                </div>
            </div>
        </div>
    `;
    
    // Add CSS animations
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideInRight {
            from {
                transform: translateX(100%);
                opacity: 0;
            }
            to {
                transform: translateX(0);
                opacity: 1;
            }
        }
        @keyframes fadeOut {
            from {
                opacity: 1;
            }
            to {
                opacity: 0;
            }
        }
    `;
    
    // Add to document
    document.head.appendChild(style);
    document.body.appendChild(notification);
    
    // Auto-remove after 3 seconds
    setTimeout(() => {
        if (notification.parentNode) {
            notification.remove();
            style.remove();
        }
    }, 3000);
}

// Function to play success sound
function playSuccessSound() {
    try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator1 = audioContext.createOscillator();
        const oscillator2 = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator1.connect(gainNode);
        oscillator2.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator1.frequency.value = 523.25; // C5
        oscillator2.frequency.value = 659.25; // E5
        oscillator1.type = 'sine';
        oscillator2.type = 'sine';
        
        gainNode.gain.setValueAtTime(0, audioContext.currentTime);
        gainNode.gain.linearRampToValueAtTime(0.2, audioContext.currentTime + 0.1);
        gainNode.gain.linearRampToValueAtTime(0, audioContext.currentTime + 0.5);
        
        oscillator1.start(audioContext.currentTime);
        oscillator2.start(audioContext.currentTime);
        oscillator1.stop(audioContext.currentTime + 0.5);
        oscillator2.stop(audioContext.currentTime + 0.5);
        
    } catch (error) {
        console.log('Audio not supported');
    }
}

// Optional: Add confetti effect for extra celebration
function showConfettiEffect() {
    console.log("Points awarded! 🎉");
    
    // Optional: Add a simple confetti effect
    if (typeof confetti === 'function') {
        confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 }
        });
    }
}

// ===================================================================
// DATABASE FUNCTIONS
// ===================================================================

// Refresh database info
async function refreshDatabase() {
    try {
        const response = await fetch('/api/database_stats');
        const data = await response.json();
        
        dbSections.textContent = data.total_sections;
        dbPersons.textContent = data.total_persons;
        
        // Update section filter with fresh data
        loadSections();
    } catch (error) {
        console.error('Error refreshing database:', error);
    }
}

// Copy session ID to clipboard
function copySessionId() {
    if (!sessionId) {
        alert('No active session ID to copy');
        return;
    }
    
    navigator.clipboard.writeText(sessionId).then(() => {
        alert('Session ID copied to clipboard!');
    }).catch(err => {
        console.error('Failed to copy session ID:', err);
    });
}

// ===================================================================
// VOICE RECOGNITION FUNCTIONS
// ===================================================================

// Initialize voice recognition
function initializeVoiceRecognition() {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
        console.warn('Speech recognition not supported in this browser');
        alert('Voice recognition is not supported in your browser. Please use Chrome, Edge, or Safari.');
        return false;
    }
    
    console.log('[Voice] Initializing speech recognition...');
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    speechRecognition = new SpeechRecognition();
    
    // Configure speech recognition
    speechRecognition.continuous = true;
    speechRecognition.interimResults = false;
    speechRecognition.lang = 'en-US';
    speechRecognition.maxAlternatives = 1;
    
    console.log('[Voice] Speech recognition configured successfully');
    
    // Speech recognition event handlers
    speechRecognition.onstart = function() {
        console.log('[Voice] Voice recognition started successfully');
        isListening = true;
        voiceRecognitionBlocked = false; // Clear blocked flag on successful start
        updateVoiceStatus('active');
    };
    
    speechRecognition.onend = function() {
        console.log('Voice recognition ended');
        isListening = false;
        updateVoiceStatus('inactive');
        
        // Restart recognition if modal is still open and no blocking error occurred
        if (isHandRaiseModalVisible() && !voiceRecognitionBlocked) {
            setTimeout(() => {
                if (speechRecognition && !isListening && isHandRaiseModalVisible() && !voiceRecognitionBlocked) {
                    try {
                        speechRecognition.start();
                        console.log('Voice recognition auto-restarted');
                    } catch (error) {
                        console.error('Error auto-restarting voice recognition:', error);
                    }
                }
            }, 500);
        } else if (voiceRecognitionBlocked) {
            console.log('[Voice] Auto-restart blocked due to previous error');
        }
    };
    
    speechRecognition.onresult = function(event) {
        const now = Date.now();
        if (now - lastCommandTime < commandCooldown) {
            return;
        }
        
        const transcript = event.results[event.results.length - 1][0].transcript.trim().toLowerCase();
        console.log('Voice command detected:', transcript);
        
        processVoiceCommand(transcript);
        lastCommandTime = now;
    };
    
    speechRecognition.onerror = function(event) {
        console.error('Speech recognition error:', event.error);
        isListening = false;
        updateVoiceStatus('error');
        
        // Check if this is a blocking error that should prevent auto-restart
        const blockingErrors = ['aborted', 'not-allowed', 'no-speech', 'service-not-allowed'];
        if (blockingErrors.includes(event.error)) {
            voiceRecognitionBlocked = true; // Set flag to prevent onend from restarting
            console.log('[Voice] Blocking error detected - auto-restart disabled:', event.error);
            
            // Show user-friendly message for permission denied
            if (event.error === 'not-allowed') {
                showVoiceFeedback('Microphone permission denied. Please allow microphone access in browser settings.', 'error');
            }
        } else {
            // Only auto-restart for transient errors
            setTimeout(() => {
                if (isHandRaiseModalVisible() && speechRecognition && !isListening && !voiceRecognitionBlocked) {
                    try {
                        speechRecognition.start();
                        console.log('Voice recognition restarted after transient error');
                    } catch (error) {
                        console.error('Error restarting after error:', error);
                    }
                }
            }, 1000);
        }
    };
    
    return true;
}

// Process voice commands
function processVoiceCommand(command) {
    if (!isHandRaiseModalVisible()) {
        console.log('Modal not active - ignoring voice command');
        return;
    }
    
    const pointsInput = document.getElementById('modalPointsInput');
    if (!pointsInput) return;
    
    let points = 0;
    
    // Parse number commands
    const numberWords = {
        'zero': 0, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5,
        'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
        'eleven': 11, 'twelve': 12, 'thirteen': 13, 'fourteen': 14, 'fifteen': 15,
        'sixteen': 16, 'seventeen': 17, 'eighteen': 18, 'nineteen': 19, 'twenty': 20,
        'thirty': 30, 'forty': 40, 'fifty': 50, 'sixty': 60, 'seventy': 70,
        'eighty': 80, 'ninety': 90, 'hundred': 100
    };
    
    // Check for specific number words
    for (const [word, value] of Object.entries(numberWords)) {
        if (command.includes(word)) {
            points = value;
            break;
        }
    }
    
    // Check for numeric values
    const numericMatch = command.match(/\b(\d+)\b/);
    if (numericMatch) {
        points = parseInt(numericMatch[1]);
    }
    
    // Check for special commands
    if (command.includes('clear') || command.includes('reset')) {
        pointsInput.value = '';
        // Don't focus to avoid showing virtual keyboard on mobile when using voice
        if (typeof pointsInput.blur === 'function') pointsInput.blur();
        showVoiceFeedback('Points cleared', 'info');
        return;
    }
    
    if (command.includes('maximum') || command.includes('max') || command.includes('one hundred')) {
        points = 100;
    }
    
    if (command.includes('half') || command.includes('fifty')) {
        points = 50;
    }
    
    if (command.includes('minimum') || command.includes('min')) {
        points = 1;
    }
    
    // Check for increment/decrement commands
    if (command.includes('increase') || command.includes('increment') || command.includes('add') || command.includes('plus')) {
        const currentValue = parseInt(pointsInput.value) || 0;
        const incrementMatch = command.match(/\b(\d+)\b/);
        const increment = incrementMatch ? parseInt(incrementMatch[1]) : 5;
        points = currentValue + increment;
    }
    
    if (command.includes('decrease') || command.includes('decrement') || command.includes('subtract') || command.includes('minus')) {
        const currentValue = parseInt(pointsInput.value) || 0;
        const decrementMatch = command.match(/\b(\d+)\b/);
        const decrement = decrementMatch ? parseInt(decrementMatch[1]) : 5;
        points = Math.max(0, currentValue - decrement);
    }

    const pointsPhrase = /\bpoints?\b/.test(command);
    const hasActionVerb = /(increase|increment|decrease|decrement|subtract|minus|add|plus|clear|reset|save|submit|award|cancel|close|dismiss)/.test(command);
    
    // Check for save/submit commands
    if (command.includes('save') || command.includes('submit') || command.includes('award')) {
        acknowledgeHandRaise();
        showVoiceFeedback('Saving points...', 'success');
        return;
    }
    
    // Check for cancel/close commands
    if (command.includes('cancel') || command.includes('close') || command.includes('dismiss')) {
        modal.hide();
        showVoiceFeedback('Modal dismissed', 'info');
        return;
    }
    
    // If we found points to update
    if (points > 0 || (command.includes('zero') && points === 0)) {
        // Validate points range
        if (points > 100) {
            points = 100;
            showVoiceFeedback('Maximum points is 100', 'warning');
        } else if (points < 0) {
            points = 0;
            showVoiceFeedback('Minimum points is 0', 'warning');
        }
        
        pointsInput.value = points;
        // Avoid focusing input after voice update to prevent mobile virtual keyboard
        if (typeof pointsInput.blur === 'function') pointsInput.blur();
        
        // Show visual feedback
        showVoiceFeedback(`Set to ${points} points`, 'success');
        highlightPointsInput();
        
        // Play feedback sound
        playVoiceCommandSound();

        // Auto-save direct number-only phrases like "ten" or "ten points" (no action verbs)
        if ((points > 0 || (command.includes('zero') && points === 0)) && !hasActionVerb) {
            showVoiceFeedback(`Awarding ${points} points...`, 'success');

            // Attempt to click the modal acknowledge button first to preserve UI behavior
            try {
                const ackBtn = document.getElementById('modalAcknowledgeBtn')
                    || document.querySelector('.btn-acknowledge')
                    || document.querySelector('button[data-action="acknowledge"]');

                const modalEl = document.getElementById('handRaiseModal');
                const modalVisible = modalEl && modalEl.classList && modalEl.classList.contains('show');
                console.log('[Voice][AutoSubmit] pointsDetected=', points, 'hasActionVerb=', hasActionVerb, 'modalVisible=', modalVisible, 'ackBtn=', !!ackBtn);

                if (ackBtn && modalVisible) {
                    ackBtn.focus();
                    ackBtn.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }));
                } else {
                    // Fallback
                    acknowledgeHandRaise();
                }
            } catch (err) {
                console.error('Auto-submit (voice) failed:', err);
                acknowledgeHandRaise();
            }
        }
    } else {
        // No valid points command found
        console.log('No valid points command detected');
        showVoiceFeedback('Command not recognized', 'error');
    }
}

// Start voice recognition when modal opens
function startVoiceRecognition() {
    console.log('[Voice] startVoiceRecognition called');
    
    if (!speechRecognition) {
        console.log('[Voice] Speech recognition not initialized, initializing now...');
        const initialized = initializeVoiceRecognition();
        if (!initialized) {
            console.warn('[Voice] Voice recognition not available');
            return;
        }
    }
    
    if (!isListening) {
        try {
            console.log('[Voice] Starting speech recognition...');
            speechRecognition.start();
            showVoiceFeedback('Voice commands active', 'success');
        } catch (error) {
            console.error('[Voice] Error starting speech recognition:', error);
            
            if (error.name === 'NotAllowedError') {
                showVoiceFeedback('Microphone access denied. Please allow microphone permissions.', 'error');
            } else {
                showVoiceFeedback('Failed to start voice recognition: ' + error.message, 'error');
            }
        }
    } else {
        console.log('[Voice] Voice recognition already listening');
    }
}

// Stop voice recognition
function stopVoiceRecognition() {
    if (speechRecognition && isListening) {
        try {
            speechRecognition.stop();
        } catch (error) {
            console.error('Error stopping speech recognition:', error);
        }
        isListening = false;
        updateVoiceStatus('inactive');
    }
}

// Show voice command feedback
function showVoiceFeedback(message, type = 'info') {
    const existingFeedback = document.getElementById('voiceFeedback');
    if (existingFeedback) {
        existingFeedback.remove();
    }
    
    const feedback = document.createElement('div');
    feedback.id = 'voiceFeedback';
    
    let bgColor, icon;
    switch(type) {
        case 'success':
            bgColor = 'linear-gradient(135deg, #4CAF50, #2E7D32)';
            icon = 'fas fa-check-circle';
            break;
        case 'error':
            bgColor = 'linear-gradient(135deg, #f44336, #B71C1C)';
            icon = 'fas fa-exclamation-circle';
            break;
        case 'warning':
            bgColor = 'linear-gradient(135deg, #ff9800, #E65100)';
            icon = 'fas fa-exclamation-triangle';
            break;
        default:
            bgColor = 'linear-gradient(135deg, #2196F3, #0D47A1)';
            icon = 'fas fa-info-circle';
    }
    
    feedback.innerHTML = `
        <div style="
            position: fixed;
            top: 20px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 10000;
            min-width: 300px;
            background: ${bgColor};
            color: white;
            padding: 12px 20px;
            border-radius: 10px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.3);
            display: flex;
            align-items: center;
            gap: 12px;
            animation: slideDown 0.3s ease-out, fadeOut 0.3s ease-in 2.7s;
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        ">
            <i class="${icon}" style="font-size: 20px;"></i>
            <div style="flex: 1;">
                <div style="font-weight: 600; font-size: 14px; margin-bottom: 2px;">
                    Voice Command
                </div>
                <div style="font-size: 13px; opacity: 0.95;">${message}</div>
            </div>
            <i class="fas fa-microphone" style="font-size: 16px; opacity: 0.8;"></i>
        </div>
    `;
    
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideDown {
            from {
                transform: translateX(-50%) translateY(-20px);
                opacity: 0;
            }
            to {
                transform: translateX(-50%) translateY(0);
                opacity: 1;
            }
        }
        @keyframes fadeOut {
            from { opacity: 1; }
            to { opacity: 0; }
        }
    `;
    
    document.head.appendChild(style);
    document.body.appendChild(feedback);
    
    setTimeout(() => {
        if (feedback.parentNode) {
            feedback.remove();
            style.remove();
        }
    }, 3000);
}

// Update voice status indicator
function updateVoiceStatus(status) {
    let voiceStatusEl = document.getElementById('voiceStatus');
    if (!voiceStatusEl) {
        voiceStatusEl = document.createElement('div');
        voiceStatusEl.id = 'voiceStatus';
        voiceStatusEl.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            z-index: 9998;
            background: rgba(0,0,0,0.7);
            color: white;
            padding: 8px 15px;
            border-radius: 20px;
            font-size: 12px;
            display: flex;
            align-items: center;
            gap: 8px;
        `;
        document.body.appendChild(voiceStatusEl);
    }
    
    // Show the element
    voiceStatusEl.style.display = 'flex';
    
    // Clear any existing timeout
    if (voiceStatusEl._hideTimeout) {
        clearTimeout(voiceStatusEl._hideTimeout);
    }
    
    switch(status) {
        case 'active':
            voiceStatusEl.innerHTML = `<i class="fas fa-microphone" style="color: #4CAF50;"></i> Listening...`;
            voiceStatusEl.style.background = 'rgba(76, 175, 80, 0.9)';
            break;
        case 'error':
            voiceStatusEl.innerHTML = `<i class="fas fa-microphone-slash" style="color: #f44336;"></i> Voice Error`;
            voiceStatusEl.style.background = 'rgba(244, 67, 54, 0.9)';
            break;
        case 'inactive':
            voiceStatusEl.innerHTML = `<i class="fas fa-microphone" style="color: #9E9E9E;"></i> Voice Ready`;
            voiceStatusEl.style.background = 'rgba(158, 158, 158, 0.9)';
            
            // Auto-hide after 1 second
            voiceStatusEl._hideTimeout = setTimeout(() => {
                voiceStatusEl.style.display = 'none';
            }, 1000);
            break;
    }
}

// Highlight points input when changed by voice
function highlightPointsInput() {
    const pointsInput = document.getElementById('modalPointsInput');
    if (!pointsInput) return;
    
    pointsInput.style.transition = 'all 0.3s ease';
    pointsInput.style.boxShadow = '0 0 0 3px rgba(76, 175, 80, 0.5)';
    pointsInput.style.borderColor = '#4CAF50';
    
    setTimeout(() => {
        pointsInput.style.boxShadow = '';
        pointsInput.style.borderColor = '';
    }, 1000);
}

// Play feedback sound for voice commands
function playVoiceCommandSound() {
    try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.frequency.value = 523.25; // C5
        oscillator.type = 'sine';
        
        gainNode.gain.setValueAtTime(0, audioContext.currentTime);
        gainNode.gain.linearRampToValueAtTime(0.15, audioContext.currentTime + 0.1);
        gainNode.gain.linearRampToValueAtTime(0, audioContext.currentTime + 0.2);
        
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.2);
    } catch (error) {
        console.log('Voice feedback audio not supported');
    }
}

// Add voice command help to modal
function addVoiceCommandHelp() {
    const modalFooter = document.querySelector('#handRaiseModal .modal-footer');
    if (!modalFooter) return;
    
    // Check if the button already exists to prevent duplicates
    const existingButton = modalFooter.querySelector('.btn-outline-info.me-auto');
    if (existingButton) {
        console.log('[Voice] Voice command help button already exists, skipping');
        return;
    }
    
    const helpButton = document.createElement('button');
    helpButton.type = 'button';
    helpButton.className = 'btn btn-outline-info btn-sm me-auto';
    helpButton.innerHTML = '<i class="fas fa-microphone me-1"></i> Voice Commands';
    helpButton.onclick = showVoiceCommandHelpModal;
    
    modalFooter.prepend(helpButton);
}


// Show voice command help modal
function showVoiceCommandHelpModal() {
    const helpModalHTML = `
        <style>
            #voiceHelpModal .modal-dialog {
                max-width: 1200px !important;
                width: 90% !important;
                margin: 1.75rem auto !important;
            }
            
            @media (min-width: 1400px) {
                #voiceHelpModal .modal-dialog {
                    max-width: 1400px !important;
                }
            }
            
            @media (min-width: 1200px) and (max-width: 1399px) {
                #voiceHelpModal .modal-dialog {
                    max-width: 1200px !important;
                }
            }
            
            @media (min-width: 992px) and (max-width: 1199px) {
                #voiceHelpModal .modal-dialog {
                    max-width: 1000px !important;
                }
            }
            
            @media (max-width: 991px) {
                #voiceHelpModal .modal-dialog {
                    max-width: 95% !important;
                    margin: 1rem auto !important;
                }
            }
            
            #voiceHelpModal .modal-content {
                border: none;
                box-shadow: 0 10px 30px rgba(0,0,0,0.2);
                width: 100% !important;
            }
            
            #voiceHelpModal .modal-body {
                padding: 1.75rem;
                overflow-x: hidden;
                overflow-y: auto;
                max-height: 75vh;
                background-color: #f8f9fa;
            }
            
            #voiceHelpModal .modal-header {
                padding: 1rem 1.75rem;
                border-bottom: 2px solid rgba(255,255,255,0.1);
            }
            
            #voiceHelpModal .modal-header .modal-title {
                font-size: 1.35rem;
                font-weight: 600;
            }
            
            #voiceHelpModal .modal-footer {
                padding: 1rem 1.75rem;
                background-color: #f8f9fa;
                border-top: 1px solid #dee2e6;
            }
            
            #voiceHelpModal .card {
                margin-bottom: 1.25rem;
                border: none;
                box-shadow: 0 2px 8px rgba(0,0,0,0.08);
                border-radius: 10px;
                overflow: hidden;
                height: 100%;
                transition: transform 0.2s ease;
            }
            
            #voiceHelpModal .card:hover {
                transform: translateY(-2px);
                box-shadow: 0 4px 12px rgba(0,0,0,0.12);
            }
            
            #voiceHelpModal .card-header {
                padding: 1rem 1.25rem;
                font-size: 1.15rem;
                font-weight: 600;
                border-bottom: none;
                letter-spacing: 0.3px;
            }
            
            #voiceHelpModal .card-header.bg-success {
                background: linear-gradient(135deg, #28a745 0%, #20c997 100%) !important;
            }
            
            #voiceHelpModal .card-header.bg-warning {
                background: linear-gradient(135deg, #ffc107 0%, #fd7e14 100%) !important;
            }
            
            #voiceHelpModal .card-header.bg-primary {
                background: linear-gradient(135deg, #007bff 0%, #6610f2 100%) !important;
            }
            
            #voiceHelpModal .list-group-item {
                padding: 0.9rem 1.25rem;
                font-size: 1rem;
                border-left: none;
                border-right: none;
                border-color: #f0f0f0;
                display: flex;
                align-items: center;
                justify-content: space-between;
                background-color: white;
            }
            
            #voiceHelpModal .list-group-item:first-child {
                border-top: none;
            }
            
            #voiceHelpModal .list-group-item:last-child {
                border-bottom: none;
            }
            
            #voiceHelpModal code {
                font-size: 1rem;
                background: #e9ecef;
                padding: 0.35rem 0.75rem;
                border-radius: 20px;
                color: #d63384;
                font-weight: 500;
                border: 1px solid #dee2e6;
                white-space: nowrap;
            }
            
            #voiceHelpModal .text-muted {
                font-size: 0.95rem;
                color: #6c757d !important;
                font-weight: 400;
            }
            
            #voiceHelpModal .alert {
                padding: 1.1rem 1.25rem;
                font-size: 1.05rem;
                border: none;
                border-radius: 10px;
                background: linear-gradient(135deg, #cff4fc 0%, #d1e7ff 100%);
                border-left: 4px solid #0dcaf0;
                margin-bottom: 1.5rem;
            }
            
            #voiceHelpModal .alert i {
                font-size: 1.2rem;
            }
            
            #voiceHelpModal .alert strong {
                color: #055160;
            }
            
            #voiceHelpModal .bg-light {
                background: white !important;
                border: 1px solid #e9ecef;
                border-radius: 12px;
                box-shadow: 0 2px 8px rgba(0,0,0,0.05);
                margin-top: 1.5rem;
            }
            
            #voiceHelpModal h6 {
                font-size: 1.1rem;
                font-weight: 600;
                color: #495057;
                margin-bottom: 1rem;
                padding-bottom: 0.5rem;
                border-bottom: 2px solid #e9ecef;
            }
            
            #voiceHelpModal ul {
                padding-left: 0;
                list-style: none;
                margin-bottom: 0;
            }
            
            #voiceHelpModal ul li {
                font-size: 1rem;
                padding: 0.5rem 1rem;
                margin-bottom: 0.25rem;
                background: #f8f9fa;
                border-radius: 8px;
                display: inline-block;
                width: auto;
                margin-right: 0.5rem;
            }
            
            #voiceHelpModal .row {
                margin: 0 -0.75rem;
            }
            
            #voiceHelpModal .col-md-6,
            #voiceHelpModal .col-12 {
                padding: 0 0.75rem;
            }
            
            #voiceHelpModal .btn {
                padding: 0.6rem 1.5rem;
                font-size: 1rem;
                font-weight: 500;
                border-radius: 8px;
                transition: all 0.2s ease;
            }
            
            #voiceHelpModal .btn-secondary {
                background-color: #6c757d;
                border: none;
            }
            
            #voiceHelpModal .btn-secondary:hover {
                background-color: #5a6268;
                transform: translateY(-1px);
                box-shadow: 0 4px 8px rgba(108, 117, 125, 0.3);
            }
            
            #voiceHelpModal .btn-success {
                background: linear-gradient(135deg, #28a745 0%, #20c997 100%);
                border: none;
            }
            
            #voiceHelpModal .btn-success:hover {
                background: linear-gradient(135deg, #218838 0%, #1ba87e 100%);
                transform: translateY(-1px);
                box-shadow: 0 4px 8px rgba(40, 167, 69, 0.3);
            }
            
            #voiceHelpModal .btn i {
                margin-right: 0.5rem;
            }
            
            #voiceHelpModal .float-end {
                color: #6c757d;
                background: #f8f9fa;
                padding: 0.2rem 0.8rem;
                border-radius: 20px;
                font-size: 0.9rem;
            }
            
            /* Grid spacing */
            .g-3 {
                --bs-gutter-y: 1.25rem;
            }
        </style>
        
        <div class="modal fade" id="voiceHelpModal" tabindex="-1" aria-labelledby="voiceHelpModalLabel" aria-hidden="true">
            <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header bg-primary text-white">
                        <h5 class="modal-title" id="voiceHelpModalLabel">
                            <i class="fas fa-microphone me-2"></i>Voice Command Guide
                        </h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
                    </div>
                    
                    <div class="modal-body">
                        <div class="alert alert-info mb-4">
                            <i class="fas fa-info-circle me-2"></i>
                            <strong>Voice commands auto-activate when modal opens.</strong> 
                            <span class="d-block d-sm-inline mt-1 mt-sm-0">Speak clearly for best results.</span>
                        </div>
                        
                        <div class="row g-4">
                            <!-- Set Points Column -->
                            <div class="col-md-6">
                                <div class="card h-100">
                                    <div class="card-header bg-success text-white">
                                        <i class="fas fa-calculator me-2"></i>Set Points
                                    </div>
                                    <div class="card-body p-0">
                                        <ul class="list-group list-group-flush">
                                            <li class="list-group-item">
                                                <code>"five points"</code>
                                                <span class="text-muted">→ Sets to 5</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"ten"</code>
                                                <span class="text-muted">→ Sets to 10</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"twenty five"</code>
                                                <span class="text-muted">→ Sets to 25</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"maximum"</code>
                                                <span class="text-muted">→ Sets to 100</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"half"</code>
                                                <span class="text-muted">→ Sets to 50</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"zero"</code>
                                                <span class="text-muted">→ Sets to 0</span>
                                            </li>
                                        </ul>
                                    </div>
                                </div>
                            </div>
                            
                            <!-- Adjust Points Column -->
                            <div class="col-md-6">
                                <div class="card h-100">
                                    <div class="card-header bg-warning text-dark">
                                        <i class="fas fa-exchange-alt me-2"></i>Adjust Points
                                    </div>
                                    <div class="card-body p-0">
                                        <ul class="list-group list-group-flush">
                                            <li class="list-group-item">
                                                <code>"increase by five"</code>
                                                <span class="text-muted">→ Adds 5</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"decrease by ten"</code>
                                                <span class="text-muted">→ Subtracts 10</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"add three points"</code>
                                                <span class="text-muted">→ Adds 3</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"minus two"</code>
                                                <span class="text-muted">→ Subtracts 2</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"clear points"</code>
                                                <span class="text-muted">→ Clears input</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"reset"</code>
                                                <span class="text-muted">→ Clears input</span>
                                            </li>
                                        </ul>
                                    </div>
                                </div>
                            </div>
                            
                            <!-- Actions Row - Full Width -->
                            <div class="col-12">
                                <div class="card">
                                    <div class="card-header bg-primary text-white">
                                        <i class="fas fa-play-circle me-2"></i>Actions
                                    </div>
                                    <div class="card-body p-0">
                                        <ul class="list-group list-group-flush">
                                            <li class="list-group-item">
                                                <code>"save points"</code>
                                                <span class="text-muted">→ Saves and closes</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"submit"</code>
                                                <span class="text-muted">→ Saves and closes</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"cancel"</code>
                                                <span class="text-muted">→ Closes without saving</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"dismiss"</code>
                                                <span class="text-muted">→ Closes modal</span>
                                            </li>
                                            <li class="list-group-item">
                                                <code>"award points"</code>
                                                <span class="text-muted">→ Saves points</span>
                                            </li>
                                        </ul>
                                    </div>
                                </div>
                            </div>
                        </div>
                        
                        <!-- Tips Section -->
                        <div class="mt-4 p-4 bg-light rounded">
                            <h6 class="mb-3">
                                <i class="fas fa-lightbulb text-warning me-2"></i>
                                Tips for Best Results
                            </h6>
                            <div class="row g-2">
                                <div class="col-md-6">
                                    <div class="d-flex align-items-center mb-2">
                                        <span class="me-2 fs-5">🎤</span>
                                        <span>Speak clearly in a normal tone</span>
                                    </div>
                                </div>
                                <div class="col-md-6">
                                    <div class="d-flex align-items-center mb-2">
                                        <span class="me-2 fs-5">✅</span>
                                        <span>Allow microphone access when prompted</span>
                                    </div>
                                </div>
                                <div class="col-md-6">
                                    <div class="d-flex align-items-center mb-2">
                                        <span class="me-2 fs-5">🔇</span>
                                        <span>Works best in quiet environments</span>
                                    </div>
                                </div>
                                <div class="col-md-6">
                                    <div class="d-flex align-items-center mb-2">
                                        <span class="me-2 fs-5">⏱️</span>
                                        <span>Wait for feedback sound after speaking</span>
                                    </div>
                                </div>
                                <div class="col-md-6">
                                    <div class="d-flex align-items-center">
                                        <span class="me-2 fs-5">🎯</span>
                                        <span>Use exact phrases for best recognition</span>
                                    </div>
                                </div>
                                <div class="col-md-6">
                                    <div class="d-flex align-items-center">
                                        <span class="me-2 fs-5">🔄</span>
                                        <span>You can repeat commands if needed</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">
                            <i class="fas fa-times me-2"></i>Close
                        </button>
                        <button type="button" class="btn btn-success" onclick="testVoiceCommand()">
                            <i class="fas fa-microphone me-2"></i>Test Voice Recognition
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    // Remove existing modal if present
    const existingModal = document.getElementById('voiceHelpModal');
    if (existingModal) {
        existingModal.remove();
    }
    
    // Append modal to body
    document.body.insertAdjacentHTML('beforeend', helpModalHTML);
    
    // Initialize and show modal
    const modalElement = document.getElementById('voiceHelpModal');
    const modal = new bootstrap.Modal(modalElement, {
        backdrop: 'static',
        keyboard: true
    });
    
    modal.show();
    
    // Clean up modal when hidden
    modalElement.addEventListener('hidden.bs.modal', function () {
        this.remove();
    });
}
// Test voice recognition
function testVoiceCommand() {
    if (!speechRecognition) {
        initializeVoiceRecognition();
    }
    
    if (speechRecognition && !isListening) {
        try {
            speechRecognition.start();
            showVoiceFeedback('Testing voice recognition... Say something!', 'info');
            
            setTimeout(() => {
                if (isListening) {
                    stopVoiceRecognition();
                    showVoiceFeedback('Voice test complete', 'success');
                }
            }, 5000);
        } catch (error) {
            showVoiceFeedback('Error starting voice test: ' + error.message, 'error');
        }
    }
}

// Setup modal voice recognition
function setupModalVoiceRecognition() {
    const modalElement = document.getElementById('handRaiseModal');
    
    if (!modalElement) {
        console.error('handRaiseModal element not found - voice recognition disabled');
        console.log('Retrying voice recognition setup in 1 second...');
        // Retry after a delay in case DOM isn't fully loaded
        setTimeout(() => {
            const retryElement = document.getElementById('handRaiseModal');
            if (retryElement) {
                console.log('Retry successful - setting up voice recognition');
                setupModalVoiceRecognitionListeners(retryElement);
            } else {
                console.error('Modal element still not found after retry');
            }
        }, 1000);
        return;
    }
    
    setupModalVoiceRecognitionListeners(modalElement);
}

// Setup modal voice recognition event listeners
function setupModalVoiceRecognitionListeners(modalElement) {
    console.log('[Voice] Setting up modal event listeners for voice recognition');
    
    modalElement.addEventListener('show.bs.modal', function() {
        const modalHeader = modalElement.querySelector('.modal-header');
        if (modalHeader && !modalHeader.querySelector('.voice-indicator')) {
            const voiceIndicator = document.createElement('span');
            voiceIndicator.className = 'voice-indicator badge bg-success ms-2';
            voiceIndicator.innerHTML = '<i class="fas fa-microphone me-1"></i>Voice Active';
            voiceIndicator.id = 'modalVoiceIndicator';
            modalHeader.appendChild(voiceIndicator);
        }
        
        setTimeout(() => {
            startVoiceRecognition();
        }, 500);
        
        // Voice command help button is already in the HTML modal footer, no need to add dynamically
        // addVoiceCommandHelp();
    });
    
    modalElement.addEventListener('hidden.bs.modal', function() {
        stopVoiceRecognition();
        voiceRecognitionBlocked = false; // Reset blocked flag when modal closes
        
        // Remove voice indicator
        const voiceIndicator = document.getElementById('modalVoiceIndicator');
        if (voiceIndicator) {
            voiceIndicator.remove();
        }
    });
    
    document.addEventListener('keydown', function(e) {
        if (isHandRaiseModalVisible() && e.ctrlKey && e.code === 'Space') {
            e.preventDefault();
            if (isListening) {
                stopVoiceRecognition();
                showVoiceFeedback('Voice commands disabled', 'info');
            } else {
                startVoiceRecognition();
                showVoiceFeedback('Voice commands enabled', 'success');
            }
        }
    });
}

// Manual voice toggle function
function toggleVoiceRecognition() {
    if (!isListening) {
        startVoiceRecognition();
        const voiceToggleBtn = document.getElementById('voiceToggleBtn');
        const voiceStatusBadge = document.getElementById('voiceStatusBadge');
        
        if (voiceToggleBtn) {
            voiceToggleBtn.innerHTML = '<i class="fas fa-microphone-slash me-1"></i> Stop Voice';
            voiceToggleBtn.classList.remove('btn-outline-success');
            voiceToggleBtn.classList.add('btn-success');
        }
        
        if (voiceStatusBadge) {
            voiceStatusBadge.innerHTML = '<i class="fas fa-microphone"></i> Listening...';
            voiceStatusBadge.classList.remove('bg-info');
            voiceStatusBadge.classList.add('bg-success');
        }
    } else {
        stopVoiceRecognition();
        const voiceToggleBtn = document.getElementById('voiceToggleBtn');
        const voiceStatusBadge = document.getElementById('voiceStatusBadge');
        
        if (voiceToggleBtn) {
            voiceToggleBtn.innerHTML = '<i class="fas fa-microphone me-1"></i> Start Voice';
            voiceToggleBtn.classList.remove('btn-success');
            voiceToggleBtn.classList.add('btn-outline-success');
        }
        
        if (voiceStatusBadge) {
            voiceStatusBadge.innerHTML = '<i class="fas fa-microphone"></i> Ready';
            voiceStatusBadge.classList.remove('bg-success');
            voiceStatusBadge.classList.add('bg-info');
        }
    }
}

// Add CSS for voice feedback
document.addEventListener('DOMContentLoaded', function() {
    const voiceCSS = `
        .voice-active {
            animation: pulse 2s infinite;
        }
        
        @keyframes pulse {
            0% { box-shadow: 0 0 0 0 rgba(76, 175, 80, 0.7); }
            70% { box-shadow: 0 0 0 10px rgba(76, 175, 80, 0); }
            100% { box-shadow: 0 0 0 0 rgba(76, 175, 80, 0); }
        }
        
        #modalPointsInput:focus {
            border-color: #4CAF50;
            box-shadow: 0 0 0 0.2rem rgba(76, 175, 80, 0.25);
        }
    `;
    
    const style = document.createElement('style');
    style.textContent = voiceCSS;
    document.head.appendChild(style);
});

// ============================================
// STUDENTS LIST MODAL FUNCTIONS
// ============================================

let allStudentsData = [];
let studentsListModal = null;
let modalInitialized = false;
let manualAttendanceModal = null;
let manualAttendanceRows = [];

// Initialize students modal - only once
document.addEventListener('DOMContentLoaded', function() {
    if (!modalInitialized) {
        const modalEl = document.getElementById('studentsListModal');
        if (modalEl) {
            studentsListModal = new bootstrap.Modal(modalEl, {
                backdrop: 'static',
                keyboard: true
            });
            modalInitialized = true;
        }
    }

    const manualAttendanceEl = document.getElementById('manualAttendanceModal');
    if (manualAttendanceEl) {
        manualAttendanceModal = new bootstrap.Modal(manualAttendanceEl, {
            backdrop: 'static',
            keyboard: true
        });
    }
});

function getManualAttendanceRowKey(student) {
    return String(student.student_id || student.id || '').trim();
}

function normalizeStatusLabel(status) {
    const text = String(status || '').trim().toLowerCase();
    if (text === 'present') return 'Present';
    if (text === 'late') return 'Late';
    if (text === 'excused') return 'Excused';
    if (text === 'absent') return 'Absent';
    if (text === 'not marked') return 'Not Marked';
    return 'Not Marked';
}

function getStatusBadgeClass(status) {
    if (status === 'Present') return 'bg-success';
    if (status === 'Late') return 'bg-warning text-dark';
    if (status === 'Excused') return 'bg-info text-dark';
    if (status === 'Not Marked') return 'bg-light text-dark border';
    return 'bg-secondary';
}

function formatSectionBadgeText() {
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    if (currentSection || currentGrade) {
        let text = '';
        if (currentGrade) text += currentGrade + ' ';
        if (currentSection) text += currentSection;
        return text.trim();
    }
    return 'All Sections';
}

function renderManualAttendanceTable(rows) {
    const tableBody = document.getElementById('manualAttendanceTableBody');
    if (!tableBody) return;

    if (!rows || !rows.length) {
        tableBody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-4">No students found for the selected section.</td></tr>';
        return;
    }

    const statusOptions = ['Present', 'Absent', 'Late', 'Excused'];

    tableBody.innerHTML = rows.map((student) => {
        const key = getManualAttendanceRowKey(student);
        const status = normalizeStatusLabel(student.current_status);
        const actions = statusOptions.map((option) => {
            // Do not highlight the 'Absent' button if status is Not Marked
            let btnClass = 'btn btn-sm btn-outline-primary';
            if (option === status && status !== 'Not Marked' && option !== 'Absent') {
                btnClass = 'btn btn-sm btn-primary';
            }
            // Prevent highlighting 'Absent' if status is Not Marked
            if (option === 'Absent' && (status === 'Not Marked' || status !== 'Absent')) {
                btnClass = 'btn btn-sm btn-outline-primary';
            }
            return `<button type="button" class="${btnClass}" onclick="setManualAttendance('${key}', '${option}')">${option}</button>`;
        }).join(' ');

        return `
            <tr data-manual-key="${key}">
                <td>${student.name || 'Unknown'}</td>
                <td><span class="badge bg-info text-dark">${student.student_id || '-'}</span></td>
                <td>${student.grade_level || '-'}</td>
                <td><span class="badge bg-secondary">${student.section || '-'}</span></td>
                <td>
                    <span class="badge ${getStatusBadgeClass(status)}" data-role="manual-status-badge">${status}</span>
                </td>
                <td class="d-flex flex-wrap gap-1">${actions}</td>
            </tr>
        `;
    }).join('');
}

window.filterManualAttendanceList = function() {
    const input = document.getElementById('manualAttendanceSearchInput');
    const query = (input?.value || '').trim().toLowerCase();

    if (!query) {
        renderManualAttendanceTable(manualAttendanceRows);
        return;
    }

    const filtered = manualAttendanceRows.filter((student) => {
        return [
            student.name,
            student.student_id,
            student.grade_level,
            student.section
        ].some((value) => String(value || '').toLowerCase().includes(query));
    });

    renderManualAttendanceTable(filtered);
};

window.loadManualAttendanceList = async function() {
    const loadingEl = document.getElementById('manualAttendanceLoading');
    const errorEl = document.getElementById('manualAttendanceError');
    const sectionBadge = document.getElementById('manualAttendanceSectionBadge');

    if (loadingEl) loadingEl.style.display = 'block';
    if (errorEl) {
        errorEl.style.display = 'none';
        errorEl.textContent = '';
    }

    // Always use the current section and year from the UI for filtering and display
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    
    // Update the section badge in the modal
    if (sectionBadge) {
        if (currentSection || currentGrade) {
            let badgeText = '';
            if (currentGrade) badgeText += currentGrade + ' ';
            if (currentSection) badgeText += currentSection;
            sectionBadge.textContent = badgeText.trim();
        } else {
            sectionBadge.textContent = 'All Sections';
        }
    }

    try {
        const [studentsResponse, attendanceResponse] = await Promise.all([
            fetch('/api/students'),
            fetch('/get_all_attendance')
        ]);

        const studentsData = await studentsResponse.json();
        const attendanceData = await attendanceResponse.json();

        if (!studentsResponse.ok || !studentsData.success) {
            throw new Error(studentsData.message || 'Failed to load students');
        }

        const rawStudents = studentsData.students || [];
        const attendanceRecords = attendanceData.records || [];

        const attendanceByInternalId = new Map();
        attendanceRecords.forEach((record) => {
            attendanceByInternalId.set(String(record.student_id), normalizeStatusLabel(record.status));
        });

        // Filter by current section and grade from the UI
        let scopedStudents = rawStudents;
        if (currentSection) {
            scopedStudents = scopedStudents.filter((student) => String(student.section || '').trim() === currentSection);
        }
        if (currentGrade) {
            scopedStudents = scopedStudents.filter((student) => {
                const studentGrade = String(student.grade_level || student.grade || '').trim();
                return studentGrade === currentGrade;
            });
        }

        manualAttendanceRows = scopedStudents.map((student) => {
            const attendanceStatus = attendanceByInternalId.get(String(student.id));
            return {
                id: student.id,
                student_id: student.student_id,
                name: student.name || `${student.first_name || ''} ${student.last_name || ''}`.trim(),
                grade_level: student.grade_level || '-',
                section: student.section || '-',
                current_status: attendanceStatus ? normalizeStatusLabel(attendanceStatus) : 'Not Marked'
            };
        });

        renderManualAttendanceTable(manualAttendanceRows);
    } catch (error) {
        console.error('Error loading manual attendance list:', error);
        manualAttendanceRows = [];
        renderManualAttendanceTable([]);
        if (errorEl) {
            errorEl.textContent = error.message || 'Failed to load attendance data.';
            errorEl.style.display = 'block';
        }
    } finally {
        if (loadingEl) loadingEl.style.display = 'none';
    }
};

window.showManualAttendanceModal = async function() {
    if (!manualAttendanceModal) {
        const manualAttendanceEl = document.getElementById('manualAttendanceModal');
        if (!manualAttendanceEl) {
            showNotification('Manual attendance modal is not available.', 'error');
            return;
        }
        manualAttendanceModal = new bootstrap.Modal(manualAttendanceEl, {
            backdrop: 'static',
            keyboard: true
        });
    }

    // Show current filter info
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    if (currentSection || currentGrade) {
        showNotification(`Loading attendance for ${currentGrade} ${currentSection}`, 'info');
    }

    await loadManualAttendanceList();
    manualAttendanceModal.show();
};

window.setManualAttendance = async function(studentKey, status) {
    const row = manualAttendanceRows.find((student) => getManualAttendanceRowKey(student) === studentKey);
    if (!row) {
        showNotification('Student record not found.', 'error');
        return;
    }

    // Only allow valid statuses to be sent
    const validStatuses = ['Present', 'Absent', 'Late', 'Excused'];
    let sendStatus = normalizeStatusLabel(status);
    if (!validStatuses.includes(sendStatus)) {
        showNotification('Invalid status selected.', 'error');
        return;
    }

    const payload = {
        student_id: row.student_id,
        status: sendStatus
    };

    try {
        const response = await fetch('/update_attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.message || 'Failed to update attendance');
        }

        row.current_status = sendStatus;
        filterManualAttendanceList();
        showNotification(`${row.name}: ${row.current_status}`, 'success');
    } catch (error) {
        console.error('Manual attendance update failed:', error);
        showNotification(error.message || 'Unable to update attendance.', 'error');
    }
};

// Show students list modal
window.showStudentsListModal = async function() {
    console.log('showStudentsListModal called');
    
    // If modal not initialized yet, initialize it once
    if (!modalInitialized) {
        const modalEl = document.getElementById('studentsListModal');
        if (modalEl) {
            studentsListModal = new bootstrap.Modal(modalEl, {
                backdrop: 'static',
                keyboard: true
            });
            modalInitialized = true;
        }
    }
    
    if (!studentsListModal) {
        console.error('Students list modal not initialized - modal element not found');
        alert('Error: Modal not initialized. Please refresh the page.');
        return;
    }
    
    // Load students first
    await loadStudentsList();
    
    // Then show modal
    studentsListModal.show();
    
    // Show notification about section filter
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    if (currentSection || currentGrade) {
        showNotification(`Showing students from ${currentGrade} ${currentSection}`, 'info');
    } else {
        showNotification('Showing all students from all sections', 'info');
    }
    
    // Update modal header to show section filter status
    setTimeout(() => {
        const modalTitle = document.querySelector('#studentsListModal .modal-title');
        if (modalTitle) {
            const currentSection = getCurrentSection();
            const currentGrade = getCurrentGrade();
            if (currentSection || currentGrade) {
                let badgeText = '';
                if (currentGrade) badgeText += currentGrade + ' ';
                if (currentSection) badgeText += currentSection;
                modalTitle.innerHTML = `<i class="fas fa-users me-2"></i>Students List - <span class="badge bg-primary">${badgeText.trim()}</span>`;
            } else {
                modalTitle.innerHTML = `<i class="fas fa-users me-2"></i>Students List - <span class="badge bg-secondary">All Sections</span>`;
            }
        }
    }, 100);
    
    // Force full width on all elements after modal is shown
    setTimeout(() => {
        const modal = document.getElementById('studentsListModal');
        const modalDialog = modal.querySelector('.modal-dialog');
        const modalContent = modal.querySelector('.modal-content');
        const modalBody = modal.querySelector('.modal-body');
        const container = document.getElementById('studentsListContainer');
        
        if (modalDialog) {
            modalDialog.style.maxWidth = '85vw';
            modalDialog.style.width = '85vw';
            modalDialog.style.margin = '1.75rem auto';
        }
        if (modalContent) {
            modalContent.style.width = '100%';
        }
        if (modalBody) {
            modalBody.style.width = '100%';
        }
        if (container) {
            container.style.width = '100%';
            container.style.margin = '0';
        }
        console.log('Modal set to 85vw width');
    }, 50);
};

// Load students from database - UPDATED with current section filtering
async function loadStudentsList() {
    const container = document.getElementById('studentsListContainer');
    const loadingSpinner = document.getElementById('studentsLoadingSpinner');
    const errorMessage = document.getElementById('studentsErrorMessage');
    const emptyState = document.getElementById('studentsEmptyState');
    const totalCountEl = document.getElementById('totalStudentsCount');
    const filteredCountEl = document.getElementById('filteredStudentsCount');
    
    // Show loading
    container.innerHTML = '';
    loadingSpinner.style.display = 'block';
    errorMessage.style.display = 'none';
    emptyState.style.display = 'none';
    
    try {
        // Call API to get students
        const response = await fetch('/api/students');
        
        if (!response.ok) {
            throw new Error('Failed to fetch students');
        }
        
        const data = await response.json();
        // The API returns an array of students directly or in a students property
        allStudentsData = Array.isArray(data) ? data : (data.students || []);
        
        // Hide loading
        loadingSpinner.style.display = 'none';
        
        // Filter by current section and grade from UI
        const currentSection = getCurrentSection();
        const currentGrade = getCurrentGrade();
        
        let filteredBySection = allStudentsData;
        
        if (currentSection) {
            filteredBySection = filteredBySection.filter(student => {
                const studentSection = (student.section || '').trim();
                return studentSection === currentSection;
            });
        }
        
        if (currentGrade) {
            filteredBySection = filteredBySection.filter(student => {
                const studentGrade = (student.grade_level || student.grade || '').trim();
                return studentGrade === currentGrade;
            });
        }
        
        console.log(`Filtered students by section "${currentSection}" and grade "${currentGrade}": ${filteredBySection.length} of ${allStudentsData.length} students`);
        
        // Update counts
        totalCountEl.textContent = allStudentsData.length;
        filteredCountEl.textContent = filteredBySection.length;
        
        // Update badge on button
        const badge = document.getElementById('studentCountBadge');
        if (badge && filteredBySection.length > 0) {
            badge.textContent = filteredBySection.length;
            badge.style.display = 'block';
        }
        
        if (filteredBySection.length === 0) {
            emptyState.style.display = 'block';
        } else {
            renderStudentsList(filteredBySection);
        }
        
    } catch (error) {
        console.error('Error loading students:', error);
        loadingSpinner.style.display = 'none';
        errorMessage.style.display = 'block';
        document.getElementById('studentsErrorText').textContent = error.message;
    }
}

// Render students list
function renderStudentsList(students) {
    const container = document.getElementById('studentsListContainer');
    container.innerHTML = '';
    
    if (students.length === 0) {
        document.getElementById('studentsEmptyState').style.display = 'block';
        return;
    }
    
    document.getElementById('studentsEmptyState').style.display = 'none';
    
    students.forEach(student => {
        const card = createStudentCard(student);
        container.appendChild(card);
    });
}

// Create student card element
function createStudentCard(student) {
    const col = document.createElement('div');
    col.className = 'col-xl-2 col-lg-3 col-md-4 col-sm-6';
    
    // Build student info from API data
    const studentName = student.name || `${student.first_name || ''} ${student.last_name || ''}`.trim() || 'Unknown';
    const studentId = student.student_id || student.id || 'N/A';
    const sectionInfo = student.section || 'No section';
    const gradeInfo = student.grade_level || student.grade || '';
    
    // Use image URL as returned by backend - it already has the correct path
    let imageUrl = student.image_url || student.image || '';
    
    // Only add prefix if it's a plain filename without any path
    if (imageUrl && !imageUrl.includes('/') && !imageUrl.startsWith('http')) {
        imageUrl = `/static/uploads/${imageUrl}`;
    }
    
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    const isMatchingFilter = (currentSection ? sectionInfo === currentSection : true) && 
                             (currentGrade ? gradeInfo === currentGrade : true);
    
    col.innerHTML = `
        <div class="card h-100 shadow-sm hover-shadow transition">
            <div class="card-body p-3">
                <div class="text-center mb-3">
                    ${imageUrl ? 
                        `<img src="${imageUrl}" class="rounded-circle mb-2" 
                              style="width: 90px; height: 90px; object-fit: cover; border: 3px solid #e9ecef;" 
                              alt="${studentName}"
                              onerror="this.outerHTML='<div class=\'rounded-circle bg-primary text-white d-flex align-items-center justify-content-center mx-auto mb-2\' style=\'width: 90px; height: 90px; border: 3px solid #e9ecef; font-size: 36px;\'><i class=\'fas fa-user\'></i></div>';">` 
                        : 
                        `<div class="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center mx-auto mb-2" 
                              style="width: 90px; height: 90px; border: 3px solid #e9ecef; font-size: 36px;">
                            <i class="fas fa-user"></i>
                         </div>`
                    }
                    <h6 class="mb-1 fw-bold text-truncate" title="${studentName}">${studentName}</h6>
                </div>
                <div class="student-details">
                    <p class="mb-2 text-muted small">
                        <i class="fas fa-id-card me-1 text-primary"></i>
                        <strong>ID:</strong> <span class="text-truncate d-inline-block" style="max-width: 120px;" title="${studentId}">${studentId}</span>
                    </p>
                    ${student.email ? `
                        <p class="mb-2 text-muted small">
                            <i class="fas fa-envelope me-1 text-primary"></i>
                            <strong>Email:</strong> <span class="text-truncate d-inline-block" style="max-width: 100%;" title="${student.email}">${student.email}</span>
                        </p>
                    ` : ''}
                    ${gradeInfo ? `
                        <p class="mb-2 text-muted small">
                            <i class="fas fa-graduation-cap me-1 text-primary"></i>
                            <strong>Grade:</strong> ${gradeInfo}
                        </p>
                    ` : ''}
                    <p class="mb-2 text-muted small">
                        <i class="fas fa-users me-1 text-primary"></i>
                        <strong>Section:</strong> 
                        <span class="badge ${isMatchingFilter ? 'bg-success' : 'bg-secondary'}" 
                              title="${isMatchingFilter ? 'Current filter match' : sectionInfo}">
                            ${sectionInfo}
                        </span>
                    </p>
                    ${student.gender ? `
                        <div class="text-center mt-2">
                            <span class="badge bg-info">${student.gender}</span>
                        </div>
                    ` : ''}
                </div>
            </div>
            <div class="card-footer bg-light border-top p-2">
                <button class="btn btn-primary btn-sm w-100" onclick="AcknowledgeStudentDetails('${studentId}')">
                    <i class="fas fa-eye me-1"></i>Acknowledge
                </button>
            </div>
        </div>
    `;
    
    return col;
}

// View student details
window.AcknowledgeStudentDetails = function(studentId) {
    // Find the student from the loaded data
    const student = allStudentsData.find(s => (s.student_id || s.id) === studentId);
    
    if (!student) {
        showNotification('Student not found', 'error');
        console.error('Student not found:', studentId);
        return;
    }
    
    console.log('Acknowledging student:', student);
    
    // Build student info
    const studentName = student.name || `${student.first_name || ''} ${student.last_name || ''}`.trim() || 'Unknown';
    const sectionInfo = student.section || 'No section';
    const gradeInfo = student.grade_level || student.grade || '';
    
    // Get image URL
    let imageUrl = student.image_url || student.image || '';
    if (imageUrl && !imageUrl.includes('/') && !imageUrl.startsWith('http')) {
        imageUrl = `/static/uploads/${imageUrl}`;
    }
    
    // Update modal content
    document.getElementById('modalPersonName').textContent = studentName;
    document.getElementById('modalPersonId').textContent = studentId;
    document.getElementById('modalPersonSection').textContent = sectionInfo;
    document.getElementById('modalPersonConfidence').textContent = gradeInfo || 'N/A';
    
    // Update hand position text (hide it for manual acknowledgment)
    const handSideEl = document.getElementById('modalHandSide');
    if (handSideEl) {
        handSideEl.textContent = '👤 Manual Acknowledgment';
        handSideEl.className = 'badge bg-info';
    }
    
    // Update face image in modal
    const faceImageDiv = document.getElementById('modalFaceImage');
    if (faceImageDiv) {
        if (imageUrl) {
            faceImageDiv.innerHTML = `
                <div class="text-center">
                    <img src="${imageUrl}" class="img-fluid rounded shadow" 
                         style="max-height: 200px; border: 3px solid #4facfe; object-fit: cover;" 
                         alt="${studentName}'s Profile"
                         onerror="this.onerror=null; this.outerHTML='<div class=\\'rounded-circle bg-primary text-white d-flex align-items-center justify-content-center mx-auto\\' style=\\'width: 150px; height: 150px; font-size: 60px;\\'><i class=\\'fas fa-user\\'></i></div>';">
                    <p class="text-muted mt-2">${studentName}</p>
                </div>
            `;
        } else {
            // Fallback to icon if no image
            faceImageDiv.innerHTML = `
                <div class="text-center text-muted">
                    <div class="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center mx-auto mb-3" 
                         style="width: 150px; height: 150px; font-size: 60px;">
                        <i class="fas fa-user"></i>
                    </div>
                    <p class="mb-1">${studentName}</p>
                    <small class="text-muted">No profile image available</small>
                </div>
            `;
        }
    }
    
    // Check if modal is initialized
    if (!modal) {
        const modalElement = document.getElementById('handRaiseModal');
        if (modalElement) {
            modal = new bootstrap.Modal(modalElement);
        } else {
            showNotification('Modal not found. Please refresh the page.', 'error');
            return;
        }
    }
    // close studentlist modal if open
    const studentsListElement = document.getElementById('studentsListModal');
    if (studentsListElement && studentsListElement.classList.contains('show')) {
        studentsListModal.hide();
    }
    // Show modal
    modal.show();
    
    // Play notification sound
    playNotificationSound();
    
    // Show success notification
    showNotification(`Viewing details for ${studentName}`, 'info');
};

// Filter students list based on search input
window.filterStudentsList = function() {
    const searchInput = document.getElementById('studentSearchInput');
    const searchTerm = searchInput.value.toLowerCase().trim();
    
    // First filter by current section and grade
    const currentSection = getCurrentSection();
    const currentGrade = getCurrentGrade();
    
    let studentsToFilter = allStudentsData;
    
    if (currentSection) {
        studentsToFilter = studentsToFilter.filter(student => {
            const studentSection = (student.section || '').trim();
            return studentSection === currentSection;
        });
    }
    
    if (currentGrade) {
        studentsToFilter = studentsToFilter.filter(student => {
            const studentGrade = (student.grade_level || student.grade || '').trim();
            return studentGrade === currentGrade;
        });
    }
    
    // If no search term, show filtered results
    if (!searchTerm) {
        renderStudentsList(studentsToFilter);
        document.getElementById('filteredStudentsCount').textContent = studentsToFilter.length;
        return;
    }
    
    // Apply search filter on section-filtered students
    const filtered = studentsToFilter.filter(student => {
        const name = (student.name || '').toLowerCase();
        const firstName = (student.first_name || '').toLowerCase();
        const lastName = (student.last_name || '').toLowerCase();
        const studentId = (student.student_id || '').toLowerCase();
        const section = (student.section || '').toLowerCase();
        const gradeLevel = (student.grade_level || '').toLowerCase();
        const email = (student.email || '').toLowerCase();
        
        return name.includes(searchTerm) || 
               firstName.includes(searchTerm) ||
               lastName.includes(searchTerm) ||
               studentId.includes(searchTerm) || 
               section.includes(searchTerm) ||
               gradeLevel.includes(searchTerm) ||
               email.includes(searchTerm);
    });
    
    renderStudentsList(filtered);
    document.getElementById('filteredStudentsCount').textContent = filtered.length;
};

// Refresh students list
window.refreshStudentsList = async function() {
    await loadStudentsList();
};

// Add hover effect CSS
document.addEventListener('DOMContentLoaded', function() {
    const studentModalCSS = `
        .hover-shadow {
            transition: all 0.3s ease;
        }
        .hover-shadow:hover {
            transform: translateY(-5px);
            box-shadow: 0 0.5rem 1rem rgba(0, 0, 0, 0.15) !important;
        }
        .transition {
            transition: all 0.3s ease;
        }
        /* Override Bootstrap's modal constraints at all levels */
        .students-modal-wide {
            max-width: 85vw !important;
            width: 85vw !important;
        }
        #studentsListModal .modal-dialog {
            max-width: 85vw !important;
            width: 85vw !important;
            margin: 1.75rem auto !important;
        }
        #studentsListModal.show .modal-dialog {
            max-width: 85vw !important;
            width: 85vw !important;
        }
        #studentsListModal .modal-body {
            max-height: 75vh;
            overflow-y: auto;
            padding: 2rem;
        }
        #studentsListModal .modal-content {
            border-radius: 1rem;
            min-height: 70vh;
            width: 100%;
        }
        #studentsListContainer {
            width: 100%;
        }
        #studentsListContainer .card {
            height: 100%;
            min-height: 350px;
            display: flex;
            flex-direction: column;
        }
        #studentsListContainer .card-body {
            flex: 1;
        }
        #studentsListContainer .card-footer {
            margin-top: auto;
        }
        #studentsListContainer .student-details {
            font-size: 0.9rem;
        }
        
        /* Section Filter Indicator */
        #sectionFilterIndicator {
            border-radius: 8px;
            background: linear-gradient(135deg, #e3f2fd 0%, #bbdef5 100%);
            border-left: 4px solid #2196F3;
            font-weight: 500;
            transition: all 0.3s ease;
        }
        
        #sectionFilterIndicator i {
            color: #2196F3;
        }
        
        /* Manual attendance modal section badge */
        #manualAttendanceSectionBadge {
            font-size: 0.9rem;
            padding: 0.4rem 0.8rem;
            background-color: #17a2b8;
            color: white;
            border-radius: 20px;
        }
        
        /* Attendance summary modal section badge */
        .modal-title .badge {
            font-size: 0.85rem;
            padding: 0.35rem 0.7rem;
        }
    `;
    
    const style = document.createElement('style');
    style.textContent = studentModalCSS;
    document.head.appendChild(style);
});