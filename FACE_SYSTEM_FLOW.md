# Face System Flow Documentation

## System Overview

The `face_system.py` module is a comprehensive face recognition and tracking system for classroom attendance and engagement detection. It combines **face detection**, **multi-face tracking**, **face embedding recognition**, **hand raise detection**, and **face enrollment/registration**.

---

## Core Components

### 1. **FaceTracker Class** (DEPRECATED - No Longer Used)
**Note**: Tracker removed in revised system. All recognition is now per-frame without state persistence.

Former functionality: Tracked faces across frames using Hungarian algorithm-style matching. Now replaced with simple per-frame face detection + immediate recognition.

---

### 2. **PoseDetector Class** (NEW)
Ultra-lightweight YOLO-based pose estimation for hand-raise detection.

#### Key Features:
- **Model**: YOLO26n-pose (nano model, highly efficient)
- **Keypoints**: Detects 17 COCO skeleton points per person
- **Wrist/Shoulder Detection**: Extracts hand and shoulder positions
- **Per-Frame Processing**: Lightweight enough for real-time inference

#### Key Methods:
- `detect_poses()` - Run YOLO inference → returns pose detections
- `get_entity_keypoints()` - Extract specific keypoints from pose
- `is_wrist_above_shoulder()` - Check if wrist_y < shoulder_y
- `get_pose_bbox()` - Bounding box from pose keypoints

---

### 3. **FaceRecognitionSystem Class**
Main orchestrator for face detection, per-frame recognition, and hand-raise modal.

#### Initialization Parameters (REVISED):
```python
FaceRecognitionSystem(
    model_name='buffalo_l'              # InsightFace model
    db_path='face_database.pkl'         # Database file location
    fast_mode=False                     # Use MediaPipe for quick detection
    detection_interval=1                # CHANGED: extract embeddings every frame
    detection_resize=320                # Resize input for faster processing
    auto_tune_threshold=False           # Auto-calibrate recognition threshold
    pose_model_path='yolo26n-pose.pt'   # YOLO pose model path
)
```

**Key Change**: `detection_interval=1` ensures embeddings extracted every frame (no throttling)

---

## Main Recognition Flow (Per-Frame, No Tracking)

### **recognize_faces_with_tracking()**
**REVISED**: Real-time per-frame recognition with NO tracker state persistence. Every frame recognizes all detected faces independently.

#### Input:
- `frame` - BGR video frame
- `section_name` - Optional section to narrow recognition search
- `session_id` - Unique session identifier (used only for modal state)
- `camera_slot` - Camera source identifier ('camera1', 'camera2', 'single')
- `modal_session_id` - Optional shared modal session across cameras

#### Flow Diagram (Simplified):
```
1. Face Detection (Every Frame)
   ├─ Call detect_faces()
   ├─ Return list of faces with bboxes & full embeddings
   └─ Return early if no faces detected

2. Per-Frame Recognition (No Caching)
   ├─ For EACH detected face:
   │  ├─ Extract embedding if missing (in fast mode)
   │  ├─ Call _recognize_single_face(embedding)
   │  ├─ Return: {name, id_number, section, confidence}
   │  └─ NO identity persistence across frames
   │
   └─ Queue new/weak faces for zoom-in recognition

3. Embedding Extraction (If Missing)
   ├─ Fast mode: set detection_interval=1 (extract every frame)
   ├─ Extract from cropped face (_extract_embedding_from_crop)
   ├─ Fallback: extract from full frame near bbox
   └─ Update recognition executor with embedding

4. Face Recognition Search
   ├─ Normalize embedding to unit length
   ├─ Search database (FAISS or numpy dot product)
   ├─ Return top 2 matches with similarities
   ├─ Apply threshold: recognition_threshold (0.39) & margin_threshold (0.035)
   └─ Return: {name, id_number, section, confidence}

5. Zoom-In Recognition (Fallback for Weak Matches)
   ├─ If confidence < 0.60:
   │  ├─ Try multiple crop pads: (0.12, 0.28, 0.45)
   │  ├─ Extract embedding from each crop
   │  └─ Return best confidence result
   └─ Fallback: full frame extraction

6. Results Assembly (Simple)
   ├─ Build output dict per face:
   │  ├─ bbox, landmarks, name, id_number, section, confidence
   │  ├─ det_score, recognized status
   │  └─ NO track_id (or use face index as pseudo-ID)
   │
   └─ Calculate optimization_stats (all faces recognized this frame)

7. Duplicate Suppression
   ├─ Collapse overlapping detections of same person
   ├─ Keep highest priority (recognized > confident)
   └─ Return deduplicated results

8. Modal Detection (Pose-Based Wrist Above Shoulder)
   ├─ Run pose_detector.detect_poses(frame)
   ├─ For each detected pose:
   │  ├─ Check if wrist_y < shoulder_y (wrist above shoulder)
   │  ├─ Match pose to closest face bbox
   │  └─ If matched: generate modal_info with person identity
   │
   ├─ Arbitrate first-raiser across all poses (camera priority)
   └─ Return modal_info (or None if no wrist raise)

9. Return Results
    └─ results, optimization_stats, modal_info
```

