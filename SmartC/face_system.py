# face_system.py - REVISED VERSION with improved track ID generation
import cv2
import numpy as np
import pickle
import os
import time
import re
from datetime import datetime
from collections import defaultdict, deque
import warnings
warnings.filterwarnings('ignore')

try:
    import insightface
    from insightface.app import FaceAnalysis
    import mediapipe as mp
except ImportError:
    print("Installing required packages...")
    import subprocess
    subprocess.check_call(['pip', 'install', 'insightface', 'opencv-python', 'mediapipe'])
    import insightface
    from insightface.app import FaceAnalysis
    import mediapipe as mp

class FaceTracker:
    """Tracks faces across frames using Hungarian algorithm for matching."""
    
    def __init__(self, max_disappeared=30, iou_threshold=0.5, max_distance=0.6):
        self.next_id = 0
        self.tracks = {}
        self.disappeared = {}
        self.max_disappeared = max_disappeared
        self.iou_threshold = iou_threshold
        self.max_distance = max_distance
        self.frame_count = 0
        
    @staticmethod
    def iou(box1, box2):
        x1 = max(box1[0], box2[0])
        y1 = max(box1[1], box2[1])
        x2 = min(box1[2], box2[2])
        y2 = min(box1[3], box2[3])
        
        if x2 <= x1 or y2 <= y1:
            return 0.0
        
        intersection = (x2 - x1) * (y2 - y1)
        area1 = (box1[2] - box1[0]) * (box1[3] - box1[1])
        area2 = (box2[2] - box2[0]) * (box2[3] - box2[1])
        
        return intersection / (area1 + area2 - intersection + 1e-6)
    
    @staticmethod
    def cosine_distance(emb1, emb2):
        if emb1 is None or emb2 is None:
            return 1.0
        return 1 - np.dot(emb1, emb2) / (np.linalg.norm(emb1) * np.linalg.norm(emb2) + 1e-6)
    
    def update(self, detections):
        self.frame_count += 1
        
        if len(detections) == 0:
            for track_id in list(self.tracks.keys()):
                self.disappeared[track_id] += 1
                if self.disappeared[track_id] > self.max_disappeared:
                    self._remove_track(track_id)
            return self._get_current_tracks()
        
        # Add frame information to each detection
        for i, det in enumerate(detections):
            if 'detection_id' not in det:
                det['detection_id'] = f"det_{self.frame_count}_{i}"
        
        if len(self.tracks) == 0:
            for det in detections:
                track_id = self._create_track(det)
                det['track_id'] = track_id  # Assign track_id to detection
            return self._get_current_tracks()
        
        matches = self._match_tracks(detections)
        
        # Assign track_ids to matched detections
        for match in matches:
            track_id, det_idx = match
            self._update_track(track_id, detections[det_idx])
            detections[det_idx]['track_id'] = track_id
        
        # Create tracks for unmatched detections
        unmatched_dets = set(range(len(detections))) - {match[1] for match in matches}
        for det_idx in unmatched_dets:
            track_id = self._create_track(detections[det_idx])
            detections[det_idx]['track_id'] = track_id
        
        # Handle unmatched tracks
        unmatched_tracks = set(self.tracks.keys()) - {match[0] for match in matches}
        for track_id in unmatched_tracks:
            self.disappeared[track_id] += 1
            if self.disappeared[track_id] > self.max_disappeared:
                self._remove_track(track_id)
        
        return self._get_current_tracks()
    
    def _match_tracks(self, detections):
        if not self.tracks or not detections:
            return []
        
        cost_matrix = np.zeros((len(self.tracks), len(detections)))
        track_ids = list(self.tracks.keys())
        
        for i, track_id in enumerate(track_ids):
            track = self.tracks[track_id]
            track_bbox = track['bbox']
            track_emb = track['emb']
            
            for j, det in enumerate(detections):
                iou_score = self.iou(track_bbox, det['bbox'])
                
                emb_distance = 1.0
                if track_emb is not None and det.get('emb') is not None:
                    emb_distance = self.cosine_distance(track_emb, det['emb'])
                
                combined_score = iou_score * 0.7 + (1 - emb_distance) * 0.3
                cost_matrix[i, j] = combined_score
        
        matches = []
        used_detections = set()
        
        for i, track_id in enumerate(track_ids):
            best_match = -1
            best_score = -1
            
            for j in range(len(detections)):
                if j not in used_detections and cost_matrix[i, j] > 0.3:
                    if cost_matrix[i, j] > best_score:
                        best_score = cost_matrix[i, j]
                        best_match = j
            
            if best_match != -1:
                matches.append((track_id, best_match))
                used_detections.add(best_match)
        
        return matches
    
    def _create_track(self, detection):
        track_id = self.next_id
        self.next_id += 1
        
        self.tracks[track_id] = {
            'track_id': track_id,
            'bbox': detection['bbox'],
            'emb': detection.get('emb'),
            'first_seen': self.frame_count,
            'last_seen': self.frame_count,
            'age': 0,
            'recognition_count': 0,
            'last_recognition_time': 0,
            'recognized': False,
            'name': 'Unknown',
            'id_number': 'N/A',
            'section': 'Unknown',
            'confidence': 0.0,
            'detection_id': detection.get('detection_id', f'det_{self.frame_count}_unknown')
        }
        
        self.disappeared[track_id] = 0
        return track_id  # Return the track_id
    
    def _update_track(self, track_id, detection):
        track = self.tracks[track_id]

        old_bbox = track['bbox']
        new_bbox = detection['bbox']

        old_cx = (old_bbox[0] + old_bbox[2]) * 0.5
        old_cy = (old_bbox[1] + old_bbox[3]) * 0.5
        new_cx = (new_bbox[0] + new_bbox[2]) * 0.5
        new_cy = (new_bbox[1] + new_bbox[3]) * 0.5

        movement = np.hypot(new_cx - old_cx, new_cy - old_cy)
        old_diag = max(1.0, np.hypot(old_bbox[2] - old_bbox[0], old_bbox[3] - old_bbox[1]))
        motion_ratio = min(1.0, movement / (old_diag * 0.30))
        alpha = 0.28 + (0.62 * (motion_ratio ** 0.85))
        if motion_ratio > 0.78:
            alpha = max(alpha, 0.93)
        
        smoothed_bbox = [
            old_bbox[0] * (1 - alpha) + new_bbox[0] * alpha,
            old_bbox[1] * (1 - alpha) + new_bbox[1] * alpha,
            old_bbox[2] * (1 - alpha) + new_bbox[2] * alpha,
            old_bbox[3] * (1 - alpha) + new_bbox[3] * alpha
        ]
        
        track['bbox'] = smoothed_bbox
        
        if detection.get('emb') is not None:
            if track['emb'] is None:
                track['emb'] = detection['emb']
            else:
                track['emb'] = track['emb'] * 0.7 + detection['emb'] * 0.3
                track['emb'] = track['emb'] / np.linalg.norm(track['emb'])
        
        track['last_seen'] = self.frame_count
        track['age'] = self.frame_count - track['first_seen']
        self.disappeared[track_id] = 0
    
    def update_track_recognition(self, track_id, recognition_info):
        if track_id in self.tracks:
            track = self.tracks[track_id]
            track.update({
                'name': recognition_info.get('name', 'Unknown'),
                'id_number': recognition_info.get('id_number', 'N/A'),
                'section': recognition_info.get('section', 'Unknown'),
                'confidence': recognition_info.get('confidence', 0.0),
                'recognized': True,
                'last_recognition_time': self.frame_count,
                'recognition_count': track.get('recognition_count', 0) + 1
            })
    
    def _remove_track(self, track_id):
        if track_id in self.tracks:
            del self.tracks[track_id]
        if track_id in self.disappeared:
            del self.disappeared[track_id]
    
    def _get_current_tracks(self):
        active_tracks = []
        for track_id, track in self.tracks.items():
            if self.disappeared[track_id] <= self.max_disappeared:
                active_tracks.append(track.copy())
        return active_tracks
    
    def get_active_tracks(self):
        tracks = []
        for track_id, track in self.tracks.items():
            if self.disappeared[track_id] <= self.max_disappeared:
                tracks.append({
                    'track_id': track_id,
                    'bbox': track['bbox'],
                    'name': track['name'],
                    'id_number': track.get('id_number', 'N/A'),
                    'section': track['section'],
                    'confidence': track['confidence'],
                    'age': track['age'],
                    'recognition_count': track.get('recognition_count', 0),
                    'disappeared_frames': self.disappeared[track_id],
                    'recognized': track.get('recognized', False)
                })
        return tracks
    
    def clear(self):
        self.tracks.clear()
        self.disappeared.clear()
        self.next_id = 0
        self.frame_count = 0

