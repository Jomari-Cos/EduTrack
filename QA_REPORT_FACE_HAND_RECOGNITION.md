# QA Report: Real-Time Face Recognition + Hand Raise Detection
## Latency & Reliability Analysis for Classroom Environments

**Report Date**: April 18, 2026  
**Target System**: SmartC Face Recognition + Hand Raise Detection  
**Target Latency**: <150ms end-to-end for modal triggering  
**Scope**: WebSocket transport, tracking, face detection, hand detection, rendering

---

## 1. Diagnostic Checklist – Root Causes by Subsystem

### 1.1 Tracking Subsystem (Face Continuity)
When a person moves quickly or is temporarily lost from tracking, the system may fail to maintain track continuity or re-acquire the track.

#### Configuration Parameters to Audit
| Parameter | File | Current Value | Issue Symptom | Check |
|-----------|------|---------------|---------------|-------|
| `max_disappeared` | `face_system.py` FaceTracker | 30 frames | Track lost too quickly during occlusion/blur | If person exits for 1s, track should re-match quickly on return |
| `iou_threshold` | FaceTracker.__init__ | 0.5 | Tracks match based on bounding box overlap | May be too strict for fast motion; test with value 0.35–0.50 |
| `max_distance` | FaceTracker.__init__ | 0.6 | Center distance ratio for matching | Check if person moves >60% of bbox diameter between frames → unmatched |
| Embedding weight | FaceTracker._match_tracks | 0.30 (if available) | ReID embedding distance cosine | At low recognition FPS, embeddings may be stale; weight should reduce over time |
| IOU + embedding combo | _match_tracks cost_matrix | 50% IOU + 30% emb + 20% center | Weights should favor geometry when embeddings are absent | Check if fast mode (no embeddings) degrades matching |

#### Diagnostic Steps
```
1. Log track matching cost matrix for each frame:
   - Print best_score and threshold comparison
   - Log IOU, center_score, emb_distance for top-3 matches
   - Alert if matched score < 0.28 (marginal match)

2. Monitor track age and disappeared counter:
   - Alert if track suddenly jumps disappeared from 0 → max_disappeared
   - Log frame gap when disappearing and reappearing

3. Check embedding staleness:
   - Log timestamp delta between track embedding update and current frame
   - Alert if >2 seconds old and track still active
   
4. Test occlusion recovery:
   - Quick cover → uncover (< 1 second)
   - Person exits frame → re-enters (< 2 seconds)
   - Expected: Same track ID maintained, no flicker
```

#### Tuning Guidance
- **Too many lost tracks**: Reduce `max_disappeared` from 30 → 20 or increase IOU threshold tolerance (relax matching)
- **Track IDs changing on fast motion**: Reduce `iou_threshold` to 0.35 and boost center_score weight to 0.45
- **False re-matches after occlusion**: Increase `max_disappeared` to 40 and enforce stricter embedding distance (emb threshold 0.35 → 0.25)

---

### 1.2 Face Detection Pipeline (Inference Latency)
The face detection model may be bottlenecked by:
- Model inference time
- Input frame resolution
- JPEG decoding on backend
- Confidence thresholds filtering valid detections

#### Configuration Parameters
| Parameter | File | Current Value | Issue Symptom | Check |
|-----------|------|---------------|---------------|-------|
| `ai_input_max_side` | main.py websocket_recognize | 960px | Backend resizes frames before inference | Lower = faster, but misses far/small faces |
| Face confidence threshold | face_system.py recognize_faces | ~0.35 (estimated) | Min detection confidence | Too high → misses faces; too low → false positives |
| Frame resolution (source) | face_recognize.js CAMERA_CAPTURE_CONSTRAINTS | 3840×2160 (4K UHD) | Video codec and transfer latency | Lower resolution → faster capture/encode |
| JPEG quality | face_recognize.js wsCurrentJpegQuality | 0.66 adaptive | Compression vs. detail trade-off | Check if adaptive tuning oscillates |

#### Diagnostic Steps
```
1. Measure inference latency per stage:
   - Hook face_system.recognize_faces():
     * t0 = before model.get() call
     * t1 = after get()
     * t2 = after tracking update
     * Log as: inf_ms = (t1-t0), track_ms = (t2-t1)
   - Alert if inf_ms > 80ms (indicates model bottleneck)
   - Alert if track_ms > 30ms (indicates matcher issue)

2. Log frame size distribution:
   - Track which resolutions frames arrive at backend
   - Alert if frame_width < 480 (too small for small faces)

3. Monitor JPEG decode performance:
   - Time cv2.imdecode() call
   - Alert if > 20ms (slow decoder)

4. Check missed detections:
   - Compare manual annotation vs. detected faces
   - Measure false negative rate by distance (front vs. back row)
```

#### Tuning Guidance
- **Inference too slow**: Reduce `ai_input_max_side` 960 → 640 (trades accuracy for speed)
- **Missing faces at back of room**: Increase `ai_input_max_side` 960 → 1400 and add model optimization (TensorRT, ONNX)
- **Too much noise/false positives**: Raise face confidence threshold 0.35 → 0.50
- **Oscillating frame quality**: Reduce WebSocket quality step 0.010 → 0.005 and increase tuning interval 1500ms → 3000ms

---

### 1.3 Hand Detection Subsystem (MediaPipe Latency)
Hand detection runs **independently per frame** (decoupled from face recognition), so low recognition FPS should NOT affect hand detection latency.

#### Configuration Parameters
| Parameter | File | Current Value | Issue Symptom | Check |
|-----------|------|---------------|---------------|-------|
| Hand model confidence | face_system.py HandDetection | min_detection_confidence=0.35 | MediaPipe hand threshold | Too high → misses hands; too low → false positives |
| Tracking confidence | HandDetection.__init__ | min_tracking_confidence=0.35 | MediaPipe hand tracking smoothness | Lower = more flickering; higher = lost hands |
| Max hands | HandDetection.__init__ | max_num_hands=8 | Simultaneous hand detections | Higher = slower; 8 is good for classroom |
| Hand landmarks check | is_open_palm_simple() | Fingertip position logic | Validates raised hand pose | May reject valid raises if thresholds too strict |
| Hand detection skip frames | face_system.py detect_hands_and_check_modal_independent | 1 (every frame) | Frame skipping for hand processing | Should be 1; check if accidentally increased |

#### Diagnostic Steps
```
1. Measure MediaPipe inference latency:
   - Hook HandDetection.detect_hands():
     * t0 = before self.hands.process()
     * t1 = after process()
     * Log as: hand_inf_ms = t1-t0
   - Alert if > 25ms (model bottleneck)

2. Monitor hand detection rate:
   - Count frames with hands vs. frames processed
   - Alert if drop below 90% when raised hand present

3. Validate raised hand detection:
   - Test is_open_palm_simple() with different hand poses:
     * Fully raised, fingers spread
     * Partially raised (elbow bent)
     * Hand at chest level
     * Hand rotated/tilted
   - Log rejection reason for each pose

4. Check hand bounding consistency:
   - Ensure hand box doesn't jitter across frames
   - Alert if y-coordinate (height) oscillates by >30px
```

#### Tuning Guidance
- **Hand detection misses**: Lower `min_detection_confidence` 0.35 → 0.25
- **Too much false positives**: Raise `min_detection_confidence` 0.35 → 0.50
- **Hand landmarks jitter**: Lower `min_tracking_confidence` 0.35 → 0.25
- **Raised hand not detected**: Adjust `is_open_palm_simple()` thresholds:
  - `raised_count` threshold: currently 3/5 fingers above wrist (try 2/5 for partial raises)
  - `extended_fingers` threshold: currently 2/4 (try 1/4 for relaxed hands)
  - Spread check: currently relies on x-coordinate distance (check if too strict)

---

### 1.4 Transport & Network (WebSocket Latency)
The WebSocket pipeline has the largest variance in latency due to network buffering, JPEG compression, and adaptive tuning.

