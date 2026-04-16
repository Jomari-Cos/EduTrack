# Face System Code Revisions Guide

## Overview
This guide provides specific code changes needed to transition from **tracking-based** to **per-frame recognition** with **YOLO pose-based** hand detection.

---

## 1. Remove FaceTracker Class

**Status**: DELETE the entire `FaceTracker` class (lines ~30-250)

The FaceTracker is no longer needed. Per-frame recognition replaces all tracking logic.

---

## 2. Replace HandDetection with PoseDetector Class

### DELETE HandDetection Class
Remove the entire `HandDetection` class (lines with MediaPipe hand code)

### ADD PoseDetector Class

```python
class PoseDetector:
    """Ultra-lightweight YOLO-based pose detection for hand-raise modal."""
    
    def __init__(self, model_path='yolo26n-pose.pt'):
        """Load YOLO nano pose model."""
        try:
            from ultralytics import YOLO
            self.model = YOLO(model_path)
            self.conf_threshold = 0.3
            print(f"[INIT] YOLO pose model loaded: {model_path}")
        except ImportError:
            print("[ERROR] ultralytics package required. Install: pip install ultralytics")
            self.model = None
        except FileNotFoundError:
            print(f"[ERROR] Model file not found: {model_path}")
            self.model = None
    
    def detect_poses(self, frame):
        """
        Detect human poses in frame.
        
        Returns:
        --------
        list of dict with keys:
            - 'keypoints': np.array of shape (17, 2) with (x, y) coordinates
            - 'conf': np.array of shape (17,) with confidence scores
            - 'bbox': [x1, y1, x2, y2] bounding box
            - 'conf_overall': overall detection confidence
        """
        if self.model is None:
            return []
        
        try:
            results = self.model(frame, verbose=False, conf=self.conf_threshold)
            poses = []
            
            for result in results:
                if result.keypoints is None:
                    continue
                
                # Extract keypoints: shape (num_persons, 17, 2)
                keypoints_data = result.keypoints.xy.cpu().numpy()
                keypoints_conf = result.keypoints.conf.cpu().numpy() if result.keypoints.conf is not None else None
                
                # Get bounding boxes
                boxes = result.boxes.xyxy.cpu().numpy() if result.boxes else None
                confs = result.boxes.conf.cpu().numpy() if result.boxes else None
                
                for idx, kpts in enumerate(keypoints_data):
                    conf_vals = keypoints_conf[idx] if keypoints_conf is not None else None
                    bbox = boxes[idx] if boxes is not None else [0, 0, frame.shape[1], frame.shape[0]]
                    conf_overall = float(confs[idx]) if confs is not None else 0.5
                    
                    poses.append({
                        'keypoints': kpts.astype(np.float32),  # (17, 2)
                        'conf': conf_vals.astype(np.float32) if conf_vals is not None else np.ones(17),
                        'bbox': bbox,
                        'conf_overall': conf_overall
                    })
            
            return poses
        except Exception as e:
            print(f"[ERROR] Pose detection failed: {e}")
            return []
    
    def get_entity_keypoints(self, pose, keypoint_indices):
        """
        Extract specific keypoints from pose.
        
        Parameters:
        -----------
        pose : dict
            Pose dict with 'keypoints' and 'conf'
        keypoint_indices : list of int
            Indices to extract (e.g., [5, 6] for shoulders)
        
        Returns:
        --------
        dict with keypoint coordinates and confidences
        """
        keypoints = pose['keypoints']
        confs = pose['conf']
        
        result = {}
        for idx in keypoint_indices:
            if 0 <= idx < len(keypoints):
                result[idx] = {
                    'xy': keypoints[idx],
                    'conf': float(confs[idx])
                }
        
        return result
    
    def is_wrist_above_shoulder(self, pose, side='auto', y_margin=15, conf_threshold=0.3):
        """
        Check if wrist is raised above shoulder.
        
        Parameters:
        -----------
        pose : dict
            Pose detection dict
        side : str
            'left', 'right', or 'auto' (check both)
        y_margin : int
            Pixel margin below shoulder to account for jitter
        conf_threshold : float
            Confidence threshold for keypoint validity
        
        Returns:
        --------
        bool, str: (is_raised, side_detected)
            side_detected: 'left', 'right', 'both', or None
        """
        # COCO-17 keypoint indices
        LEFT_SHOULDER, RIGHT_SHOULDER = 5, 6
        LEFT_WRIST, RIGHT_WRIST = 9, 10
        
        keypoints = pose['keypoints']
        confs = pose['conf']
        
        raised_sides = []
        
        # Check left side
        if side in ('left', 'auto'):
            if (confs[LEFT_SHOULDER] >= conf_threshold and 
                confs[LEFT_WRIST] >= conf_threshold):
                wrist_y = keypoints[LEFT_WRIST][1]
                shoulder_y = keypoints[LEFT_SHOULDER][1]
                if wrist_y < (shoulder_y - y_margin):
                    raised_sides.append('left')
        
        # Check right side
        if side in ('right', 'auto'):
            if (confs[RIGHT_SHOULDER] >= conf_threshold and 
                confs[RIGHT_WRIST] >= conf_threshold):
                wrist_y = keypoints[RIGHT_WRIST][1]
                shoulder_y = keypoints[RIGHT_SHOULDER][1]
                if wrist_y < (shoulder_y - y_margin):
                    raised_sides.append('right')
        
        if not raised_sides:
            return False, None
        
        # Priority: right hand, then left, then 'both'
        if 'right' in raised_sides:
            return True, 'right'
        elif 'left' in raised_sides:
            return True, 'left'
        else:
            return True, 'both'
    
    def get_pose_center(self, pose):
        """Get centroid of pose keypoints."""
        keypoints = pose['keypoints']
        # Average all valid keypoints
        valid_kpts = keypoints[~np.isnan(keypoints).any(axis=1)]
        if len(valid_kpts) == 0:
            return np.array([pose['bbox'][0], pose['bbox'][1]])
        return valid_kpts.mean(axis=0)
```