class HandDetection:
    """Simplified hand detection for reliability"""
    
    def __init__(self):
        self.mp_hands = mp.solutions.hands
        self.hands = self.mp_hands.Hands(
            static_image_mode=False,
            max_num_hands=8,
            min_detection_confidence=0.35,
            min_tracking_confidence=0.35
        )
        
    def detect_hands(self, frame):
        rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        results = self.hands.process(rgb_frame)
        
        hand_landmarks = []
        if results.multi_hand_landmarks:
           
            for hand_landmark in results.multi_hand_landmarks:
                landmarks = []
                for landmark in hand_landmark.landmark:
                    h, w, _ = frame.shape
                    x, y = int(landmark.x * w), int(landmark.y * h)
                    landmarks.append((x, y))
                hand_landmarks.append(landmarks)
        else:
            pass
        
        return hand_landmarks
    
    def is_open_palm_simple(self, hand_landmarks):
        """Lightweight raised/open-hand check tuned for classroom distances."""
        # Get key landmarks
        landmarks = hand_landmarks
        if len(landmarks) < 21:
            return False

        wrist = landmarks[0]
        thumb_tip = landmarks[4]
        index_tip = landmarks[8]
        index_pip = landmarks[6]
        middle_tip = landmarks[12]
        middle_pip = landmarks[10]
        ring_tip = landmarks[16]
        ring_pip = landmarks[14]
        pinky_tip = landmarks[20]
        pinky_pip = landmarks[18]
        
        # Fingertips should generally be above wrist for raised hand pose.
        fingertips = [thumb_tip, index_tip, middle_tip, ring_tip, pinky_tip]
        raised_count = sum(1 for tip in fingertips if tip[1] < wrist[1])

        # Finger extension check helps avoid fists being interpreted as open palms.
        extended_fingers = 0
        if index_tip[1] < index_pip[1]:
            extended_fingers += 1
        if middle_tip[1] < middle_pip[1]:
            extended_fingers += 1
        if ring_tip[1] < ring_pip[1]:
            extended_fingers += 1
        if pinky_tip[1] < pinky_pip[1]:
            extended_fingers += 1
        
        # Check if hand is open (fingers spread)
        finger_tips_x = [tip[0] for tip in fingertips]
        x_spread = max(finger_tips_x) - min(finger_tips_x)
        
        # Keep this tolerant for noisy classroom frames.
        is_open = raised_count >= 3 and extended_fingers >= 2 and x_spread > 35
        
        
        return is_open
    
    def is_hand_in_zone_simple(self, hand_landmarks, zone_coords, face_bbox):
        """Simplified zone detection"""
        if not hand_landmarks or len(hand_landmarks) < 5:
            return False, None, False
        
        zone_left, zone_top, zone_right, zone_bottom = zone_coords
        
        # Get wrist position
        wrist = hand_landmarks[0]
        wrist_x, wrist_y = wrist
        
        # Check if wrist is in zone
        wrist_in_zone = (wrist_x >= zone_left and wrist_x <= zone_right and
                        wrist_y >= zone_top and wrist_y <= zone_bottom)
        
        if not wrist_in_zone:
            
            return False, (wrist_x, wrist_y), False
        
        # Check open palm
        is_open = self.is_open_palm_simple(hand_landmarks)
        
       
        return True, (wrist_x, wrist_y), is_open