#### Configuration Parameters
| Parameter | File | Current Value | Issue Symptom | Check |
|-----------|------|---------------|---------------|-------|
| Frame resolution (TX) | face_recognize.js wsCurrentMaxFrameSide | 1200–1920 px adaptive | Adaptive frame size scaling | Check if oscillating rapidly |
| JPEG quality (TX) | wsCurrentJpegQuality | 0.66 adaptive | Compression level | Higher = larger payload, lower = artifacts |
| Latency EMA window | wsLatencyEMA | Not explicitly timestamped | Moving average of WS roundtrip | Check if lagging behind real network state |
| Tune interval | WS_ADAPTIVE_TUNE_INTERVAL_MS | 1500ms | How often adaptive tuning runs | Too frequent → oscillation; too rare → slow adapt |
| Downgrade threshold | wsLatencyEMA compare | ~420–500ms estimated | Trigger frame reduction | If network latency > threshold, reduce frame size |
| Upgrade threshold | wsLatencyEMA compare | ~240–300ms estimated | Trigger frame increase | If latency < threshold, increase frame size |
| WebSocket receive buffer | ws.receive() loop | default | OS-level buffering | May introduce jitter if full |

#### Diagnostic Steps
```
1. Measure end-to-end WebSocket latency:
   - Frontend: record t_send = performance.now() before ws.send(frame)
   - Include t_send in frame message as 'client_ts'
   - Backend: record t_recv = time.time() when message received
   - Backend: include t_recv in response as 'server_ts'
   - Frontend: record t_recv_response when response received
   - Calculate: network_latency = (t_recv - t_send) + (t_recv_response - t_recv)
   - Log as: ws_latency_ms = network_latency * 1000
   - Sample every 10 frames, compute EMA over 5 second window

2. Monitor frame adaptive tuning:
   - Log wsCurrentMaxFrameSide and wsCurrentJpegQuality every 1 second
   - Alert if either oscillates (changes >2 times in 10 seconds)
   - Check if EMA threshold logic is correct

3. Measure JPEG encoding latency:
   - Log encoding time: canvas.toDataURL('image/jpeg', wsCurrentJpegQuality)
   - Alert if > 30ms (codec bottleneck)

4. Test network loss scenarios:
   - Introduce 50ms extra latency (tc qdisc on Linux, NetLimiter on Windows)
   - Introduce 5% packet loss
   - Verify frame size downgrade occurs within 5 seconds
   - Verify quality recovery when latency improves

5. Monitor message queue depth:
   - Count frames sent vs. frames acknowledged
   - Alert if depth > 5 (indicates backend congestion)
```

#### Tuning Guidance
- **WebSocket latency >150ms consistently**: 
  - Reduce `wsCurrentMaxFrameSide` hardcoded minimum 1200 → 800
  - Reduce `wsCurrentJpegQuality` hardcoded minimum 0.50 → 0.35
  - Increase `WS_ADAPTIVE_TUNE_INTERVAL_MS` 1500 → 3000ms
- **Oscillating frame size**: 
  - Increase thresholds: downgrade 500 → 600ms, upgrade 300 → 400ms
  - Reduce tuning step 20–30px → 10–15px
- **JPEG artifacts**: Lower quality floor 0.50 → 0.55, or switch to WebP (if browser supports)

---

### 1.5 Render Loop Timing (Canvas Updates)
The render loop pushes results to the DOM canvas at 60 FPS (assuming monitor refresh). Delays here cause visual latency.

#### Configuration Parameters
| Parameter | File | Current Value | Issue Symptom | Check |
|-----------|------|---------------|---------------|-------|
| Render FPS target | face_recognize.js renderFPS | 60 | Canvas update rate | Lower = more latency; 60 is standard for 60Hz monitors |
| Smoothing alpha | FACE_MIN/MAX/TURBO_SMOOTHING_ALPHA | 0.50–0.985 | Position interpolation during render | Too high → lag; too low → jitter |
| Result hold window | RESULT_HOLD_MS | 2500ms | How long to display stale results | Too high → shows old faces; too low → flickers on gaps |
| Prediction time | FACE_PREDICTION_BASE/MAX_MS | 55–140ms | Lead time for prediction-based smoothing | Higher = more responsive; too high = overshooting |

#### Diagnostic Steps
```
1. Measure actual render loop FPS:
   - Hook renderRecognitionFrame():
     * t0 = start of function
     * t1 = after canvas clear
     * t2 = after drawFace loop
     * t3 = end of function
   - Compute loop_time_ms = t3 - t0
   - Alert if > 16.67ms (cannot hit 60 FPS)
   - Alert if inconsistent: std_dev > 5ms (indicates dropped frames)

2. Profile canvas operations:
   - Break out: context.clearRect(), drawImage(), fillText() timings
   - Alert if any single operation > 10ms
   - Compare 1080p vs. 4K camera performance

3. Monitor smoothing lag:
   - Log raw bbox from detection vs. smoothed bbox rendered
   - Measure lag distance in pixels
   - Alert if > 30px for slow motion (indicates over-smoothing)

4. Test rapid face swaps:
   - Two faces visible, person A exits, person B enters
   - Measure time from A's bbox to B's bbox visible on screen
   - Expected: <100ms (detection + smoothing + render)
```

#### Tuning Guidance
- **Render lag >30ms**: 
  - Profile canvas operations (see diagnostic step 2)
  - Reduce smoothing: `FACE_MIN_SMOOTHING_ALPHA` 0.50 → 0.30
  - Lower update frequency (skip every other face detection)
- **Face position lag too high**: Reduce `FACE_PREDICTION_BASE_MS` 55 → 30
- **Face jittering**: Increase `FACE_MIN_SMOOTHING_ALPHA` 0.50 → 0.70

---

## 2. Test Matrix – Realistic Classroom Scenarios

### Test Scenario 1: Slow Classroom Entry
**Setup**:
- Student enters frame from left, walks slowly (~0.5 m/s) to center
- Duration: 3–4 seconds
- Distance: 1.5–2 meters
- Expected: Track continuously, name appears within 2 seconds

**Expected Behavior**:
- Detection latency: <100ms from entry to bbox
- Identification latency: <2000ms (allow recognition retry)
- Tracking continuity: 100% (no track ID flips)
- Hand detection: Ready within 1s of entry

**What to Check if Lag**:
1. Is track ID changing frame-to-frame? → Tracking subsystem issue
2. Is name appearing after 5+ seconds? → Recognition bottleneck or embedding stale
3. Is position jittering? → Render smoothing over-aggressive
4. Is hand detection responding? → Check hand landmark feedback

**Metrics to Log**:
| Metric | Target | Log Point |
|--------|--------|-----------|
| Entry→Detection | <100ms | Time from frame entry to first bbox |
| Detection→Recognition | <2000ms | Bbox appears before name |
| Track continuity | 100% | Count track ID changes |
| Hand ready | <1000ms | Hand detection active after entry |
| Render lag | <33ms | Canvas update time |

---

### Test Scenario 2: Fast Motion & Quick Exit
**Setup**:
- Student walks quickly (1.5+ m/s) across frame
- Exits frame entirely for 0.5–1 second
- Re-enters frame (may be different position)
- Duration: 6–8 seconds total

**Expected Behavior**:
- Track survives exit/re-entry within 1 second
- Position smoothing remains tight (< 50px lag)
- Re-identification instant (embedding cache)
- No duplicate tracks created

**What to Check if Lag**:
1. Track ID lost? → `max_disappeared` too low or IOU threshold too strict
2. Position overshoots/lagging? → Smoothing prediction too aggressive
3. Name disappears then re-appears? → Identity cache not working
4. Two tracks for same person? → Matcher cost threshold too low

**Metrics to Log**:
| Metric | Target | Log Point |
|--------|--------|-----------|
| Exit→Re-entry track | Same ID | Exit frame ts to re-entry ts |
| Motion smoothness | <50px lag | Difference between raw & smoothed bbox |
| Identity consistency | 100% | No name flickering |
| Duplicate prevention | 0 | No duplicate track creation |

---

### Test Scenario 3: Occlusion & Unblocking
**Setup**:
- Student partially obscured by another person (50% occlusion)
- Duration: 2–3 seconds
- Then moves to clear area
- Repeat 3 times

**Expected Behavior**:
- Track survives occlusion without flicker
- Name visible before/after (identity cached)
- No ghost bboxes (false positives) during occlusion
- Hand detection recovers within 0.5s of unblocking

**What to Check if Lag**:
1. Track disappears during occlusion? → Confidence too strict or occlusion not modeled
2. Multiple overlapping bboxes? → Duplicate detection or bad suppression
3. Name disappears/reappears? → Identity cache expiration time too short
4. Hand detection delayed after unblock? → Hand model not re-detecting quickly