#### Return Structure:
```python
{
    'bbox': [x1, y1, x2, y2]                    # Face bounding box
    'landmarks': [[x,y], ...]                   # 5-point facial landmarks
    'name': str                                 # Recognized name or "Unknown"
    'id_number': str                            # Student ID number
    'section': str                              # Class/section name
    'confidence': float                         # Recognition confidence [0-1]
    'det_score': float                          # Detection confidence from model
    'tracked': bool                             # Whether face was tracked
    'track_id': int/str                         # Persistent tracking ID
    'needs_recognition': bool                   # Needs recognition attempt
    'retry_in_frames': int                      # Frames before next retry
    'recognized': bool                          # Identity confirmed
    'modal_info': dict                          # Hand raise modal info (if active)
}
```

---

## Face Detection Flow

### **detect_faces()**

#### Two Modes:

##### **1. Fast Mode (MediaPipe Lightweight)**
```
Input: frame
├─ Resize to detection_resize width (320px) for speed
├─ Run MediaPipe face detector (model_selection=1)
├─ Extract relative bboxes, scale back to original size
├─ Filter by min_det_score_fast (0.58)
├─ Validate box size & aspect ratio
├─ Return: bboxes WITHOUT embeddings (lazy extraction)
└─ NMS: collapse overlapping boxes (IoU ≥ 0.46)
```

##### **2. Full Mode (InsightFace)**
```
Input: frame
├─ Downscale to AI input max side (1280 default)
├─ Run InsightFace detector
├─ Extract bboxes, landmarks, embeddings, det_scores
├─ Scale coordinates back to original frame
├─ Filter by min_det_score_full (0.52)
├─ Validate box: min size, area ratio, aspect ratio
├─ Return: bboxes WITH full embeddings (ready for recognition)
└─ NMS: collapse overlapping boxes (IoU ≥ 0.46)
```

#### Validity Checks:
- Minimum bounding box side: 16 pixels
- Area ratio: 0.00006 to 0.45 of frame
- Aspect ratio: 0.55 to 1.85

---

## Pose Detection & Modal Flow (Wrist Above Shoulder)

### **PoseDetector Class** (NEW)
Uses YOLO26n-pose for ultra-lightweight pose keypoint detection.

#### Key Features:
- Loads pre-trained YOLO pose model (`yolo26n-pose.pt`)
- Detects 17 human keypoints per person
- Key keypoints: `wrist (L:9, R:10)`, `shoulder (L:5, R:6)`
- Returns skeleton format with xy coordinates

#### Key Methods:
- `detect_poses()` - Run YOLO pose inference, return list of detected poses
- `get_entity_keypoints()` - Extract specific keypoints (wrist, shoulder) from pose
- `is_wrist_above_shoulder()` - Check if wrist_y < shoulder_y (in image coordinates)
- `get_pose_bbox()` - Get bounding box encompassing entire pose

#### Keypoint Indices (COCO-17):
```
0: nose,       1: L eye,    2: R eye,      3: L ear,       4: R ear
5: L shoulder, 6: R shoulder (key!)
7: L elbow,    8: R elbow,  9: L wrist,   10: R wrist     (key!)
11: L hip,     12: R hip,   13: L knee,   14: R knee
15: L ankle,   16: R ankle
```