---

## 3. Update FaceRecognitionSystem.__init__()

### Changes:

```python
def __init__(self, model_name='buffalo_l', db_path='face_database.pkl', 
             fast_mode=False, detection_interval=1,  # CHANGED: interval=1
             detection_resize=320, verbose=False, auto_tune_threshold=False,
             pose_model_path='yolo26n-pose.pt'):  # NEW: pose model param
    
    # ... existing init code ...
    
    # CHANGED: detection_interval
    self.detection_interval = int(detection_interval)  # Set to 1 for per-frame
    
    # REMOVED: tracker initialization
    # self.tracker = None
    # self.session_tracking = {}
    
    # REMOVED: hand detection
    # self.hand_detector = HandDetection()
    
    # ADDED: pose detector
    try:
        self.pose_detector = PoseDetector(model_path=pose_model_path)
        self.pose_detection_enabled = True
        print("[INIT] Pose detection initialized SUCCESSFULLY")
    except Exception as e:
        print(f"[ERROR] Pose detection failed: {e}")
        self.pose_detection_enabled = False
    
    # REMOVED: modal/hand tracking state
    # self.hand_raise_state = {}
    # self.personal_zones = {}
    
    # KEPT: active_modals for modal state management
    self.active_modals = {}
    self.modal_cooldown = 10.0
    self.modal_close_times = {}
    
    # ... rest of init ...
```

---

## 4. Simplify recognize_faces_with_tracking()

### Old Flow (with tracker):
```python
→ Create tracker
→ Detect faces
→ Update tracker with detections
→ Look up cached identities or recognize
→ Return results
```

### New Flow (per-frame):
```python
→ Detect faces
→ FOR EACH face:
    → Extract embedding if missing
    → Recognize via database search
    → Build result dict
→ Deduplicate overlaps
→ Detect poses and check hand-raise modal
→ Return results
```

### Pseudo-code:

```python
def recognize_faces_with_tracking(self, frame, section_name=None, session_id=None, 
                                   camera_slot='single', modal_session_id=None, 
                                   frame_ts=None, ai_input_max_side=None):
    """
    Real-time face recognition (per-frame, no tracking).
    """
    # 1. Detect faces
    faces = self.detect_faces(frame, camera_slot=camera_slot, ai_input_max_side=ai_input_max_side)
    
    if not faces:
        # No faces, skip modal check and return empty
        return [], {'total_faces': 0, 'recognized_count': 0, 'recognition_rate': 0}, None
    
    results = []
    
    # 2. Recognize each face independently
    for i, face in enumerate(faces):
        bbox = face['bbox']
        embedding = face['embedding']
        
        # Extract embedding if missing (fast mode)
        if embedding is None:
            embedding = self._extract_embedding_from_crop(frame, bbox)
            if embedding is None:
                embedding = self._extract_embedding_from_full_frame_near_bbox(
                    frame, bbox, camera_slot=camera_slot, ai_input_max_side=ai_input_max_side
                )
        
        # Recognize face identity
        recognition = self._recognize_single_face(embedding, section_name)
        
        # Fallback: zoom-in recognition for weak matches
        if recognition['confidence'] < 0.60 and embedding is not None:
            zoom_result = self._zoom_crop_and_recognize(frame, bbox, section_name)
            if zoom_result and zoom_result.get('confidence', 0) > recognition['confidence']:
                recognition = zoom_result
        
        # Build result
        results.append({
            'bbox': bbox.tolist() if isinstance(bbox, np.ndarray) else bbox,
            'landmarks': face.get('landmarks', []),
            'name': recognition['name'],
            'id_number': recognition.get('id_number', 'N/A'),
            'section': recognition.get('section', 'Unknown'),
            'confidence': recognition['confidence'],
            'det_score': face.get('det_score', 0.0),
            'tracked': False,  # No tracking
            'recognized': recognition['name'] != 'Unknown'
        })
    
    # 3. Duplicate suppression
    results = self._suppress_duplicate_tracks_in_results(results)
    
    # 4. Check for hand-raise modal (YOLO pose)
    modal_info = None
    if self.pose_detection_enabled and session_id:
        modal_info = self.detect_poses_and_check_modal(
            frame, results, session_id,
            camera_slot=camera_slot,
            modal_session_id=modal_session_id,
            frame_ts=frame_ts
        )
    
    # 5. Optimization stats
    optimization_stats = {
        'total_faces': len(results),
        'recognized_count': sum(1 for r in results if r['recognized']),
        'recognition_rate': 100.0  # All recognized this frame
    }
    
    if results:
        results[0]['optimization_stats'] = optimization_stats
    
    return results, optimization_stats, modal_info
```

---

## 5. Replace Hand Modal Detection with Pose Modal

### OLD METHOD: detect_hands_and_check_modal()
DELETE this entire method.

### NEW METHOD: detect_poses_and_check_modal()

```python
def detect_poses_and_check_modal(self, frame, faces, session_id, 
                                  camera_slot='single', modal_session_id=None, 
                                  frame_ts=None):
    """
    Detect body poses and trigger modal when wrist raised above shoulder.
    
    Returns:
    --------
    dict with modal info or None
    """
    if not self.pose_detection_enabled or not session_id:
        return None
    
    effective_modal_session = modal_session_id or session_id
    wall_now = time.time()
    
    try:
        event_ts = float(frame_ts) if frame_ts is not None else wall_now
    except (TypeError, ValueError):
        event_ts = wall_now
    
    # Check modal suppression cooldown
    last_close = self.modal_close_times.get(effective_modal_session)
    if last_close and (wall_now - last_close) < 1.0:
        return None
    
    # If modal already active, keep returning it
    active_modal = self.active_modals.get(effective_modal_session)
    if active_modal:
        active_copy = dict(active_modal)
        active_copy['modal_active'] = True
        return active_copy
    
    # Detect poses
    poses = self.pose_detector.detect_poses(frame)
    if not poses:
        return None
    
    state = self.hand_raise_state.setdefault(effective_modal_session, {'seen': {}, 'active': {}})
    seen = state.setdefault('seen', {})
    active = state.setdefault('active', {})
    
    seen_this_frame = set()
    
    # Build face bbox map for matching poses to faces
    face_bboxes = {i: face.get('bbox') for i, face in enumerate(faces)}
    
    for pose_idx, pose in enumerate(poses):
        # Check if wrist is raised above shoulder
        is_raised, raised_side = self.pose_detector.is_wrist_above_shoulder(
            pose, side='auto', y_margin=15, conf_threshold=0.3
        )
        
        if not is_raised:
            continue
        
        # Find closest face
        pose_center = self.pose_detector.get_pose_center(pose)
        closest_face_idx = None
        min_distance = float('inf')
        
        for face_idx, bbox in face_bboxes.items():
            if bbox is None:
                continue
            bbox_center = np.array([
                (bbox[0] + bbox[2]) / 2,
                (bbox[1] + bbox[3]) / 2
            ])
            distance = np.linalg.norm(pose_center - bbox_center)
            if distance < min_distance:
                min_distance = distance
                closest_face_idx = face_idx
        
        if closest_face_idx is None:
            continue
        
        # Get face identity
        face = faces[closest_face_idx]
        pose_key = f"{camera_slot}:pose_{pose_idx}"
        
        prev_first_seen = seen.get(pose_key)
        if prev_first_seen is None or event_ts < prev_first_seen:
            seen[pose_key] = event_ts
        
        first_raised_at = seen[pose_key]
        prev_meta = active.get(pose_key, {})
        prev_first_raised = prev_meta.get('first_raised_at')
        if prev_first_raised is not None:
            first_raised_at = min(float(prev_first_raised), float(first_raised_at))
        
        active[pose_key] = {
            'modal_active': True,
            'pose_idx': pose_idx,
            'closest_face_idx': closest_face_idx,
            'modal_key': pose_key,
            'camera_slot': camera_slot,
            'modal_session_id': effective_modal_session,
            'person_name': face.get('name', 'Unknown'),
            'person_id_number': face.get('id_number', 'N/A'),
            'section': face.get('section', 'Unknown'),
            'confidence': face.get('confidence', 0.0),
            'timestamp': wall_now,
            'frame_ts': event_ts,
            'first_seen_ts': first_raised_at,
            'first_raised_at': first_raised_at,
            'raised_hand_side': raised_side,
            'hand_position': 'wrist_above_shoulder',
            'face_bbox': bbox.tolist() if isinstance(bbox, np.ndarray) else bbox,
            'pose_keypoints': pose['keypoints'],
            'last_seen_wall': wall_now
        }
        seen_this_frame.add(pose_key)
    
    # Expire stale poses
    stale_after_s = 2.5
    stale_keys = []
    for key, info in active.items():
        last_seen_wall = float(info.get('last_seen_wall', 0.0) or 0.0)
        if key not in seen_this_frame and (wall_now - last_seen_wall) > stale_after_s:
            stale_keys.append(key)
    
    for key in stale_keys:
        active.pop(key, None)
    
    if not active:
        return None
    
    # Select first raiser
    def _camera_rank(slot):
        slot_normalized = str(slot or '').lower()
        if slot_normalized in ('camera1', 'camera_a', 'a', 'cam1'):
            return 0
        if slot_normalized in ('camera2', 'camera_b', 'b', 'cam2'):
            return 1
        return 2
    
    candidates = list(active.values())
    candidates.sort(
        key=lambda item: (
            float(item.get('first_raised_at') or item.get('first_seen_ts') or 0.0),
            _camera_rank(item.get('camera_slot')),
            str(item.get('pose_idx') or '')
        )
    )
    
    winner = dict(candidates[0])
    winner['modal_active'] = True
    active[winner['modal_key']] = winner
    self.active_modals[effective_modal_session] = winner
    return dict(winner)
```