**Metrics to Log**:
| Metric | Target | Log Point |
|--------|--------|-----------|
| Occlusion tracking | Yes | Track present during 2–3s occlusion |
| Name visibility | Continuous | No name flicker during occlusion |
| False positives | 0 | No ghost bboxes |
| Hand recovery | <500ms | Hand detection after unblock |

---

### Test Scenario 4: Hand Raise at Varying Distances
**Setup**:
- Student at back of room (~6 meters) raises hand
- Student at middle (~3 meters) raises hand
- Student at front (~1 meter) raises hand
- Each raise lasts 2–3 seconds
- Repeat for 5 students

**Expected Behavior**:
- Hand detection triggers for all distances
- Modal appears <150ms after detection
- Hand landmarks tracked smoothly
- No false positives (resting hand = no modal)

**What to Check if Lag**:
1. Back-row hand not detected? → Model not sensitive enough or far-hand landmarks unreliable
2. Modal delay >150ms? → Hand detection or modal rendering bottleneck
3. Hand landmarks jitter? → Tracking confidence too low
4. Resting hand triggers modal? → Pose validation too loose

**Metrics to Log**:
| Metric | Target | Log Point |
|--------|--------|-----------|
| Detection rate (back) | >95% | Hand raised at 6m distance |
| Detection rate (middle) | >98% | Hand raised at 3m distance |
| Detection rate (front) | 100% | Hand raised at 1m distance |
| Modal latency | <150ms | Hand pose valid → modal visible |
| Landmark smoothness | <20px jitter | Wrist y-coordinate oscillation |
| False positive rate | <5% | Resting hands (no modal) |

---

### Test Scenario 5: Dual-Camera Simultaneous Raises
**Setup**:
- Two cameras (A: front, B: side)
- At t=0: Student A on camera A raises hand
- At t=500ms: Student B on camera B raises hand
- Both holds raised hand for 3 seconds
- Verify first-raiser arbitration

**Expected Behavior**:
- Both hands detected within 150ms each
- First raiser (A) gets modal first
- Second raiser (B) modal queued or shown after A closes
- No cross-camera interference

**What to Check if Lag**:
1. Only one hand detected? → Per-camera session isolation broken
2. Wrong first-raiser? → Timestamp arbitration logic faulty
3. Modals appear simultaneously? → Debounce not working
4. One camera's hand detection blocks the other? → Still coupled (should be decoupled)

**Metrics to Log**:
| Metric | Target | Log Point |
|--------|--------|-----------|
| Camera A detection | <150ms | Hand raise on cam A |
| Camera B detection | <150ms | Hand raise on cam B |
| First-raiser correct | Yes | Session A gets priority if raised first |
| Arbitration latency | <100ms | Decision logic execution time |
| Debounce enforced | Yes | Second modal waits >100ms |

---

### Test Scenario 6: Recognition Under Dynamic Lighting
**Setup**:
- Classroom with fluorescent lights
- Introduce motion: ceiling fan, window reflections
- Student walks slowly across frame
- Introduce brief shadows (door opening)

**Expected Behavior**:
- Consistent face detection (<5% variance)
- Identification accuracy >90%
- No flicker on shadow transitions
- Tracking robust to lighting changes

**What to Check if Lag**:
1. Face detection drops during shadows? → Confidence threshold too high
2. Name changes on lighting shift? → Embedding drift or bad matching
3. Position jitters on reflections? → Smoothing not filtering noise
4. Hand detection affected by lighting? → Model not robust

**Metrics to Log**:
| Metric | Target | Log Point |
|--------|--------|-----------|
| Detection consistency | >95% | Detection rate before/after lighting change |
| ID consistency | >90% | Same person identified across lighting change |
| Tracking flicker | 0 | Track ID stable during shadow/reflection |
| Hand robustness | >90% | Hand detection stable across lighting |

---

## 3. Parameter Audit – Critical Thresholds & Configuration

### 3.1 Tracking Parameters (Backend)

**File**: `SmartC/face_system.py` class `FaceTracker`

```python
# Current Configuration
class FaceTracker:
    def __init__(self, max_disappeared=30, iou_threshold=0.5, max_distance=0.6):
        self.max_disappeared = 30          # Frames before track deletion (≈1s at 30 FPS)
        self.iou_threshold = 0.5           # Min intersection-over-union for matching
        self.max_distance = 0.6            # Max center distance ratio
        
    def _match_tracks(self, detections):
        # Matching cost weights
        iou_score * 0.50                   # Geometry (IoU) weight
        (1 - emb_distance) * 0.30          # ReID (embedding) weight
        center_score * 0.20                # Center distance weight
        
        min_score = 0.22 if det_emb is None else 0.28  # Match threshold
```

| Parameter | Classroom Current | Recommended | Rationale |
|-----------|------------------|-------------|-----------|
| `max_disappeared` | 30 | 20–35 | At 30 FPS: 30f = 1s occlusion tolerance. 20f = 0.67s (tighter for crowded rooms), 35f = 1.17s (loose for brief occlusions) |
| `iou_threshold` | 0.5 | 0.35–0.55 | 0.5 is moderate. Reduce to 0.35 for fast-moving students. Increase to 0.55 for stable posture. |
| `max_distance` | 0.6 | 0.5–0.75 | 0.6 matches center movement up to 60% of bbox. Reduce to 0.5 for strict matching. Increase to 0.75 for large motion. |
| `min_score` (no embedding) | 0.22 | 0.20–0.30 | 0.22 is permissive when embeddings unavailable. Lower to 0.20 for reliability. Raise to 0.30 for strict matching. |
| `min_score` (with embedding) | 0.28 | 0.25–0.35 | 0.28 is balanced. Lower to 0.25 for ReID-heavy matching. Raise to 0.35 for strict. |
| IOU weight | 0.50 | 0.45–0.60 | 0.50 is balanced. Lower to 0.45 if embeddings are reliable. Raise to 0.60 for geometry-only fallback. |
| Embedding weight | 0.30 | 0.20–0.40 | 0.30 is moderate. Reduce to 0.20 if embeddings stale (slow recognition FPS). Raise to 0.40 for fast FPS. |
| Center weight | 0.20 | 0.15–0.30 | 0.20 is light. Raise to 0.30 if IoU unreliable (e.g., pose changes). |

---

### 3.2 Face Detection Parameters (Backend)

**File**: `SmartC/face_system.py` function `recognize_faces_with_tracking()`

```python
# Current Configuration (estimated from code)
ai_input_max_side = 960                   # Backend frame resize for inference
# Face detection confidence: inferred from detections (typically 0.3–0.5)
```

| Parameter | Classroom Current | Recommended | Rationale |
|-----------|------------------|-------------|-----------|
| `ai_input_max_side` | 960px | 640–1400px | 960 is balanced. Use 640 for speed on slower hardware. Use 1400 for high accuracy (small faces). |
| Face conf. threshold | ~0.35 est. | 0.35–0.50 | 0.35 catches small/partial faces. Raise to 0.50 to reduce false positives. |
| Model type | RetinaFace est. | RetinaFace | Reliable and fast. Consider YOLOv8 for real-time requirements. |
| Max faces per frame | N/A | 20–50 (est.) | No explicit limit; check performance at high occupancy. |

---

### 3.3 Hand Detection Parameters (Backend)

**File**: `SmartC/face_system.py` class `HandDetection`

```python
# Current Configuration
class HandDetection:
    def __init__(self):
        self.hands = self.mp_hands.Hands(
            static_image_mode=False,
            max_num_hands=8,
            min_detection_confidence=0.35,
            min_tracking_confidence=0.35
        )
```

| Parameter | Classroom Current | Recommended | Rationale |
|-----------|------------------|-------------|-----------|
| `min_detection_confidence` | 0.35 | 0.25–0.50 | 0.35 is good baseline. Lower to 0.25 for back-row hands. Raise to 0.50 to reduce false positives. |
| `min_tracking_confidence` | 0.35 | 0.25–0.50 | 0.35 tracks smoothly. Lower for loose tracking (more flicker). Raise for stable tracking (may lose hands). |
| `max_num_hands` | 8 | 8–20 | 8 is good for a class; increase to 20 for large group activities. |
| Open palm threshold | varies | Tunable | See `is_open_palm_simple()` logic in section 3.4. |

#### 3.3.1 Open Palm Detection Parameters

**Function**: `HandDetection.is_open_palm_simple(landmarks)`