---

### **detect_poses_and_check_modal()**
Detects body poses and triggers modal when wrist is raised above shoulder.

#### Flow:
```
1. Session & Cooldown Check
   ├─ Verify pose_detection_enabled
   ├─ Check modal suppression window (1 second after close)
   └─ Return early if modal already active for session

2. Detect Body Poses
   ├─ Run pose_detector.detect_poses(frame)
   ├─ Extract person poses with keypoint confidence scores
   └─ Process all detected people

3. For Each Detected Pose:
   ├─ Extract keypoint data:
   │  ├─ left_shoulder (idx 5), right_shoulder (idx 6)
   │  ├─ left_wrist (idx 9), right_wrist (idx 10)
   │  └─ Check confidence threshold (≥ 0.3)
   │
   ├─ Determine raised hand side:
   │  ├─ If left_wrist_y < left_shoulder_y → left hand raised
   │  ├─ If right_wrist_y < right_shoulder_y → right hand raised
   │  ├─ If both → use primary hand (typically right for most people)
   │  └─ Skip if no confident wrist/shoulder pair
   │
   ├─ Match pose to closest face
   │  ├─ Compute centroid of pose keypoints
   │  ├─ Find closest face bbox centroid
   │  ├─ If distance < threshold: associate pose with face
   │  └─ Use face's identity (name, id_number, section)
   │
   ├─ Record first raised timestamp
   ├─ Determine pose side (left/right)
   └─ Store in active[pose_key]

4. Expire Stale Raisers
   ├─ Remove poses not detected for > 2.5 seconds
   └─ Keep active raisers with last_seen_wall timestamp

5. Select First Raiser
   ├─ Sort candidates by:
   │  ├─ First raised timestamp (earliest wins)
   │  ├─ Camera slot (camera1 > camera2 > other)
   │  └─ Person ID / pose key (tiebreaker)
   ├─ Return winner with modal_info
   └─ Store in active_modals[session_id]

6. Return Modal Info
   └─ {
        'modal_active': True,
        'person_name': ...,
        'person_id_number': ...,
        'section': ...,
        'confidence': ...,
        'first_raised_at': timestamp,
        'raised_hand_side': 'left' or 'right',
        'hand_position': 'wrist_above_shoulder',
        'pose_keypoints': {...},
        'face_bbox': ...,
        'camera_slot': ...,
        'shoulder_y': shoulder_y_value,
        'wrist_y': wrist_y_value
      }
```

#### Wrist Above Shoulder Logic:
```python
# Image coordinates: y=0 at top, y=max at bottom
# So "above" means smaller y value
left_raised = left_wrist_y < (left_shoulder_y - y_margin)
right_raised = right_wrist_y < (right_shoulder_y - y_margin)

# y_margin: small offset to avoid jitter (e.g., 10-20 pixels)
# Confidence check: wrist_conf ≥ 0.3 AND shoulder_conf ≥ 0.3
```

#### Modal Lifecycle:
- **Triggered**: Wrist detected above shoulder with high confidence
- **Active**: Continuously returned while wrist position maintained
- **Closed**: Via `close_modal()` method
- **Re-trigger Suppression**: 1 second cooldown after close

---

## Face Registration Flow

### **Registration Lifecycle**

#### **1. start_registration()**
```python
Input: session_id, person_name, id_number, section_name, samples_per_angle=5

├─ Validate ID number (3-20 alphanumeric, no duplicates)
├─ Create section if needed
├─ Initialize active_registrations[session_id]:
│  ├─ angles: {'front': [], 'left': [], 'right': []}
│  ├─ current_angle: 'front'
│  ├─ samples_per_angle: 5 (default, 8-40 range)
│  ├─ max_total_samples: samples_per_angle × 3
│  └─ metadata tracking
└─ Return: success, session_id, current_angle
```