class FaceRecognitionSystem:
    def __init__(self, model_name='buffalo_l', db_path='face_database.pkl', fast_mode=False, detection_interval=3, detection_resize=320, verbose=False):
        self.verbose = bool(verbose)
        print("=" * 50)
        print("INITIALIZING FACE RECOGNITION SYSTEM - REVISED TRACKING")
        print("=" * 50)
        
        try:
            self.app = FaceAnalysis(name=model_name, providers=['CPUExecutionProvider'])
            self.detector_size_candidates = [(1280, 1280), (960, 960), (640, 640)]
            self.active_detector_size = None
            self._prepare_detector_with_fallback()
            print(f"[INIT] Face detection model loaded successfully (det_size={self.active_detector_size})")
        except Exception as e:
            print(f"[ERROR] Failed to load face model: {e}")
            raise

        # Keep stream display quality high while AI gets a stable input size.
        # Lower default side improves real-time responsiveness in crowded scenes.
        self.ai_input_max_side_default = 960
        self.ai_input_max_side_by_camera = {
            'camera1': 960,
            'camera2': 960,
            'single': 960
        }

        # Fast detection mode: use MediaPipe face detector for quick bbox-only detection
        self.fast_mode = bool(fast_mode)
        self.detection_interval = int(detection_interval)  # run heavy embedding extraction every N frames
        self.detection_resize = int(detection_resize)  # width to resize short side for faster detection
        self._frame_counter_for_fast = 0
        self._mp_face_detector = None
        if self.fast_mode:
            try:
                self._mp_face_detector = mp.solutions.face_detection.FaceDetection(
                    model_selection=1, min_detection_confidence=0.4
                )
                print("[INIT] MediaPipe fast face detector initialized")
            except Exception as e:
                print(f"[WARN] Could not initialize MediaPipe fast detector: {e}")
                self.fast_mode = False
        
        self.db_path = db_path
        self.face_database = {
            'sections': {},
            'section_list': [],
            'id_map': {}
        }
        
        self.recognition_threshold = 0.39
        self.recognition_margin_threshold = 0.035
        self.registration_threshold = 0.7
        self.unknown_retry_interval_frames = 3
        self.max_new_recognitions_per_frame = 6
        
        self.recognition_cache = {}
        self.cache_timeout = 10.0
        
        self.session_tracking = {}
        
        # Initialize hand detection
        try:
            self.hand_detector = HandDetection()
            self.hand_detection_enabled = True
            print("[INIT] Hand detection initialized SUCCESSFULLY")
        except Exception as e:
            print(f"[ERROR] Hand detection failed: {e}")
            self.hand_detection_enabled = False
        
        self.active_modals = {}
        self.modal_cooldown = 10.0  # Shorter for testing
        
        self.hand_raise_state = {}
        self.personal_zones = {}
        self.modal_close_times = {}
        
        self.load_database()
        self.active_registrations = {}
        
        print("[INIT] System ready! Improved tracking active.")
        print("=" * 50)

    def _log(self, message):
        if self.verbose:
            print(message)

    def _prepare_detector_with_fallback(self):
        last_error = None
        for det_size in self.detector_size_candidates:
            try:
                self.app.prepare(ctx_id=-1, det_size=det_size)
                self.active_detector_size = det_size
                return
            except Exception as e:
                last_error = e
                print(f"[WARN] Failed detector size {det_size}: {e}")
        raise RuntimeError(f"Failed to prepare InsightFace detector for all sizes: {last_error}")

    def _build_ai_input_frame(self, frame, camera_slot='single', ai_input_max_side=None):
        if frame is None:
            return None, 1.0, 1.0

        h, w = frame.shape[:2]
        target_max_side = ai_input_max_side
        if target_max_side is None:
            target_max_side = self.ai_input_max_side_by_camera.get(camera_slot, self.ai_input_max_side_default)

        try:
            target_max_side = int(target_max_side)
        except Exception:
            target_max_side = self.ai_input_max_side_default

        if target_max_side <= 0:
            target_max_side = self.ai_input_max_side_default

        max_side = max(h, w)
        if max_side <= target_max_side:
            return frame, 1.0, 1.0

        scale = target_max_side / float(max_side)
        new_w = max(1, int(round(w * scale)))
        new_h = max(1, int(round(h * scale)))
        resized = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
        scale_x = w / float(new_w)
        scale_y = h / float(new_h)
        return resized, scale_x, scale_y
    
    def load_database(self):
        if os.path.exists(self.db_path):
            try:
                with open(self.db_path, 'rb') as f:
                    self.face_database = pickle.load(f)
                print(f"[DB] Loaded {len(self.face_database['sections'])} sections")
                self.face_database['section_list'] = list(self.face_database['sections'].keys())
                
                if 'id_map' not in self.face_database:
                    self.face_database['id_map'] = {}
                    self._rebuild_id_map()
            except Exception as e:
                print(f"[DB ERROR] {e}")
                self.face_database = {
                    'sections': {},
                    'section_list': [],
                    'id_map': {}
                }
        else:
            print("[DB] No database found, creating new")
            self.face_database = {
                'sections': {},
                'section_list': [],
                'id_map': {}
            }
    
    def _rebuild_id_map(self):
        self.face_database['id_map'] = {}
        for section_name, section_data in self.face_database['sections'].items():
            for person_id, data in section_data.items():
                id_number = data.get('id_number')
                if id_number:
                    self.face_database['id_map'][id_number] = {
                        'section': section_name,
                        'person_id': person_id
                    }
    
    def save_database(self):
        try:
            with open(self.db_path, 'wb') as f:
                pickle.dump(self.face_database, f)
            return True
        except Exception as e:
            print(f"[DB ERROR] Save failed: {e}")
            return False
    
    def create_section(self, section_name):
        if section_name not in self.face_database['sections']:
            self.face_database['sections'][section_name] = {}
            self.face_database['section_list'] = list(self.face_database['sections'].keys())
            self.save_database()
            return {'success': True, 'message': f'Section "{section_name}" created successfully'}
        else:
            return {'success': False, 'message': f'Section "{section_name}" already exists'}
    
    def get_all_sections(self):
        sections = []
        for section_name in self.face_database['section_list']:
            section_data = self.face_database['sections'][section_name]
            sections.append({
                'name': section_name,
                'person_count': len(section_data),
                'total_samples': sum(len(data['embeddings']) for data in section_data.values())
            })
        return sections
    
    def detect_faces(self, frame, camera_slot='single', ai_input_max_side=None):
        """Detect faces. In fast_mode this uses MediaPipe for quick bbox detection and defers
        embedding extraction until needed (throttled by detection_interval)."""
        self._frame_counter_for_fast += 1
        h, w = frame.shape[:2]

        if self.fast_mode and self._mp_face_detector is not None:
            # Resize for faster detection while keeping aspect
            scale = max(1, min(w / self.detection_resize, h / self.detection_resize))
            small_w = int(w / scale)
            small_h = int(h / scale)
            small = cv2.resize(frame, (small_w, small_h))
            rgb_small = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)

            mp_results = self._mp_face_detector.process(rgb_small)
            results = []
            if mp_results.detections:
                for det in mp_results.detections:
                    # MediaPipe gives relative bbox
                    bboxC = det.location_data.relative_bounding_box
                    x1 = int(bboxC.xmin * small_w)
                    y1 = int(bboxC.ymin * small_h)
                    bw = int(bboxC.width * small_w)
                    bh = int(bboxC.height * small_h)

                    # Scale back to original frame
                    x1o = int(x1 * scale)
                    y1o = int(y1 * scale)
                    x2o = int((x1 + bw) * scale)
                    y2o = int((y1 + bh) * scale)

                    # clamp
                    x1o, y1o = max(0, x1o), max(0, y1o)
                    x2o, y2o = min(w - 1, x2o), min(h - 1, y2o)

                    score = None
                    try:
                        score = float(det.score[0])
                    except Exception:
                        score = 0.0

                    # Do not compute embedding here; do lazy extraction when recognition needed
                    results.append({
                        'bbox': np.array([x1o, y1o, x2o, y2o]),
                        'landmarks': None,
                        'embedding': None,
                        'det_score': score
                    })

            self._log(f"[FACE DETECT - FAST] Found {len(results)} face(s)")
            return results

        # Fallback: full insightface detection + embeddings with AI-only downscale.
        ai_frame, scale_x, scale_y = self._build_ai_input_frame(
            frame,
            camera_slot=camera_slot,
            ai_input_max_side=ai_input_max_side
        )
        self._log(f"[FACE DETECT] Processing frame {frame.shape} -> AI input {ai_frame.shape} (slot={camera_slot})")
        rgb_frame = cv2.cvtColor(ai_frame, cv2.COLOR_BGR2RGB)
        faces = self.app.get(rgb_frame)

        results = []
        for face in faces:
            bbox_small = face.bbox.astype(int)
            x1, y1, x2, y2 = bbox_small
            bbox = np.array([
                int(round(x1 * scale_x)),
                int(round(y1 * scale_y)),
                int(round(x2 * scale_x)),
                int(round(y2 * scale_y))
            ])

            # Clamp to original frame bounds.
            bbox[0] = max(0, min(w - 1, bbox[0]))
            bbox[1] = max(0, min(h - 1, bbox[1]))
            bbox[2] = max(0, min(w - 1, bbox[2]))
            bbox[3] = max(0, min(h - 1, bbox[3]))

            landmarks = face.kps
            if landmarks is not None:
                landmarks = np.array(landmarks, dtype=np.float32)
                landmarks[:, 0] *= scale_x
                landmarks[:, 1] *= scale_y
            embedding = face.normed_embedding
            detection_score = face.det_score

            if detection_score > 0.45:
                results.append({
                    'bbox': bbox,
                    'landmarks': landmarks,
                    'embedding': embedding,
                    'det_score': detection_score
                })

        self._log(f"[FACE DETECT] Found {len(results)} face(s)")
        return results
    
    def _calculate_personal_zone(self, face_bbox, frame_shape):
        frame_h, frame_w = frame_shape[:2]
        face_x1, face_y1, face_x2, face_y2 = face_bbox
        face_width = face_x2 - face_x1
        face_height = face_y2 - face_y1
        
        # Distance-adaptive zone (matches frontend visualization)
        # Smaller faces = farther away = larger zone multiplier
        normal_face_width = 150  # Typical face width at normal distance
        distance_factor = max(1.0, min(2.5, normal_face_width / face_width))
        
        # Apply distance-adaptive multipliers (same as frontend)
        height_multiplier = 3.5 * distance_factor  # Ranges from 3.5x to 8.75x
        width_multiplier = 1.5 * distance_factor   # Ranges from 1.5x to 3.75x
        
        zone_top = max(0, face_y1 - face_height * height_multiplier)
        zone_bottom = face_y1 + face_height * 0.5
        zone_left = max(0, face_x1 - face_width * width_multiplier)
        zone_right = min(frame_w, face_x2 + face_width * width_multiplier)
        
        self._log(f"[ZONE] Face: {face_bbox}, Distance: {distance_factor:.2f}x, Zone: [{zone_left}, {zone_top}, {zone_right}, {zone_bottom}]")
        return [int(zone_left), int(zone_top), int(zone_right), int(zone_bottom)]
    
    def detect_hands_and_check_modal(self, frame, faces, session_id, camera_slot='single', modal_session_id=None, frame_ts=None):
        """Camera-aware first-raiser arbitration across a shared modal session."""
        if not self.hand_detection_enabled or not session_id:
            return None

        effective_modal_session = modal_session_id or session_id
        wall_now = time.time()
        try:
            event_ts = float(frame_ts) if frame_ts is not None else wall_now
        except (TypeError, ValueError):
            event_ts = wall_now

        # If modal was just closed, apply a short suppression window to avoid immediate retrigger.
        last_close = self.modal_close_times.get(effective_modal_session)
        if last_close and (wall_now - last_close) < 1.0:
            return None

        # If a modal is already active for this shared session, keep returning it.
        active_modal = self.active_modals.get(effective_modal_session)
        if active_modal:
            active_copy = dict(active_modal)
            active_copy['modal_active'] = True
            return active_copy

        state = self.hand_raise_state.setdefault(effective_modal_session, {'seen': {}, 'active': {}})
        seen = state.setdefault('seen', {})
        active = state.setdefault('active', {})

        hand_landmarks = self.hand_detector.detect_hands(frame)
        seen_this_frame = set()

        if hand_landmarks:
            for face_idx, face in enumerate(faces):
                track_id = face.get('track_id')
                if not track_id:
                    bbox = face.get('bbox', [0, 0, 100, 100])
                    track_id = f"track_{bbox[0]}_{bbox[1]}_{face_idx}"

                face_bbox = face.get('bbox', [0, 0, 100, 100])
                personal_zone = self._calculate_personal_zone(face_bbox, frame.shape)

                for hand_idx, hand in enumerate(hand_landmarks):
                    if len(hand) == 0:
                        continue

                    wrist = hand[0]
                    wrist_x, wrist_y = wrist
                    zone_left, zone_top, zone_right, zone_bottom = personal_zone
                    in_zone = (
                        wrist_x >= zone_left and wrist_x <= zone_right and
                        wrist_y >= zone_top and wrist_y <= zone_bottom
                    )

                    if not in_zone:
                        continue

                    # Keep the existing permissive palm behavior for compatibility.
                    if not self.hand_detector.is_open_palm_simple(hand):
                        continue

                    modal_key = f"{camera_slot}:{track_id}"
                    prev_first_seen = seen.get(modal_key)
                    if prev_first_seen is None or event_ts < prev_first_seen:
                        seen[modal_key] = event_ts

                    first_raised_at = seen[modal_key]
                    prev_meta = active.get(modal_key, {})
                    prev_first_raised = prev_meta.get('first_raised_at')
                    if prev_first_raised is not None:
                        first_raised_at = min(float(prev_first_raised), float(first_raised_at))

                    face_center_x = (face_bbox[0] + face_bbox[2]) / 2
                    hand_side = 'right' if wrist_x > face_center_x else 'left'

                    active[modal_key] = {
                        'modal_active': True,
                        'track_id': track_id,
                        'modal_key': modal_key,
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
                        'hand_side': hand_side,
                        'hand_position': 'open_palm',
                        'zone_coordinates': personal_zone,
                        'face_bbox': face_bbox,
                        'hand_index': hand_idx,
                        'last_seen_wall': wall_now
                    }
                    seen_this_frame.add(modal_key)

        # Expire stale active raisers that have not been seen recently.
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
                float(item.get('first_raised_at') or item.get('first_seen_ts') or item.get('frame_ts') or item.get('timestamp') or 0.0),
                _camera_rank(item.get('camera_slot')),
                str(item.get('track_id') or ''),
                str(item.get('modal_key') or '')
            )
        )

        winner = dict(candidates[0])
        winner['modal_active'] = True
        active[winner['modal_key']] = winner
        self.active_modals[effective_modal_session] = winner
        return dict(winner)
    
    def close_modal(self, session_id, track_id):
        if (session_id in self.active_modals and
            self.active_modals[session_id].get('track_id') == track_id):
            del self.active_modals[session_id]
            self.hand_raise_state.pop(session_id, None)
            self.modal_close_times[session_id] = time.time()
            return {'success': True, 'message': 'Modal closed'}
        return {'success': False, 'message': 'No active modal found for this track'}

    def _extract_embedding_from_crop(self, frame, bbox, pad_ratio=0.22):
        """Extract a face embedding from a padded bbox crop with robust fallbacks."""
        if frame is None or bbox is None:
            return None

        try:
            if isinstance(bbox, np.ndarray):
                x1, y1, x2, y2 = bbox.astype(int)
            else:
                x1, y1, x2, y2 = map(int, bbox)
        except Exception:
            return None

        h, w = frame.shape[:2]
        bw = max(1, x2 - x1)
        bh = max(1, y2 - y1)
        pad_x = int(round(bw * float(pad_ratio)))
        pad_y = int(round(bh * float(pad_ratio)))

        x1 = max(0, x1 - pad_x)
        y1 = max(0, y1 - pad_y)
        x2 = min(w - 1, x2 + pad_x)
        y2 = min(h - 1, y2 + pad_y)

        if x2 - x1 <= 12 or y2 - y1 <= 12:
            return None

        crop_bgr = frame[y1:y2, x1:x2]
        if crop_bgr is None or crop_bgr.size == 0:
            return None

        candidate_inputs = []
        try:
            candidate_inputs.append(cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB))
        except Exception:
            pass
        candidate_inputs.append(crop_bgr)

        best_emb = None
        best_score = -1.0
        for img in candidate_inputs:
            try:
                dets = self.app.get(img)
            except Exception:
                dets = None

            if not dets:
                continue

            for det in dets:
                emb = getattr(det, 'normed_embedding', None)
                if emb is None:
                    continue
                score = float(getattr(det, 'det_score', 0.0) or 0.0)
                if score > best_score:
                    best_score = score
                    best_emb = emb

        return best_emb

    def _extract_embedding_from_full_frame_near_bbox(self, frame, target_bbox, camera_slot='single', ai_input_max_side=None):
        """Fallback embedding extraction from the full frame; picks detection nearest to target bbox."""
        if frame is None or target_bbox is None:
            return None

        try:
            if isinstance(target_bbox, np.ndarray):
                tx1, ty1, tx2, ty2 = target_bbox.astype(float)
            else:
                tx1, ty1, tx2, ty2 = [float(v) for v in target_bbox]
        except Exception:
            return None

        tcx = (tx1 + tx2) * 0.5
        tcy = (ty1 + ty2) * 0.5

        ai_frame, scale_x, scale_y = self._build_ai_input_frame(
            frame,
            camera_slot=camera_slot,
            ai_input_max_side=ai_input_max_side
        )
        if ai_frame is None:
            return None

        try:
            rgb_frame = cv2.cvtColor(ai_frame, cv2.COLOR_BGR2RGB)
            dets = self.app.get(rgb_frame)
        except Exception:
            return None

        if not dets:
            return None

        best_emb = None
        best_score = float('inf')
        for det in dets:
            emb = getattr(det, 'normed_embedding', None)
            bbox_small = getattr(det, 'bbox', None)
            if emb is None or bbox_small is None:
                continue

            try:
                x1, y1, x2, y2 = np.array(bbox_small, dtype=np.float32)
                cx = ((x1 + x2) * 0.5) * scale_x
                cy = ((y1 + y2) * 0.5) * scale_y
                distance = float(np.hypot(cx - tcx, cy - tcy))
            except Exception:
                continue

            if distance < best_score:
                best_score = distance
                best_emb = emb

        return best_emb
    
    def recognize_faces_with_tracking(self, frame, section_name=None, session_id=None, camera_slot='single', modal_session_id=None, frame_ts=None, ai_input_max_side=None):
        self._log(f"\n[RECOGNITION] Starting recognition, session: {session_id}")
        
        # Ensure we have a session_id for tracking
        if not session_id:
            session_id = f"session_{int(time.time())}_{hash(frame.tobytes()) % 10000}"
            self._log(f"[TRACKING] Generated session_id: {session_id}")
        
        if session_id not in self.session_tracking:
            self.session_tracking[session_id] = {
                'tracker': FaceTracker(max_disappeared=90, iou_threshold=0.4, max_distance=0.5),
                'last_cleanup': time.time(),
                'recognized_tracks': {},
                'unknown_tracks': {},
                'frame_counter': 0  # Add frame counter for better ID generation
            }
            self._log(f"[TRACKING] Created new tracker for session {session_id}")
        
        tracker_data = self.session_tracking[session_id]
        tracker = tracker_data['tracker']
        recognized_tracks = tracker_data['recognized_tracks']
        unknown_tracks = tracker_data['unknown_tracks']
        tracker_data['frame_counter'] += 1
        current_frame_idx = tracker_data['frame_counter']
        
        # Detect faces
        faces = self.detect_faces(frame, camera_slot=camera_slot, ai_input_max_side=ai_input_max_side)
        
        if not faces:
            self._log("[RECOGNITION] No faces detected")

            # Keep tracker alive during temporary missed detections (e.g., head turn/partial occlusion)
            # so overlay can continue following the last known track positions.
            active_tracks = tracker.update([])
            active_track_ids = {t.get('track_id') for t in active_tracks}

            # Remove stale cache entries for tracks that no longer exist.
            recognized_tracks_keys = list(recognized_tracks.keys())
            for cached_track_id in recognized_tracks_keys:
                if cached_track_id not in active_track_ids:
                    recognized_tracks.pop(cached_track_id, None)

            unknown_tracks_keys = list(unknown_tracks.keys())
            for unknown_track_id in unknown_tracks_keys:
                if unknown_track_id not in active_track_ids:
                    unknown_tracks.pop(unknown_track_id, None)

            results = []
            cached_count = 0
            for track in active_tracks:
                track_id = track.get('track_id')
                cached_identity = recognized_tracks.get(track_id, {})

                track_name = cached_identity.get('name') or track.get('name') or 'Unknown'
                track_id_number = cached_identity.get('id_number') or track.get('id_number') or 'N/A'
                track_section = cached_identity.get('section') or track.get('section') or 'Unknown'
                track_confidence = float(
                    cached_identity.get('confidence', track.get('confidence', 0.0))
                )

                if track_name != 'Unknown':
                    cached_count += 1

                bbox = track.get('bbox', [0, 0, 0, 0])
                results.append({
                    'bbox': bbox.tolist() if isinstance(bbox, np.ndarray) else bbox,
                    'landmarks': [],
                    'name': track_name,
                    'id_number': track_id_number,
                    'section': track_section,
                    'confidence': track_confidence,
                    'det_score': 0.0,
                    'tracked': True,
                    'track_id': track_id,
                    'needs_recognition': False,
                    'retry_in_frames': 0,
                    'recognized': (track_name != 'Unknown')
                })

            optimization_stats = {
                'total_faces': 0,
                'recognized_count': 0,
                'cached_count': cached_count,
                'optimization_rate': 100
            }

            modal_info = None
            if self.hand_detection_enabled and session_id:
                modal_info = self.detect_hands_and_check_modal(
                    frame,
                    results,
                    session_id,
                    camera_slot=camera_slot,
                    modal_session_id=modal_session_id,
                    frame_ts=frame_ts
                )
            return results, optimization_stats, modal_info
        
        # Prepare detections with better track ID assignment
        detections = []
        face_embeddings = []
        for idx, face in enumerate(faces):
            detection = {
                'bbox': face['bbox'],
                'emb': face['embedding'],
                'det_score': face['det_score'],
                'frame_idx': tracker_data['frame_counter'],  # Add frame index
                'face_idx': idx  # Add face index in current frame
            }
            detections.append(detection)
            face_embeddings.append(face['embedding'])
        
        # Update tracker with all detections; tracker writes track_id directly to each detection.
        tracker.update(detections)

        face_track_map = {i: det.get('track_id') for i, det in enumerate(detections)}

        # Get updated active tracks
        active_tracks = tracker.get_active_tracks()
        self._log(f"[TRACKING] Active tracks: {len(active_tracks)}")
        
        optimization_stats = {
            'total_faces': len(faces),
            'recognized_count': 0,
            'cached_count': 0,
            'optimization_rate': 0
        }
        
        results = []
        faces_needing_recognition = []

        def _bbox_center_and_diag(bbox):
            if isinstance(bbox, np.ndarray):
                x1, y1, x2, y2 = bbox.astype(float)
            else:
                x1, y1, x2, y2 = [float(v) for v in bbox]
            cx = (x1 + x2) * 0.5
            cy = (y1 + y2) * 0.5
            diag = max(1.0, np.hypot(x2 - x1, y2 - y1))
            return cx, cy, diag

        def _find_identity_transfer_candidate(current_track_id, current_bbox):
            """Find a nearby recognized track whose identity can be reused for a new track id."""
            if current_track_id is None:
                return None

            cur_cx, cur_cy, cur_diag = _bbox_center_and_diag(current_bbox)
            best = None
            best_score = -1e9

            for candidate_id, candidate_track in tracker.tracks.items():
                if candidate_id == current_track_id:
                    continue
                if not candidate_track.get('recognized'):
                    continue

                cand_name = candidate_track.get('name')
                if not cand_name or cand_name == 'Unknown':
                    continue

                candidate_bbox = candidate_track.get('bbox')
                if candidate_bbox is None:
                    continue
                if isinstance(candidate_bbox, np.ndarray) and candidate_bbox.size < 4:
                    continue
                if not isinstance(candidate_bbox, np.ndarray) and len(candidate_bbox) < 4:
                    continue

                iou = FaceTracker.iou(candidate_bbox, current_bbox)
                cand_cx, cand_cy, cand_diag = _bbox_center_and_diag(candidate_bbox)
                center_distance = np.hypot(cur_cx - cand_cx, cur_cy - cand_cy)
                norm_distance = center_distance / max(cur_diag, cand_diag, 1.0)

                disappeared_frames = int(tracker.disappeared.get(candidate_id, 0) or 0)

                # Prefer overlap/proximity and recently active recognized tracks.
                score = (iou * 1.8) - (norm_distance * 0.75) - (disappeared_frames * 0.03)

                if (iou >= 0.10 or norm_distance <= 0.95) and score > best_score:
                    best_score = score
                    best = candidate_track

            return best
        
        for i, face in enumerate(faces):
            track_id = face_track_map[i]
            is_tracked = track_id is not None
            matched_track = None
            retry_in_frames = 0
            
            # Check if we have cached recognition for this track
            if track_id in recognized_tracks:
                matched_track = recognized_tracks[track_id]
                optimization_stats['cached_count'] += 1
                self._log(f"[TRACKING] Using cached recognition for track {track_id}")
            elif track_id is not None:
                # Fallback to tracker state so recognition stays decoupled from temporary cache misses.
                live_track = tracker.tracks.get(track_id)
                if live_track and live_track.get('recognized') and live_track.get('name') not in (None, '', 'Unknown'):
                    matched_track = {
                        'name': live_track.get('name', 'Unknown'),
                        'id_number': live_track.get('id_number', 'N/A'),
                        'section': live_track.get('section', 'Unknown'),
                        'confidence': float(live_track.get('confidence', 0.0)),
                    }
                    recognized_tracks[track_id] = {
                        **matched_track,
                        'last_update': time.time()
                    }
                    optimization_stats['cached_count'] += 1
                    self._log(f"[TRACKING] Using tracker-recognized state for track {track_id}")

            if matched_track is None and track_id is not None:
                transferred_track = _find_identity_transfer_candidate(track_id, face['bbox'])
                if transferred_track is not None:
                    matched_track = {
                        'name': transferred_track.get('name', 'Unknown'),
                        'id_number': transferred_track.get('id_number', 'N/A'),
                        'section': transferred_track.get('section', 'Unknown'),
                        'confidence': float(transferred_track.get('confidence', 0.0)),
                    }
                    recognized_tracks[track_id] = {
                        **matched_track,
                        'last_update': time.time()
                    }
                    optimization_stats['cached_count'] += 1
                    self._log(f"[TRACKING] Transferred identity to new track {track_id}: {matched_track.get('name')}")
            
            if matched_track:
                name = matched_track['name']
                id_number = matched_track.get('id_number', 'N/A')
                section = matched_track['section']
                confidence = matched_track['confidence']
                needs_recognition = False
                if track_id:
                    unknown_tracks.pop(track_id, None)
                
                if track_id:
                    tracker.update_track_recognition(track_id, {
                        'name': name,
                        'id_number': id_number,
                        'section': section,
                        'confidence': confidence
                    })
            else:
                needs_recognition = False
                name = "Unknown"
                id_number = "N/A"
                section = "Unknown"
                confidence = 0.0

                # Unknown faces stay tracked continuously, but recognition runs only when retry is due.
                should_retry_recognition = True
                if track_id is not None:
                    last_unknown_frame = unknown_tracks.get(track_id)
                    if isinstance(last_unknown_frame, int):
                        elapsed = current_frame_idx - last_unknown_frame
                        if elapsed < self.unknown_retry_interval_frames:
                            should_retry_recognition = False
                            retry_in_frames = self.unknown_retry_interval_frames - elapsed

                if should_retry_recognition:
                    needs_recognition = True
                    faces_needing_recognition.append({
                        'index': i,
                        'face': face,
                        'embedding': face_embeddings[i],
                        'track_id': track_id
                    })
            
            # If no track ID was assigned but face is being tracked, generate one
            if not track_id and is_tracked:
                # Generate a track ID based on face position and frame counter
                bbox = face['bbox']
                track_id = f"track_{bbox[0]}_{bbox[1]}_{tracker_data['frame_counter']}_{i}"
                self._log(f"[TRACKING] Generated new track_id: {track_id}")
            
            results.append({
                'bbox': face['bbox'].tolist() if isinstance(face['bbox'], np.ndarray) else face['bbox'],
                'landmarks': face['landmarks'].tolist() if isinstance(face['landmarks'], np.ndarray) else face['landmarks'],
                'name': name,
                'id_number': id_number,
                'section': section,
                'confidence': confidence,
                'det_score': float(face['det_score']),
                'tracked': is_tracked,
                'track_id': track_id,  # Ensure track_id is always included
                'needs_recognition': needs_recognition,
                'retry_in_frames': int(retry_in_frames),
                'recognized': (name != "Unknown")
            })
        
        # Perform recognition for new faces (lazy embedding extraction when fast_mode)
        recognitions_this_frame = 0
        for face_data in faces_needing_recognition:
            i = face_data['index']
            embedding = face_data['embedding']
            track_id = face_data['track_id']

            # Cap new recognitions per frame to keep latency predictable in crowded scenes.
            if recognitions_this_frame >= self.max_new_recognitions_per_frame:
                continue

            # If we're in fast mode and embedding is missing, extract embedding from cropped face
            if embedding is None and self.fast_mode:
                face_item = face_data.get('face') or {}
                embedding = self._extract_embedding_from_crop(frame, face_item.get('bbox'))

                # Secondary fallback: detect from full frame and pick nearest face embedding.
                if embedding is None:
                    embedding = self._extract_embedding_from_full_frame_near_bbox(
                        frame,
                        face_item.get('bbox'),
                        camera_slot=camera_slot,
                        ai_input_max_side=ai_input_max_side
                    )

                # Reuse track embedding when available to avoid unnecessary unknown loops.
                if embedding is None and track_id is not None:
                    live_track = tracker.tracks.get(track_id) if tracker is not None else None
                    if live_track is not None:
                        embedding = live_track.get('emb')

            result = self._recognize_single_face(embedding, section_name)
            optimization_stats['recognized_count'] += 1
            recognitions_this_frame += 1

            # Update the result
            results[i]['name'] = result['name']
            results[i]['id_number'] = result.get('id_number', 'N/A')
            results[i]['section'] = result['section']
            results[i]['confidence'] = result['confidence']
            results[i]['recognized'] = (result['name'] != "Unknown")
            results[i]['needs_recognition'] = False

            # If no track_id, generate one now
            if not results[i]['track_id']:
                bbox = results[i]['bbox']
                results[i]['track_id'] = f"track_{bbox[0]}_{bbox[1]}_{tracker_data['frame_counter']}_{i}"

            # Cache the recognition if we have a track_id
            if results[i]['track_id'] and result['name'] != "Unknown":
                recognized_tracks[results[i]['track_id']] = {
                    'name': result['name'],
                    'id_number': result.get('id_number', 'N/A'),
                    'section': result['section'],
                    'confidence': result['confidence'],
                    'last_update': time.time()
                }
                unknown_tracks.pop(results[i]['track_id'], None)
            elif results[i]['track_id']:
                unknown_tracks[results[i]['track_id']] = current_frame_idx

                # Update tracker if we have the track
                if results[i]['track_id'] in [t['track_id'] for t in active_tracks]:
                    tracker.update_track_recognition(results[i]['track_id'], result)
        
        # Calculate optimization
        if optimization_stats['total_faces'] > 0:
            total_processed = optimization_stats['recognized_count'] + optimization_stats['cached_count']
            optimization_stats['optimization_rate'] = round(
                ((optimization_stats['total_faces'] - optimization_stats['recognized_count']) / 
                 optimization_stats['total_faces']) * 100, 1
            )
        
        self._log(f"[RECOGNITION] Results: {len(results)} faces, {optimization_stats['recognized_count']} recognized")
        self._log(f"[TRACKING] Track IDs: {[r.get('track_id') for r in results]}")
        
        # CHECK FOR MODAL - IMPORTANT!
        modal_info = None
        if self.hand_detection_enabled and session_id:
            self._log("[RECOGNITION] Checking for open palm modal...")
            modal_info = self.detect_hands_and_check_modal(
                frame,
                results,
                session_id,
                camera_slot=camera_slot,
                modal_session_id=modal_session_id,
                frame_ts=frame_ts
            )
            
            if modal_info:
                self._log(f"[RECOGNITION] Modal triggered! Adding to face {modal_info.get('track_id')}")
                for result in results:
                    if result.get('track_id') == modal_info.get('track_id'):
                        result['modal_info'] = modal_info
                        self._log(f"[RECOGNITION] Added modal info to face: {result.get('name')}")
                        break
            else:
                self._log("[RECOGNITION] No modal triggered")
        
        if results:
            results[0]['optimization_stats'] = optimization_stats
        
        return results, optimization_stats, modal_info
    
    def _recognize_single_face(self, embedding, section_name=None):
        # Fast-mode crop extraction can fail on blurred/partial faces.
        # Treat missing/invalid embeddings as Unknown instead of raising.
        if embedding is None:
            return {
                'name': 'Unknown',
                'id_number': 'N/A',
                'section': 'Unknown',
                'confidence': 0.0,
                'matched_id': None
            }

        try:
            emb_arr = np.asarray(embedding, dtype=np.float32)
        except Exception:
            emb_arr = None

        if emb_arr is None or emb_arr.size == 0:
            return {
                'name': 'Unknown',
                'id_number': 'N/A',
                'section': 'Unknown',
                'confidence': 0.0,
                'matched_id': None
            }

        emb_norm = float(np.linalg.norm(emb_arr))
        if emb_norm <= 1e-8:
            return {
                'name': 'Unknown',
                'id_number': 'N/A',
                'section': 'Unknown',
                'confidence': 0.0,
                'matched_id': None
            }

        best_match = None
        best_similarity = -1
        second_best_similarity = -1
        best_name = "Unknown"
        best_id_number = "N/A"
        best_section = None
        
        sections_to_search = []
        if section_name:
            if section_name in self.face_database['sections']:
                sections_to_search = [(section_name, self.face_database['sections'][section_name])]
        else:
            sections_to_search = [(name, self.face_database['sections'][name]) 
                                 for name in self.face_database['section_list']]
        
        for sec_name, section_data in sections_to_search:
            for person_id, data in section_data.items():
                avg_embedding = data.get('avg_embedding')
                if avg_embedding is not None:
                    avg_arr = np.asarray(avg_embedding, dtype=np.float32)
                    avg_norm = float(np.linalg.norm(avg_arr))
                    if avg_norm <= 1e-8:
                        continue

                    similarity = np.dot(emb_arr, avg_arr) / (emb_norm * avg_norm)

                    if similarity > best_similarity:
                        second_best_similarity = best_similarity
                        best_similarity = similarity
                        best_match = person_id
                        best_name = data['name']
                        best_id_number = data.get('id_number', 'N/A')
                        best_section = sec_name
                    elif similarity > second_best_similarity:
                        second_best_similarity = similarity

        margin = best_similarity - second_best_similarity
        if best_similarity < self.recognition_threshold or (
            second_best_similarity > 0 and margin < self.recognition_margin_threshold
        ):
            best_match = None
            best_name = "Unknown"
            best_id_number = "N/A"
            best_section = None
            best_similarity = 0.0
        
        self._log(f"[RECOG SINGLE] Result: {best_name} ({best_similarity:.3f})")
        return {
            'name': best_name,
            'id_number': best_id_number,
            'section': best_section if best_section else 'Unknown',
            'confidence': float(best_similarity) if best_similarity > 0 else 0.0,
            'matched_id': best_match
        }
    
    def validate_id_number(self, id_number, for_registration=True):
        if not id_number or not id_number.strip():
            return False, "ID number is required"
        
        id_number = id_number.strip()
        
        if not re.match(r'^[A-Za-z0-9\-_]{3,20}$', id_number):
            return False, "ID number must be 3-20 alphanumeric characters (dash and underscore allowed)"
        
        if for_registration and id_number in self.face_database['id_map']:
            section = self.face_database['id_map'][id_number]['section']
            return False, f"ID number '{id_number}' already exists in section '{section}'"
        
        return True, "ID number is valid"
    
    def start_registration(self, session_id, person_name, id_number, section_name, samples_per_angle=5):
        try:
            samples_per_angle = int(samples_per_angle)
        except (TypeError, ValueError):
            return {'success': False, 'message': 'Samples per angle must be a valid number'}

        if samples_per_angle < 15 or samples_per_angle > 50:
            return {'success': False, 'message': 'Samples per angle must be between 15 and 50'}

        is_valid, message = self.validate_id_number(id_number)
        if not is_valid:
            return {'success': False, 'message': message}
        
        if section_name not in self.face_database['sections']:
            self.create_section(section_name)
        
        person_id = f"person_{id_number}"
        
        self.active_registrations[session_id] = {
            'person_id': person_id,
            'person_name': person_name,
            'id_number': id_number,
            'section_name': section_name,
            'angles': {'front': [], 'left': [], 'right': []},
            'current_angle': 'front',
            'samples_collected': 0,
            'angle_samples': 0,
            'samples_per_angle': samples_per_angle,
            'max_total_samples': samples_per_angle * 3,
            'start_time': datetime.now()
        }
        
        return {
            'success': True,
            'message': f"Started registration for {person_name} (ID: {id_number}) in section '{section_name}'",
            'session_id': session_id,
            'person_name': person_name,
            'id_number': id_number,
            'section_name': section_name,
            'current_angle': 'front'
        }
    
    def process_registration_frame(self, session_id, frame):
        if session_id not in self.active_registrations:
            return {'success': False, 'message': 'No active registration found'}
        
        registration = self.active_registrations[session_id]
        
        faces = self.detect_faces(frame)
        if not faces:
            return {'success': False, 'message': 'No face detected'}
        
        face = max(faces, key=lambda f: (f['bbox'][2] - f['bbox'][0]) * (f['bbox'][3] - f['bbox'][1]))
        
        embedding = face.get('embedding')

        # If in fast_mode and embedding missing, extract embedding from the cropped face
        if embedding is None and self.fast_mode:
            try:
                bbox = face.get('bbox')
                if isinstance(bbox, np.ndarray):
                    x1, y1, x2, y2 = bbox.astype(int)
                else:
                    x1, y1, x2, y2 = map(int, bbox)

                x1 = max(0, x1); y1 = max(0, y1)
                x2 = min(frame.shape[1] - 1, x2); y2 = min(frame.shape[0] - 1, y2)

                if x2 - x1 > 10 and y2 - y1 > 10:
                    crop = frame[y1:y2, x1:x2]
                    rgb_crop = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
                    try:
                        dets = self.app.get(rgb_crop)
                        if dets and len(dets) > 0:
                            embedding = dets[0].normed_embedding
                    except Exception:
                        embedding = None
            except Exception:
                embedding = None
        current_angle = registration['current_angle']
        
        registration['angles'][current_angle].append(embedding)
        registration['angle_samples'] += 1
        registration['samples_collected'] += 1
        
        response = {
            'success': True,
            'current_angle': current_angle,
            'angle_samples': registration['angle_samples'],
            'samples_collected': registration['samples_collected'],
            'total_samples': registration['max_total_samples'],
            'section_name': registration['section_name'],
            'person_name': registration['person_name'],
            'id_number': registration['id_number'],
            'bbox': face['bbox'].tolist() if isinstance(face['bbox'], np.ndarray) else face['bbox'],
            'landmarks': face['landmarks'].tolist() if isinstance(face['landmarks'], np.ndarray) else face['landmarks']
        }
        
        if registration['angle_samples'] >= registration['samples_per_angle']:
            response['angle_complete'] = True
        else:
            response['angle_complete'] = False
        
        return response
    
    def next_registration_angle(self, session_id):
        if session_id not in self.active_registrations:
            return {'success': False, 'message': 'No active registration found'}
        
        registration = self.active_registrations[session_id]
        angles = ['front', 'left', 'right']
        current_idx = angles.index(registration['current_angle'])
        
        if current_idx < len(angles) - 1:
            next_angle = angles[current_idx + 1]
            registration['current_angle'] = next_angle
            registration['angle_samples'] = 0
            
            return {
                'success': True,
                'message': f'Moved to {next_angle} view',
                'current_angle': next_angle
            }
        else:
            return {
                'success': False,
                'message': 'All angles complete! Finish registration.',
                'all_complete': True
            }
    
    def finish_registration(self, session_id):
        if session_id not in self.active_registrations:
            return {'success': False, 'message': 'No active registration found'}
        
        registration = self.active_registrations[session_id]
        section_name = registration['section_name']
        id_number = registration['id_number']
        
        all_embeddings = []
        for angle in ['front', 'left', 'right']:
            all_embeddings.extend(registration['angles'][angle])
        
        if len(all_embeddings) == 0:
            del self.active_registrations[session_id]
            return {'success': False, 'message': 'No samples collected'}
        
        avg_embedding = np.mean(all_embeddings, axis=0)
        avg_embedding = avg_embedding / np.linalg.norm(avg_embedding)
        
        if section_name not in self.face_database['sections']:
            self.face_database['sections'][section_name] = {}
        
        person_id = f"person_{id_number}"
        self.face_database['sections'][section_name][person_id] = {
            'name': registration['person_name'],
            'id_number': id_number,
            'embeddings': all_embeddings,
            'avg_embedding': avg_embedding,
            'metadata': {
                'registration_date': datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                'section': section_name,
                'samples_per_angle': registration['samples_per_angle'],
                'total_samples': len(all_embeddings),
                'angles_collected': {angle: len(embeds) for angle, embeds in registration['angles'].items()}
            }
        }
        
        self.face_database['id_map'][id_number] = {
            'section': section_name,
            'person_id': person_id
        }
        
        self.face_database['section_list'] = list(self.face_database['sections'].keys())
        self.save_database()
        
        person_name = registration['person_name']
        del self.active_registrations[session_id]
        
        return {
            'success': True,
            'message': f'Registration complete for {person_name} (ID: {id_number}) in section "{section_name}"',
            'person_id': person_id,
            'person_name': person_name,
            'id_number': id_number,
            'section_name': section_name,
            'total_samples': len(all_embeddings)
        }
    
    def cancel_registration(self, session_id):
        if session_id in self.active_registrations:
            person_name = self.active_registrations[session_id]['person_name']
            id_number = self.active_registrations[session_id]['id_number']
            section_name = self.active_registrations[session_id]['section_name']
            del self.active_registrations[session_id]
            return {'success': True, 'message': f'Registration cancelled for {person_name} (ID: {id_number}) in section "{section_name}"'}
        return {'success': False, 'message': 'No active registration found'}
    
    def get_database_stats(self):
        total_persons = 0
        total_samples = 0
        
        for section_name, section_data in self.face_database['sections'].items():
            total_persons += len(section_data)
            total_samples += sum(len(data['embeddings']) for data in section_data.values())
        
        sections = []
        for section_name in self.face_database['section_list']:
            section_data = self.face_database['sections'][section_name]
            section_persons = []
            
            for pid, data in section_data.items():
                section_persons.append({
                    'id': pid,
                    'name': data['name'],
                    'id_number': data.get('id_number', 'N/A'),
                    'total_samples': len(data['embeddings']),
                    'registration_date': data['metadata']['registration_date']
                })
            
            sections.append({
                'name': section_name,
                'person_count': len(section_data),
                'total_samples': sum(len(data['embeddings']) for data in section_data.values()),
                'persons': section_persons
            })
        
        return {
            'total_sections': len(self.face_database['sections']),
            'total_persons': total_persons,
            'total_samples': total_samples,
            'sections': sections
        }
    
    def get_section_persons(self, section_name):
        if section_name not in self.face_database['sections']:
            return []
        
        persons = []
        section_data = self.face_database['sections'][section_name]
        
        for pid, data in section_data.items():
            persons.append({
                'id': pid,
                'name': data['name'],
                'id_number': data.get('id_number', 'N/A'),
                'total_samples': len(data['embeddings']),
                'registration_date': data['metadata']['registration_date']
            })
        
        return persons
    
    def delete_section(self, section_name):
        if section_name in self.face_database['sections']:
            section_data = self.face_database['sections'][section_name]
            for person_id, data in section_data.items():
                id_number = data.get('id_number')
                if id_number and id_number in self.face_database['id_map']:
                    del self.face_database['id_map'][id_number]
            
            del self.face_database['sections'][section_name]
            self.face_database['section_list'] = list(self.face_database['sections'].keys())
            self.save_database()
            return {'success': True, 'message': f'Section "{section_name}" deleted successfully'}
        return {'success': False, 'message': f'Section "{section_name}" not found'}
    
    def clear_session_tracking(self, session_id):
        if session_id in self.session_tracking:
            del self.session_tracking[session_id]
            return {'success': True, 'message': f'Tracking cleared for session {session_id}'}
        return {'success': False, 'message': f'No tracking data for session {session_id}'}
    
    def check_id_availability(self, id_number):
        is_valid, message = self.validate_id_number(id_number)
        if not is_valid:
            return {'available': False, 'message': message}
        
        return {'available': True, 'message': f'ID number "{id_number}" is available'}