| Condition | Current Logic | Recommended Threshold | Rationale |
|-----------|---------------|----------------------|-----------|
| Raised count (fingertips above wrist) | 3/5 | 2–4 | 3 is good baseline. Lower to 2 for partial raises. Raise to 4 for strict raises. |
| Extended fingers (tips below PIP) | 2/4 | 1–4 | 2 is moderate. Lower to 1 for relaxed hands. Raise to 4 for fully extended. |
| Hand spread (x-distance) | >10% width | 8–15% | Ensures fingers are not bunched. Adjust for classroom distances. |
| Wrist height validation | Simple y-check | Check y + arm orientation | Can improve with arm pose; currently basic. |

---

### 3.4 WebSocket Transport Parameters (Frontend)

**File**: `SmartC/static/js/dashboard/face_recognize.js`

```javascript
// Current Configuration
const WS_FRAME_SIDE_MIN = 1200;            // Minimum TX frame width
const WS_FRAME_SIDE_MAX = 1920;            // Maximum TX frame width
let wsCurrentMaxFrameSide = 1400;           // Initial frame width
let wsCurrentJpegQuality = 0.66;            // Initial JPEG quality
let wsLatencyEMA = 0;                       // Exponential moving average of latency
const WS_ADAPTIVE_TUNE_INTERVAL_MS = 1500; // Adaptive tuning frequency
let targetFPS = 20;                         // Default recognition frame rate
```

| Parameter | Classroom Current | Recommended | Rationale |
|-----------|------------------|-------------|-----------|
| `WS_FRAME_SIDE_MIN` | 1200px | 640–1200px | 1200 is conservative. Lower to 800 for poor networks. |
| `WS_FRAME_SIDE_MAX` | 1920px | 1400–1920px | 1920 is good for detail. Lower to 1400 for faster networks. |
| `wsCurrentJpegQuality` | 0.66 | 0.50–0.85 | 0.66 is balanced. Lower to 0.50 for poor networks; raise to 0.85 for local networks. |
| `targetFPS` (recognition) | 20 FPS | 10–30 FPS | 20 is good baseline. Lower to 10 for slow networks. Raise to 30 for fast networks. |
| `WS_ADAPTIVE_TUNE_INTERVAL_MS` | 1500ms | 1500–3000ms | 1500ms is responsive. Raise to 3000ms to prevent oscillation. |
| Latency threshold (downgrade) | ~420–500ms | 350–600ms | Threshold to reduce frame quality. Adjust per network. |
| Latency threshold (upgrade) | ~240–300ms | 200–400ms | Threshold to increase frame quality. Adjust per network. |

---

### 3.5 Render Loop Parameters (Frontend)

**File**: `SmartC/static/js/dashboard/face_recognize.js`

```javascript
// Current Configuration
const FACE_MIN_SMOOTHING_ALPHA = 0.50;      // Minimum smoothing aggressiveness
const FACE_MAX_SMOOTHING_ALPHA = 0.96;      // Maximum smoothing aggressiveness
const FACE_TURBO_SMOOTHING_ALPHA = 0.985;   // Fast motion smoothing
const FACE_SMOOTHING_MOTION_SCALE = 360;    // Motion threshold for turbo mode
const FACE_FAST_MOTION_THRESHOLD = 320;     // Pixels/sec to trigger turbo
const FACE_PREDICTION_RATIO = 0.24;         // Prediction time as ratio of latency
const FACE_PREDICTION_BASE_MS = 55;         // Base prediction lead time
const FACE_PREDICTION_MAX_MS = 140;         // Max prediction lead time
const FACE_STALE_MS = 1400;                 // How long to show stale results
const RESULT_HOLD_MS = 2500;                // Result holding window
```

| Parameter | Classroom Current | Recommended | Rationale |
|-----------|------------------|-------------|-----------|
| `FACE_MIN_SMOOTHING_ALPHA` | 0.50 | 0.30–0.70 | 0.50 is stable. Lower to 0.30 for snappy tracking. Raise to 0.70 for smooth motion. |
| `FACE_MAX_SMOOTHING_ALPHA` | 0.96 | 0.80–0.98 | 0.96 is very smooth. Lower to 0.80 for responsive tracking. Raise to 0.98 for movie-like smoothness. |
| `FACE_TURBO_SMOOTHING_ALPHA` | 0.985 | 0.90–0.995 | 0.985 is very aggressive. Lower to 0.90 for balanced turbo. Raise to 0.995 for near-instant tracking. |
| `FACE_SMOOTHING_MOTION_SCALE` | 360 | 200–500 | 360 px/s is moderate. Lower to 200 to trigger turbo earlier. Raise to 500 for late turbo. |
| `FACE_FAST_MOTION_THRESHOLD` | 320 | 200–500 | 320 px/s triggers turbo smoothing. Adjust per camera FOV. |
| `FACE_PREDICTION_RATIO` | 0.24 | 0.15–0.35 | Prediction = latency × 0.24 + motion. Lower to 0.15 for conservative. Raise to 0.35 for aggressive. |
| `FACE_PREDICTION_BASE_MS` | 55ms | 30–100ms | Base lead time. Lower for snappy; raise for smooth. |
| `FACE_PREDICTION_MAX_MS` | 140ms | 80–200ms | Cap prediction to avoid overshooting. Adjust per network latency. |
| `RESULT_HOLD_MS` | 2500ms | 1500–3000ms | Hold stale results for 2.5s to bridge detection gaps. Increase to 3s for unreliable detection. |
| `faceFollowAggressiveness` | 1.15 | 0.8–1.5 | 1.15 is responsive. Lower to 0.8 for stability. Raise to 1.5 for snappy follow. |

---

## 4. Logging Strategy – Measuring Per-Stage Latency

### 4.1 End-to-End Latency Measurement

**Goal**: Measure latency through the pipeline: capture → TX → inference → RX → apply → render → hand check.

#### Implementation: Frontend

```javascript
// Add to face_recognize.js: Timing instrumentation

class LatencyTracker {
    constructor(windowMs = 5000) {
        this.windowMs = windowMs;
        this.events = []; // {stage, ts, value}
    }
    
    record(stage, value = null) {
        const now = performance.now();
        this.events.push({ stage, ts: now, value });
        
        // Cleanup old events
        const cutoff = now - this.windowMs;
        this.events = this.events.filter(e => e.ts >= cutoff);
    }
    
    getStageLatencies() {
        const stages = {
            'frame_capture': [],
            'frame_encode': [],
            'ws_send': [],
            'ws_network': [],
            'backend_inference': [],
            'backend_hand': [],
            'ws_receive': [],
            'result_apply': [],
            'render': [],
            'total': []
        };
        
        // Group events by frame_seq
        const frames = new Map();
        this.events.forEach(e => {
            if (!frames.has(e.frameSeq)) frames.set(e.frameSeq, []);
            frames.get(e.frameSeq).push(e);
        });
        
        frames.forEach((events, frameSeq) => {
            const stageMap = new Map(events.map(e => [e.stage, e.ts]));
            
            if (stageMap.has('frame_capture') && stageMap.has('frame_encode')) {
                stages.frame_capture.push(stageMap.get('frame_encode') - stageMap.get('frame_capture'));
            }
            if (stageMap.has('frame_encode') && stageMap.has('ws_send')) {
                stages.frame_encode.push(stageMap.get('ws_send') - stageMap.get('frame_encode'));
            }
            if (stageMap.has('ws_send') && stageMap.has('ws_receive')) {
                stages.ws_network.push(stageMap.get('ws_receive') - stageMap.get('ws_send'));
            }
            if (stageMap.has('frame_capture') && stageMap.has('render')) {
                stages.total.push(stageMap.get('render') - stageMap.get('frame_capture'));
            }
        });
        
        return Object.fromEntries(
            Object.entries(stages).map(([k, v]) => [
                k,
                {
                    p50: percentile(v, 50),
                    p95: percentile(v, 95),
                    p99: percentile(v, 99),
                    mean: v.length > 0 ? v.reduce((a, b) => a + b, 0) / v.length : 0,
                    count: v.length
                }
            ])
        );
    }
    
    toJSON() {
        return this.getStageLatencies();
    }
}

let latencyTracker = new LatencyTracker(10000); // 10s window

// Instrument frame capture
function captureFrameForWebSocket(videoElement, frameSeq) {
    latencyTracker.record('frame_capture', { frameSeq });
    
    const canvas = document.createElement('canvas');
    canvas.width = videoElement.videoWidth;
    canvas.height = videoElement.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(videoElement, 0, 0);
    
    latencyTracker.record('frame_encode', { frameSeq });
    const jpegData = canvas.toDataURL('image/jpeg', wsCurrentJpegQuality);
    
    latencyTracker.record('ws_send', { frameSeq });
    const message = {
        type: 'frame',
        image: jpegData,
        camera: 'A',
        frame_seq: frameSeq,
        client_ts: performance.now()
    };
    ws.send(JSON.stringify(message));
    
    return frameSeq;
}

// Instrument WebSocket receive
ws.addEventListener('message', (event) => {
    const frameSeq = event.data.frame_seq;
    latencyTracker.record('ws_receive', { frameSeq });
    
    // Process results...
    latencyTracker.record('result_apply', { frameSeq });
    
    // ... rendering happens in renderRecognitionFrame()
});

// Instrument rendering
function renderRecognitionFrame() {
    const frameSeq = lastResultsA[0]?.frame_seq; // Approximation
    if (frameSeq) latencyTracker.record('render', { frameSeq });
    
    // ... canvas updates ...
}

// Expose latency data to console / dashboard
window.getLatencyStats = () => latencyTracker.toJSON();
```