#### **2. process_registration_frame()**
```python
Input: session_id, frame

├─ Detect faces in registration frame
│  ├─ ResizeWorking frame to 960px max side (if larger)
│  ├─ Run InsightFace detector
│  ├─ Keep largest face (area-wise)
│  └─ Filter by det_score ≥ 0.35, min size 14×14
│
├─ Extract Embedding
│  ├─ Use detector's normed_embedding if available
│  ├─ Fallback: crop extraction if fast mode
│  ├─ Fallback: full frame near bbox extraction
│  └─ Validate: normalize, check for NaN/infinity
│
├─ Append to Current Angle
│  ├─ embedding → angles[current_angle][]
│  ├─ Increment angle_samples & samples_collected
│  └─ Return: bbox, landmarks, angle_complete status
│
└─ Return:
   {
     'success': True,
     'current_angle': 'front',
     'angle_samples': 3,
     'samples_collected': 3,
     'total_samples': 15,
     'angle_complete': False,
     'bbox': [...],
     'landmarks': [...]
   }
```

#### **3. next_registration_angle()**
```python
├─ Move from 'front' → 'left' → 'right'
├─ Reset angle_samples counter
└─ Return: success, new angle
```

#### **4. finish_registration()**
```python
Input: session_id

├─ Validate all embeddings collected
├─ Filter invalid/NaN embeddings
├─ Require minimum samples (default: 9)
├─ Compute Average Embedding
│  ├─ Stack all valid embeddings
│  ├─ Take mean across all samples
│  └─ Normalize result
│
├─ Store in Database
│  ├─ face_database['sections'][section_name][person_id]:
│  │  ├─ name, id_number
│  │  ├─ embeddings: [all collected embeddings]
│  │  ├─ avg_embedding: (averaged)
│  │  └─ metadata: dates, samples per angle, etc.
│  │
│  └─ face_database['id_map'][id_number]:
│     ├─ section, person_id (for quick lookup)
│     └─ Mark search index dirty
│
├─ Save to Disk
│  └─ pickle.dump(face_database, db_path)
│
└─ Return: success, person_id, id_number
```

#### **5. cancel_registration()**
```python
├─ Remove active registration
└─ Return: success
```

---

## Face Recognition Database

### **Database Structure**
```python
face_database = {
    'sections': {
        'section_name': {
            'person_id': {
                'name': 'John Doe',
                'id_number': 'STU001',
                'embeddings': [emb1, emb2, ...],      # All samples
                'avg_embedding': normalized_avg,      # For matching
                'metadata': {
                    'registration_date': '2024-01-15',
                    'section': 'section_name',
                    'sample_per_angle': 5,
                    'angles_collected': {'front': 5, 'left': 5, 'right': 5}
                }
            }
        }
    },
    'section_list': ['section_name', ...],
    'id_map': {
        'STU001': {'section': 'section_name', 'person_id': 'person_STU001'}
    }
}
```

### **Search Indexes**
Two sets of indexes for fast recognition:
1. **Global Index**: searches all sections (FAISS or numpy)
2. **Section Indexes**: searches within single section

#### Index Rebuilding:
- Triggered when database is modified
- Normalizes all embeddings
- Builds FAISS flat IP (inner product) indexes if available
- Falls back to numpy dot product

### **Recognition Threshold Tuning**
```python
tune_recognition_thresholds()

├─ Compute intra-class similarity (samples vs. average)
├─ Compute inter-class similarity (person A vs. person B)
├─ Suggest threshold = (intra_mean + inter_max) / 2
└─ Auto-calibrate margin and confidence scaling
```

---

## Optimization & Caching (SIMPLIFIED)

### **Recognition Caching** (REMOVED)
- **recognized_tracks**: REMOVED (no tracking)
- **lost_recognitions**: REMOVED (per-frame recognition)
- **unknown_tracks**: REMOVED (all faces recognized every frame)

**New Approach**: Every detected face is recognized fresh per frame. No identity caching across frames.

### **Embedding Caching** (OPTIONAL)
- Can store embeddings within same frame to avoid re-extraction
- Timeout: 6 seconds (for registration/multi-angle detection)
- Optional optimization: skip re-extraction if same detection seen multiple times in single frame

### **Optimization Metrics** (SIMPLIFIED)
```python
optimization_stats = {
    'total_faces': N,                    # Faces detected in frame
    'recognized_count': N,               # ALL recognized (no caching)
    'recognition_rate': 100              # Always 100% since all are recognized
}
```

**Note**: Every face recognized per frame = higher GPU load but guaranteed real-time accuracy without tracking artifacts.