---

## 6. Update Dependencies

### Add to requirements.txt:
```
ultralytics>=8.0.0
```

### Install command:
```bash
pip install ultralytics
```

---

## 7. Configuration Changes

### In __init__():
```python
# REMOVE these tracking-related parameters:
self.tracker_max_disappeared = 12
self.unknown_retry_interval_frames = 12
self.identity_lost_timeout_seconds = 4.0
self.max_new_recognitions_per_frame = 6

# CHANGE:
self.detection_interval = 1  # Changed from 3 to 1

# ADD:
self.wrist_shoulder_margin = 15  # Y-pixel margin for wrist above shoulder
self.pose_conf_threshold = 0.3  # YOLO keypoint confidence
```

---

## 8. Cleanup

### REMOVE Methods:
- `_frame_counter_for_fast` tracking logic
- All tracker-related setup in `recognize_faces_with_tracking()`
- `recognized_tracks`, `lost_recognitions`, `unknown_tracks` initialization
- Session tracker initialization
- All `_find_*_candidate()` methods related to tracking

### KEEP Methods:
- `detect_faces()` - unchanged
- `_recognize_single_face()` - unchanged
- `_zoom_crop_and_recognize()` - unchanged
- `_extract_embedding_from_crop()` - unchanged
- `_suppress_duplicate_tracks_in_results()` - unchanged
- All registration methods - unchanged
- `close_modal()` - update to work with pose system

---

## Summary of Changes

| Component | Old | New |
|-----------|-----|-----|
| **Tracking** | FaceTracker (stateful) | None (per-frame) |
| **Hand Detection** | MediaPipe Hands (21 landmarks) | YOLO Pose (17 keypoints) |
| **Modal Trigger** | Open palm in zone | Wrist above shoulder |
| **Detection Interval** | 3 frames | 1 frame (every frame) |
| **Embedding Extraction** | Throttled | Every frame |
| **Recognition Caching** | Across frames | None |
| **Complexity** | Higher (tracking state) | Lower (stateless per-frame) |
| **Latency** | Lower (cached identity) | Same (per-frame always new) |
| **Accuracy** | Good (with caching) | Excellent (real-time) |

---

## Testing Checklist

- [ ] YOLO model loads successfully
- [ ] Pose detection works on test frame
- [ ] Wrist-above-shoulder detection triggers correctly
- [ ] Cross-camera arbitration selects correct first-raiser
- [ ] Face recognition works on all detected faces
- [ ] Modal cooldown prevents rapid re-triggers
- [ ] Results include all required fields
- [ ] Performance acceptable (FPS > 15+)