#### Implementation: Backend

```python
# Add to SmartC/face_system.py: Server-side timing

import time
import json
from collections import deque

class BackendLatencyTracker:
    def __init__(self, window_size=1000):
        self.events = deque(maxlen=window_size)  # {stage: str, ts: float, frame_seq: int}
    
    def record(self, stage: str, frame_seq: int = None, value: dict = None):
        self.events.append({
            'stage': stage,
            'ts': time.time(),
            'frame_seq': frame_seq,
            'value': value or {}
        })
    
    def get_stage_latencies(self):
        """Group events by frame_seq and compute stage latencies."""
        frames = {}
        for event in self.events:
            seq = event['frame_seq']
            if seq not in frames:
                frames[seq] = {}
            frames[seq][event['stage']] = event['ts']
        
        stages = {
            'inference': [],
            'hand_detection': [],
            'backend_total': []
        }
        
        for frame_seq, stages_dict in frames.items():
            if 'recv' in stages_dict and 'inference_end' in stages_dict:
                stages['inference'].append((stages_dict['inference_end'] - stages_dict['recv']) * 1000)
            if 'hand_start' in stages_dict and 'hand_end' in stages_dict:
                stages['hand_detection'].append((stages_dict['hand_end'] - stages_dict['hand_start']) * 1000)
            if 'recv' in stages_dict and 'send' in stages_dict:
                stages['backend_total'].append((stages_dict['send'] - stages_dict['recv']) * 1000)
        
        return {
            k: {
                'p50': percentile(v, 0.50) if v else 0,
                'p95': percentile(v, 0.95) if v else 0,
                'p99': percentile(v, 0.99) if v else 0,
                'mean': sum(v) / len(v) if v else 0,
                'count': len(v)
            }
            for k, v in stages.items()
        }

backend_latency = BackendLatencyTracker()

# Hook recognize_faces_with_tracking
def recognize_faces_with_tracking(frame, section_name, session_id, ..., frame_ts=None):
    frame_seq = getattr(frame, '_frame_seq', None)
    
    backend_latency.record('inference_start', frame_seq)
    t0 = time.time()
    
    # ... face detection ...
    
    t1 = time.time()
    backend_latency.record('inference_end', frame_seq, {'duration_ms': (t1-t0)*1000})
    
    # ... tracking & matching ...
    
    results, stats, modal_info = (...)
    
    return results, stats, modal_info

# Hook hand detection
def detect_hands_and_check_modal_independent(frame, session_id, ..., frame_seq=None):
    backend_latency.record('hand_start', frame_seq)
    t0 = time.time()
    
    hand_landmarks = hand_detector.detect_hands(frame)
    hand_data = [...]
    
    t1 = time.time()
    backend_latency.record('hand_end', frame_seq, {'duration_ms': (t1-t0)*1000, 'count': len(hand_landmarks)})
    
    return hand_data

# Expose latency API
@app.route('/api/latency/stats', methods=['GET'])
def get_latency_stats():
    return jsonify(backend_latency.get_stage_latencies())
```

---

### 4.2 Latency Dashboard

**Create a simple web-based latency monitor accessible from the recognition page.**

```html
<!-- Add to SmartC/templates/live_recognition.html -->

<div id="latencyDashboard" class="latency-dashboard">
    <h4>Latency Metrics</h4>
    <div class="latency-grid">
        <div class="latency-card">
            <div class="latency-label">Frontend Total</div>
            <div class="latency-value" id="latencyTotal">--ms</div>
            <div class="latency-percentile">p95: <span id="latencyTotalP95">--</span>ms</div>
        </div>
        
        <div class="latency-card">
            <div class="latency-label">Backend Inference</div>
            <div class="latency-value" id="latencyInference">--ms</div>
            <div class="latency-percentile">p95: <span id="latencyInferenceP95">--</span>ms</div>
        </div>
        
        <div class="latency-card">
            <div class="latency-label">Hand Detection</div>
            <div class="latency-value" id="latencyHand">--ms</div>
            <div class="latency-percentile">p95: <span id="latencyHandP95">--</span>ms</div>
        </div>
        
        <div class="latency-card">
            <div class="latency-label">Network (WS)</div>
            <div class="latency-value" id="latencyNetwork">--ms</div>
            <div class="latency-percentile">p95: <span id="latencyNetworkP95">--</span>ms</div>
        </div>
    </div>
</div>

<style>
.latency-dashboard {
    position: fixed;
    bottom: 10px;
    right: 10px;
    background: rgba(0, 0, 0, 0.8);
    color: #0f0;
    font-family: monospace;
    padding: 15px;
    border-radius: 8px;
    font-size: 12px;
}

.latency-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
    margin-top: 10px;
}

.latency-card {
    border: 1px solid #0f0;
    padding: 10px;
    border-radius: 4px;
}

.latency-label {
    font-weight: bold;
    margin-bottom: 5px;
}

.latency-value {
    font-size: 18px;
    font-weight: bold;
    color: #0f0;
}

.latency-percentile {
    margin-top: 5px;
    font-size: 10px;
    color: #0a0;
}
</style>

<script>
// Update latency dashboard every 2 seconds
setInterval(async () => {
    // Frontend stats
    const frontendStats = window.getLatencyStats?.();
    if (frontendStats?.total) {
        document.getElementById('latencyTotal').textContent = Math.round(frontendStats.total.mean) + 'ms';
        document.getElementById('latencyTotalP95').textContent = Math.round(frontendStats.total.p95);
    }
    
    if (frontendStats?.ws_network) {
        document.getElementById('latencyNetwork').textContent = Math.round(frontendStats.ws_network.mean) + 'ms';
        document.getElementById('latencyNetworkP95').textContent = Math.round(frontendStats.ws_network.p95);
    }
    
    // Backend stats
    try {
        const resp = await fetch('/api/latency/stats');
        const backendStats = await resp.json();
        
        if (backendStats.inference) {
            document.getElementById('latencyInference').textContent = Math.round(backendStats.inference.mean) + 'ms';
            document.getElementById('latencyInferenceP95').textContent = Math.round(backendStats.inference.p95);
        }
        
        if (backendStats.hand_detection) {
            document.getElementById('latencyHand').textContent = Math.round(backendStats.hand_detection.mean) + 'ms';
            document.getElementById('latencyHandP95').textContent = Math.round(backendStats.hand_detection.p95);
        }
    } catch (err) {
        console.warn('Could not fetch backend latency stats:', err);
    }
}, 2000);
</script>
```

---

### 4.3 Console Logger

For quick debugging, add a console logger:

```javascript
// SmartC/static/js/dashboard/face_recognize.js

const LATENCY_LOG_ENABLED = true;

function logLatency(stage, frameSeq, durationMs = null, metadata = {}) {
    if (!LATENCY_LOG_ENABLED) return;
    
    const color = frameSeq % 2 === 0 ? 'color: #0f0' : 'color: #0a0';
    const msg = `[Frame ${frameSeq}] ${stage}${durationMs ? `: ${durationMs.toFixed(1)}ms` : ''} ${JSON.stringify(metadata)}`;
    console.log(`%c${msg}`, color);
}

// Call from instrumentation points:
// logLatency('frame_capture', frameSeq);
// logLatency('ws_send', frameSeq, 25.3);
// logLatency('render', frameSeq, 14.2, { faces: 5 });
```