---

## Threading & Concurrency (SIMPLIFIED)

### **Recognition Executor**
- ThreadPoolExecutor with max_workers=2
- Optionally submits recognition jobs for weak/needs-zoom matches
- Can process fast-mode embedding extraction in parallel
- Non-blocking: returns immediately

**Note**: Less critical now since all faces are recognized every frame anyway. Could be further optimized.

### **Per-Frame Processing**
- No frame counter throttling needed
- Detection and recognition happen on every frame
- Pose detection runs every frame via YOLO

---

## Face Tracking Smoothing (REMOVED)

**Note**: Bounding box and embedding smoothing algorithms removed with tracker. 

**Trade-off**: 
- ✅ Simpler logic, guaranteed real-time recognition
- ❌ No bbox smoothing (may jitter slightly between frames)
- ❌ No embedding averaging across frames

**Future Enhancement**: If smoothing desired, could apply post-processing to bboxes in the visualization layer without affecting core recognition logic.

---

## Error Handling & Robustness (SIMPLIFIED)

### **Graceful Degradation**
- Missing embedding → query with None object (skip recognition, return Unknown)
- Missing landmarks → still return detection (just no landmark data)
- YOLO pose failure → skip modal trigger, continue face recognition
- GPU unavailable → use CPU via ONNX Runtime

### **Invalid Data Filtering**
- NaN/Infinity embeddings rejected → return Unknown
- Zero-norm embeddings rejected → return Unknown
- Tiny/oversized bboxes rejected → filtered at detection stage
- Missing valid samples → registration fails

### **Per-Frame Fallbacks**
- If face detection fails: return empty list (no faces in frame)
- If recognition fails: return `{'name': 'Unknown', ...}`
- If pose detection fails: skip modal, continue normally
- If modal mapping fails: still return modal_active=False

---

## Key Parameters & Configuration (REVISED)

| Parameter | Default | Purpose |
|---|---|---|
| `recognition_threshold` | 0.39 | Min similarity for match |
| `recognition_margin_threshold` | 0.035 | Min 2nd-to-1st difference |
| `detection_interval` | **1** | CHANGED: Extract embeddings every frame |
| `detection_resize` | 320 | Resize input for faster processing |
| `min_det_score_fast` | 0.58 | MediaPipe threshold |
| `min_det_score_full` | 0.52 | InsightFace threshold |
| `face_nms_iou_threshold` | 0.46 | Duplicate suppression |
| `pose_model_path` | 'yolo26n-pose.pt' | YOLO pose model file |
| `pose_confidence_threshold` | 0.3 | YOLO keypoint confidence cutoff |
| `wrist_shoulder_margin` | 15 | Y-pixel margin for wrist above shoulder |
| `modal_cooldown` | 10.0 | Seconds between re-triggers |
| `modal_stale_timeout` | 2.5 | Seconds before expiring inactive raiser |

**REMOVED Parameters**:
- `tracker_max_disappeared` - No tracker
- `identity_lost_timeout_seconds` - No identity caching
- `unknown_retry_interval_frames` - All faces recognized every frame
- `max_new_recognitions_per_frame` - All faces recognized

---

## Summary (REVISED)

The face_system.py now implements a **real-time per-frame recognition pipeline** with:

✅ **Per-frame recognition** - No tracking, every face identified every frame  
✅ **Real-time name/ID display** - Immediate bounding boxes with identities  
✅ **Instant engagement modal** - YOLO pose wrist-above-shoulder detection  
✅ **Cross-camera arbitration** - First-raiser selection for multi-camera setups  
✅ **Ultra-lightweight pose detection** - YOLO26n-pose for efficiency  
✅ **Adaptive embedding extraction** - Full mode every frame in high-accuracy setup  
✅ **Robust error handling** - Graceful fallbacks for partial detections  
✅ **Configurable thresholds** - For different lighting/distance scenarios  

**Performance Trade-off**:
- ✅ Guaranteed real-time accuracy (no tracking lag)
- ✅ Simpler architecture (fewer state variables)
- ❌ Higher GPU load (all faces recognized every frame)
- ❌ No bbox smoothing (may jitter slightly)

Perfect for live classroom monitoring where instant, accurate identification is critical!