---

## 5. Latency Benchmarks – End-to-End Targets by Use Case

### 5.1 Use Case 1: Teacher Monitoring (Real-time Dashboard)
**Goal**: Teacher sees live student list with current activity in <500ms
**Tolerance**: Moderate latency acceptable; ~500ms student list updates okay

| Stage | Budget | Notes |
|-------|--------|-------|
| Frame capture | 16ms | 1 frame at 60 FPS |
| Encoding (JPEG) | 30ms | Compression overhead |
| Network TX | 50ms | Local network typical |
| Backend inference | 80ms | Face detection + tracking |
| Backend hand detect | 30ms | MediaPipe inference |
| Network RX | 50ms | Typical RTT |
| Frontend apply | 10ms | Parse JSON + apply results |
| Render | 16ms | Canvas update at 60 FPS |
| **Total** | **282ms** | Comfortable margin for teacher |

**Threshold**: Acceptable if <500ms; concerning if >800ms

---

### 5.2 Use Case 2: Hand Raise Modal (Student-Facing)
**Goal**: Student raises hand → modal appears on screen in <150ms
**Tolerance**: Critical; must feel instant; >200ms is too slow

| Stage | Budget | Notes |
|-------|--------|-------|
| Frame capture | 16ms | 1 frame at 60 FPS |
| Encoding (JPEG) | 15ms | Small frame for hand |
| Network TX | 30ms | Local network |
| Backend hand detect | 25ms | MediaPipe per-frame |
| Pose validation | 10ms | Check if raised |
| Network RX | 30ms | RTT |
| Modal render | 20ms | DOM update |
| **Total** | **146ms** | Well under 150ms budget |

**Threshold**: Acceptable if <150ms; concerning if >200ms (feels delayed)

---

### 5.3 Use Case 3: Attendance Capture (Bulk Operation)
**Goal**: Recognize all students in class within 30 seconds
**Tolerance**: Can batch; individual faces may be slower

| Metric | Target |
|--------|--------|
| Per-face recognition time | 2–5 seconds |
| Total class recognition (30 students) | 30 seconds |
| Recognition FPS | 3–5 FPS (throttled) |
| Acceptable latency | <5 seconds per student |

**Threshold**: Acceptable if <5 sec/student; concerning if >10 sec/student

---

### 5.4 Use Case 4: Leaderboard/Scoring (Batch Activity)
**Goal**: Update leaderboard points without impacting live recognition
**Tolerance**: Can delay; background operation

| Metric | Target |
|--------|--------|
| Points update latency | <2 seconds |
| Batch processing | Non-blocking |
| Recognition impact | <10% FPS reduction |

**Threshold**: Acceptable if <2 sec; concerning if >5 sec

---

## 6. Diagnostic Workflow – Step-by-Step Troubleshooting

When lag is reported, follow this workflow:

### Step 1: Collect Environment Info
```
A. Note the classroom setup:
   - Number of students visible
   - Camera distance to students (front row, back row)
   - Lighting conditions (bright, dim, shadowed)
   - Network type (WiFi 5GHz, WiFi 2.4GHz, Ethernet)
   - Teacher device (laptop, tablet)

B. Reproduce the issue:
   - Exact student action: quick motion, hand raise, occlusion?
   - Duration: how long does lag last?
   - Frequency: every time or intermittent?

C. Collect system info:
   - Teacher browser: Chrome, Firefox, Safari, Edge?
   - Browser tab count (other tabs consume resources)
   - System load: Task Manager on Windows, Activity Monitor on macOS
```

### Step 2: Enable Logging & Monitoring

```javascript
// In browser console:
1. Enable latency logging:
   localStorage.setItem('LATENCY_LOG_ENABLED', 'true');
   location.reload();

2. Open latency dashboard:
   // Should be visible in bottom-right of screen
   // Check Real-time values in "Latency Metrics" panel

3. Open browser DevTools → Network tab:
   - Filter to WebSocket (WS)
   - Watch for slow messages (>200ms)
   - Check for errors or disconnects

4. Monitor frame captures:
   console.log('Current recognition FPS target:', targetFPS);
   console.log('Current frame size:', wsCurrentMaxFrameSide);
   console.log('Current JPEG quality:', wsCurrentJpegQuality);
```

### Step 3: Run Diagnostic Test Scenarios

```
For TRACKING LAG (face position delayed):
  1. Have student walk slowly across frame (2 meters in 10 seconds)
  2. Check: Does name appear instantly? Does bbox follow smoothly?
  3. Log: Track continuity (no ID changes), position lag <50px
  4. If lag: Check FACE_MIN_SMOOTHING_ALPHA (increase to 0.70)

For HAND RAISE DELAY (>150ms):
  1. Have student raise hand slowly, hold for 3 seconds
  2. Check: Modal appears within 1–2 seconds?
  3. Log: Hand detection latency in backend stats
  4. If delay: Check hand detection confidence (lower from 0.35 → 0.25)

For FACE DETECTION MISS (name not appearing):
  1. Have student stand at different distances: 1m, 3m, 6m
  2. Check: Name appears at each distance? Within 2 seconds?
  3. Log: Detection rate per distance
  4. If missing: Check ai_input_max_side (increase 960 → 1400)

For RECOGNITION FPS DROP (laggy overall):
  1. Count visible faces: 3, 5, 10, 15, 20
  2. At each count, measure recognition FPS (console: recognitionEventTimes.length)
  3. Log: FPS vs. face count trend
  4. If drop: Check throttle settings (max_new_recognitions_per_frame)
```

### Step 4: Parameter Audit

```python
# SSH into server and check face_system.py:

1. Tracking thresholds:
   print("FaceTracker settings:")
   print(f"  max_disappeared: {tracker.max_disappeared}")  # Should be 20–35
   print(f"  iou_threshold: {tracker.iou_threshold}")      # Should be 0.35–0.55
   print(f"  max_distance: {tracker.max_distance}")        # Should be 0.50–0.75

2. Face detection settings:
   print("Recognition settings:")
   print(f"  ai_input_max_side: 960 (check in main.py)")
   print(f"  max_new_recognitions_per_frame: 2 (check in face_system.py)")

3. Hand detection settings:
   print("Hand detection settings:")
   print(f"  min_detection_confidence: {hand_detector.hands.min_detection_confidence}")
   print(f"  min_tracking_confidence: {hand_detector.hands.min_tracking_confidence}")
```

### Step 5: Profile the Backend

```python
# Temporarily add profiling to identify bottleneck:

import cProfile
import pstats
from io import StringIO

profiler = cProfile.Profile()

# In websocket_recognize frame handler:
if msg_type == 'frame':
    profiler.enable()
    
    # ... face recognition call ...
    results, optimization_stats, modal_info = face_system.recognize_faces_with_tracking(...)
    
    profiler.disable()
    
    # Every 100 frames, dump stats:
    if frame_count % 100 == 0:
        s = StringIO()
        ps = pstats.Stats(profiler, stream=s).sort_stats('cumulative')
        ps.print_stats(10)  # Top 10 functions
        print(s.getvalue())
```

### Step 6: Check WebSocket Health

```javascript
// In browser console:

// Monitor WebSocket state:
console.log('WS connected:', wsConnected);
console.log('WS latency EMA (ms):', Math.round(wsLatencyEMA));
console.log('Frame size:', wsCurrentMaxFrameSide);
console.log('JPEG quality:', wsCurrentJpegQuality.toFixed(2));

// Check message queue:
console.log('Frames sent - frames ack:', wsFrameSeqByCamera.A - wsLastAppliedFrameSeqByCamera.A);
// Should be <5; if >10, backend is congested

// Test manual frame send:
const test_canvas = document.createElement('canvas');
test_canvas.width = 960;
test_canvas.height = 540;
const t0 = performance.now();
const data = test_canvas.toDataURL('image/jpeg', 0.66);
const t1 = performance.now();
console.log('JPEG encoding time:', (t1 - t0).toFixed(1) + 'ms');
// Should be <30ms
```

### Step 7: Collect Data & Escalate

```
If issue persists after steps 1–6:

1. Export latency stats:
   const stats = window.getLatencyStats?.();
   copy(JSON.stringify(stats, null, 2));
   // Paste into issue report

2. Export server logs:
   journalctl -u smartc_app -n 100 --no-pager
   # Look for "Error", "timeout", "exception" messages

3. Create issue report with:
   - Environment info (step 1)
   - Latency stats (latency dashboard screenshot)
   - Reproduction steps (exact actions)
   - Suspected bottleneck (tracking, detection, hand, network, render)
```

---

## 7. Quick Reference – Issue Mapping

Use this table to quickly map symptoms to root cause and fix.

| Symptom | Root Cause | Files to Check | Fix |
|---------|-----------|----------------|-----|
| **Face bbox jitters** | Over-smoothing at render | face_recognize.js | Reduce `FACE_MIN_SMOOTHING_ALPHA` 0.50→0.30, or `faceFollowAggressiveness` 1.15→0.9 |
| **Name appears 5+ sec late** | Recognition throttled or model slow | face_system.py | Increase `ai_input_max_side` 960→1400, or reduce `max_disappeared` to prioritize re-recognition |
| **Track ID flips on fast motion** | Tracking matcher too strict | face_system.py FaceTracker | Reduce `iou_threshold` 0.5→0.35, or lower `min_score` 0.28→0.25 |
| **Track lost after occlusion** | `max_disappeared` too low | face_system.py | Increase `max_disappeared` 30→40 |
| **Hand raise modal delayed >200ms** | Hand detection slow or disabled | face_system.py HandDetection | Lower `min_detection_confidence` 0.35→0.25, check `enable_hand_detection` config |
| **Hand raise not detected at back** | Model not sensitive enough | face_system.py | Lower `min_detection_confidence` to 0.25, or increase `ai_input_max_side` for larger hands |
| **WebSocket latency >200ms** | Network or adaptive tuning issue | face_recognize.js | Increase latency thresholds (downgrade 500ms→600ms), or reduce frame size min 1200→800 |
| **Frame size oscillates** | Adaptive tuning too aggressive | face_recognize.js | Increase `WS_ADAPTIVE_TUNE_INTERVAL_MS` 1500→3000ms, reduce step size 20px→10px |
| **Overall FPS drops when new faces appear** | Too many concurrent embedding extractions | face_system.py | Reduce `max_new_recognitions_per_frame` 2→1, or increase `unknown_retry_interval_frames` 30→45 |
| **Canvas rendering slow** | Heavy draw operations | face_recognize.js renderRecognitionFrame | Profile with DevTools; reduce smoothing alpha, increase result hold window |
| **Memory leak (browser tab slows over time)** | Result buffers not cleaned | face_recognize.js | Check `FACE_STALE_MS` timeout (should clear old faces), profile with DevTools Memory tab |
| **WiFi connection drops hand detection** | Hand detection client-side, depends on WebSocket | face_system.py / face_recognize.js | Ensure hand detection runs per-frame (not throttled); check `enable_hand_detection` config |

---

## 8. Automated Test Script (Pseudo-code)

Below is a pseudo-code framework for a regression test that streams test videos and validates latency.

### 8.1 Test Infrastructure

```python
# SmartC/tests/test_latency_regression.py

import cv2
import json
import time
import numpy as np
import websocket
from pathlib import Path

class LatencyRegressionTest:
    """Automated regression test for latency benchmarks."""
    
    def __init__(self, server_url='ws://localhost:5000/ws/recognize', video_dir='tests/videos'):
        self.server_url = server_url
        self.video_dir = Path(video_dir)
        self.results = []
        self.ws = None
    
    def connect(self):
        """Establish WebSocket connection."""
        self.ws = websocket.create_connection(self.server_url)
        self.ws.send(json.dumps({
            'type': 'config',
            'session_id_A': 'test_session_a',
            'section': 'Test',
            'enable_hand_detection': True,
            'ai_input_max_side': 960
        }))
        response = json.loads(self.ws.recv())
        assert response['type'] == 'config_ack', f"Config failed: {response}"
    
    def load_video(self, video_path):
        """Load test video file."""
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise ValueError(f"Could not open {video_path}")
        fps = cap.get(cv2.CAP_PROP_FPS)
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        return cap, fps, frame_count
    
    def run_test_scenario(self, scenario_name, video_path, expected_latency_ms=150, test_duration_sec=30):
        """
        Run a single test scenario.
        
        Args:
            scenario_name: String identifier
            video_path: Path to test video
            expected_latency_ms: Expected end-to-end latency
            test_duration_sec: How long to stream video
        
        Returns:
            Dict with pass/fail and metrics
        """
        print(f"\n--- Scenario: {scenario_name} ---")
        cap, fps, frame_count = self.load_video(video_path)
        
        latencies = []
        detections = 0
        hand_detections = 0
        frame_count_sent = 0
        frame_count_received = 0
        start_time = time.time()
        
        try:
            while time.time() - start_time < test_duration_sec:
                ret, frame = cap.read()
                if not ret:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)  # Loop video
                    continue
                
                # Resize for WebSocket
                height, width = frame.shape[:2]
                max_side = 960
                if max(width, height) > max_side:
                    scale = max_side / max(width, height)
                    frame = cv2.resize(frame, (int(width * scale), int(height * scale)))
                
                # Encode JPEG
                _, jpeg_data = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 66])
                jpeg_base64 = np.array(jpeg_data).tobytes()
                
                # Send frame
                t_send = time.time()
                self.ws.send(json.dumps({
                    'type': 'frame',
                    'image': f'data:image/jpeg;base64,{jpeg_base64.decode()}',
                    'camera': 'A',
                    'frame_seq': frame_count_sent,
                    'client_ts': t_send * 1000
                }))
                frame_count_sent += 1
                
                # Receive result with timeout
                self.ws.settimeout(1.0)
                try:
                    response = json.loads(self.ws.recv())
                    t_recv = time.time()
                    
                    if response['type'] == 'recognition_result':
                        frame_count_received += 1
                        detections += len(response.get('faces', []))
                        hand_count = len(response.get('hand_landmarks', []))
                        if hand_count > 0:
                            hand_detections += hand_count
                        
                        # Latency: send → receive
                        latency_ms = (t_recv - t_send) * 1000
                        latencies.append(latency_ms)
                except websocket.WebSocketTimeoutException:
                    pass
                
                # Sleep to match video FPS
                time.sleep(1.0 / fps)
        
        finally:
            cap.release()
        
        # Compute statistics
        if latencies:
            latencies_sorted = sorted(latencies)
            p50 = latencies_sorted[int(len(latencies) * 0.50)]
            p95 = latencies_sorted[int(len(latencies) * 0.95)]
            p99 = latencies_sorted[int(len(latencies) * 0.99)]
            mean_latency = np.mean(latencies)
            max_latency = max(latencies)
        else:
            p50 = p95 = p99 = mean_latency = max_latency = None
        
        # Check pass/fail
        passed = mean_latency <= expected_latency_ms if mean_latency else False
        
        result = {
            'scenario': scenario_name,
            'passed': passed,
            'frames_sent': frame_count_sent,
            'frames_received': frame_count_received,
            'detections': detections,
            'hand_detections': hand_detections,
            'latency': {
                'mean_ms': mean_latency,
                'p50_ms': p50,
                'p95_ms': p95,
                'p99_ms': p99,
                'max_ms': max_latency,
                'expected_ms': expected_latency_ms
            }
        }
        
        print(f"  Frames: {frame_count_received}/{frame_count_sent}")
        print(f"  Latency (mean): {mean_latency:.1f}ms (expected: {expected_latency_ms}ms) {'✓' if passed else '✗'}")
        print(f"  Latency (p95): {p95:.1f}ms")
        print(f"  Detections: {detections}, Hand detections: {hand_detections}")
        
        return result
    
    def run_all_tests(self):
        """Run all test scenarios."""
        test_cases = [
            ('Slow Classroom Entry', 'tests/videos/slow_entry.mp4', 100),
            ('Fast Motion & Exit', 'tests/videos/fast_motion.mp4', 150),
            ('Occlusion & Unblocking', 'tests/videos/occlusion.mp4', 120),
            ('Hand Raise (Back Row)', 'tests/videos/hand_raise_back.mp4', 150),
            ('Dual Camera Hand Raise', 'tests/videos/dual_camera_hands.mp4', 150),
        ]
        
        self.connect()
        
        for scenario, video, latency_target in test_cases:
            if Path(video).exists():
                self.run_test_scenario(scenario, video, latency_target)
            else:
                print(f"  Skipped (video not found): {video}")
        
        self.ws.close()
        
        # Summary
        passed_count = sum(1 for r in self.results if r['passed'])
        print(f"\n=== Summary ===")
        print(f"Passed: {passed_count}/{len(self.results)}")
        
        return self.results


# Run tests
if __name__ == '__main__':
    tester = LatencyRegressionTest()
    results = tester.run_all_tests()
    
    # Export results
    with open('latency_regression_results.json', 'w') as f:
        json.dump(results, f, indent=2)
    
    # Exit with failure if any test failed
    exit(0 if all(r['passed'] for r in results) else 1)
```

### 8.2 Test Video Generation

Generate synthetic test videos:

```python
# SmartC/tests/generate_test_videos.py

import cv2
import numpy as np
from pathlib import Path

def create_test_video(output_path, scenario_name, width=960, height=540, fps=30, duration_sec=10):
    """Generate a synthetic test video."""
    fourcc = cv2.VideoWriter_fourcc(*'mp4v')
    out = cv2.VideoWriter(str(output_path), fourcc, fps, (width, height))
    frame_count = int(fps * duration_sec)
    
    for frame_idx in range(frame_count):
        frame = np.ones((height, width, 3), dtype=np.uint8) * 200
        
        if scenario_name == 'slow_entry':
            # Face enters from left, moves right slowly
            x = int((frame_idx / frame_count) * (width - 100))
            y = height // 2
            cv2.circle(frame, (x, y), 50, (100, 100, 255), -1)  # Red face
            cv2.putText(frame, 'Student A', (x-30, y+60), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 1)
        
        elif scenario_name == 'fast_motion':
            # Face moves quickly, exits, re-enters
            phase = (frame_idx % (frame_count // 3)) / (frame_count // 3)
            if frame_idx < frame_count // 3:
                x = int(phase * width)
            elif frame_idx < 2 * frame_count // 3:
                x = width + 100  # Off-screen
            else:
                x = int((1 - phase) * width)
            y = height // 2
            if 0 <= x <= width:
                cv2.circle(frame, (x, y), 50, (100, 100, 255), -1)
        
        elif scenario_name == 'hand_raise_back':
            # Face at back, hand raised periodically
            x, y = width // 2, height // 2
            cv2.circle(frame, (x, y), 40, (100, 100, 255), -1)
            
            if (frame_idx // 30) % 2 == 0:  # Raise hand every 1 second
                cv2.circle(frame, (x + 100, y - 80), 20, (0, 255, 0), -1)  # Green hand
        
        out.write(frame)
    
    out.release()
    print(f"Generated: {output_path}")

# Create test videos
Path('tests/videos').mkdir(parents=True, exist_ok=True)
create_test_video('tests/videos/slow_entry.mp4', 'slow_entry')
create_test_video('tests/videos/fast_motion.mp4', 'fast_motion')
create_test_video('tests/videos/hand_raise_back.mp4', 'hand_raise_back')
```

### 8.3 CI/CD Integration

```yaml
# .github/workflows/latency_regression.yml

name: Latency Regression Tests

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v2
      
      - name: Set up Python
        uses: actions/setup-python@v2
        with:
          python-version: '3.9'
      
      - name: Install dependencies
        run: |
          pip install flask opencv-python websocket-client numpy
      
      - name: Generate test videos
        run: python SmartC/tests/generate_test_videos.py
      
      - name: Start SmartC server
        run: python SmartC/main.py &
        env:
          FLASK_ENV: testing
      
      - name: Wait for server
        run: sleep 5
      
      - name: Run latency tests
        run: python SmartC/tests/test_latency_regression.py
      
      - name: Upload results
        if: always()
        uses: actions/upload-artifact@v2
        with:
          name: latency-results
          path: latency_regression_results.json
```

---

## 9. Summary & Recommendations

### Immediate Actions (Next 1–2 Days)
1. **Enable logging**: Add `LATENCY_LOG_ENABLED = true` and monitor console
2. **Deploy latency dashboard**: Makes monitoring visible to teachers
3. **Run test scenarios**: Identify which scenario produces lag
4. **Audit parameters**: Check current values against section 3 recommendations

### Short-term Improvements (Week 1–2)
1. **Tune tracking**: Test parameter values in section 3.1 (IOU threshold, max_disappeared)
2. **Optimize WebSocket**: Check adaptive tuning behavior (section 3.4)
3. **Validate hand detection**: Run scenario 4 (hand raises at various distances)

### Medium-term Investments (Week 2–4)
1. **Implement automated tests**: Deploy latency regression suite (section 8)
2. **Profile backend**: Use cProfile to identify inference bottlenecks
3. **Optimize model**: Consider TensorRT quantization or ONNX export

### Long-term Architecture (Month 2+)
1. **Decouple services**: Run hand detection in separate process/thread
2. **Scale backend**: Load-balance inference across multiple GPUs
3. **Client-side optimization**: Move hand detection to WebGL (if browser-compatible)

---

## Appendix A: Threshold Reference Card

```
╔══════════════════════════════════════════════════════════════════════╗
║ PARAMETER QUICK REFERENCE - Print & Post in Dev Room               ║
╠══════════════════════════════════════════════════════════════════════╣
║ TRACKING (face_system.py)                                            ║
║   max_disappeared:       30 frames   (occlusion tolerance 1s @ 30fps)║
║   iou_threshold:         0.50        (geometry matching)             ║
║   max_distance:          0.60        (center movement ratio)         ║
║   min_score (no emb):    0.22        (match threshold)               ║
║   min_score (with emb):  0.28        (match threshold)               ║
║                                                                      ║
║ DETECTION (main.py)                                                  ║
║   ai_input_max_side:     960px       (inference frame size)          ║
║   face conf thresh:      0.35 est.   (detection confidence)          ║
║                                                                      ║
║ HAND (face_system.py)                                                ║
║   min_detect_conf:       0.35        (hand detection)                ║
║   min_track_conf:        0.35        (hand tracking)                 ║
║   raised_count:          3/5         (fingers above wrist)           ║
║   extended_fingers:      2/4         (tips below PIP)                ║
║                                                                      ║
║ WEBSOCKET (face_recognize.js)                                        ║
║   WS_FRAME_SIDE_MIN:     1200px      (minimum frame width)           ║
║   WS_FRAME_SIDE_MAX:     1920px      (maximum frame width)           ║
║   wsCurrentJpegQuality:  0.66        (initial JPEG quality)          ║
║   targetFPS:             20          (recognition frame rate)        ║
║   WS_ADAPTIVE_TUNE_INT:  1500ms      (adaptive tuning frequency)     ║
║                                                                      ║
║ RENDER (face_recognize.js)                                           ║
║   FACE_MIN_ALPHA:        0.50        (stability smoothing)           ║
║   FACE_MAX_ALPHA:        0.96        (responsive smoothing)          ║
║   FACE_TURBO_ALPHA:      0.985       (fast motion smoothing)         ║
║   RESULT_HOLD_MS:        2500        (stale result hold window)      ║
║   FACE_PREDICTION_BASE:  55ms        (base prediction lead)          ║
║   FACE_PREDICTION_MAX:   140ms       (max prediction lead)           ║
╚══════════════════════════════════════════════════════════════════════╝

LATENCY TARGETS (ms)
  Hand raise modal:        <150ms (critical)
  Face detection:          <100ms (detection only)
  Face recognition:        <2000ms (identification OK to be slow)
  Teacher dashboard:       <500ms (moderate latency OK)
  Overall end-to-end:      <300ms (comfortable)

TROUBLESHOOTING CHECKLIST
  □ Check WebSocket latency (console: Math.round(wsLatencyEMA))
  □ Check frame size oscillation (console: wsCurrentMaxFrameSide)
  □ Monitor recognition FPS (Latency Dashboard)
  □ Verify hand detection active (check enable_hand_detection config)
  □ Test with reduced face count (isolate bottleneck)
  □ Profile backend with cProfile (identify slow function)
  □ Check network bandwidth (tc qdisc or NetLimiter)
  □ Validate camera capture resolution (Device Manager or macOS System Report)
```

---

**Report Generated**: April 18, 2026  
**System Version**: SmartC Face Recognition + Hand Raise Detection  
**Target Audience**: QA Engineers, Backend Developers, DevOps  
**Status**: Ready for Deployment & Monitoring
