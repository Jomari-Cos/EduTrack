# YOLO Pose Detection Integration - Wrist Above Shoulder Modal

## Overview

The pose detection feature uses **YOLOv8-nano pose estimation** to detect when a person's wrist is above their shoulder and automatically triggers a modal dialog. This is useful for classroom scenarios where students can raise their hand to indicate they want to speak or ask a question.

## What It Does

### Wrist-Above-Shoulder Detection
- **Detects**: When a person's wrist is positioned higher than their shoulder (raised hand gesture)
- **Uses**: 17-point body keypoint detection from YOLO pose model
- **Triggers**: Modal dialog with student information
- **Works with**: Both single-camera and multi-camera setups

## Technical Details

### Model Specifications
- **Model**: `yolov8n-pose.pt` (YOLO Nano - lightweight, fast)
- **Keypoints Detected**: 17 body points per person
- **Key Indices Used**:
  - 5: Left Shoulder
  - 6: Right Shoulder
  - 9: Left Wrist
  - 10: Right Wrist

### How It Works

1. **Frame Processing**: Each video frame is processed by YOLO pose model
2. **Pose Detection**: Model detects people and their 17 keypoints
3. **Wrist Check**: System checks if wrist Y-coordinate < shoulder Y-coordinate (lower Y = higher on screen)
4. **Face Association**: Detected poses are matched to recognized faces in the same frame
5. **Modal Trigger**: If wrist is detected above shoulder, a modal is triggered with student info

## Integration with EduTrack

### Code Changes

#### 1. **PoseDetection Class** (face_system.py)
New class added to handle pose detection:
```python
class PoseDetection:
    def __init__(self, model_name='yolov8n-pose.pt')
    def detect_poses(self, frame)
    def check_wrist_above_shoulder(self, pose_dict, threshold=0.5)
```

#### 2. **FaceRecognitionSystem Enhancement**
- Added `pose_detector` initialization in `__init__`
- Integrated into `detect_hands_and_check_modal()` function
- Supports both hand-based and pose-based detection simultaneously

#### 3. **Modal Triggering**
When wrist is above shoulder:
- Modal status: `'modal_active': True`
- Detection type: `'detection_type': 'pose'`
- Hand position: `'hand_position': 'wrist_above_shoulder'`
- Detailed pose info: Includes wrist and shoulder positions

## Features

### Dual Detection Support
The system now supports **two types of hand raise detection**:

1. **Hand-based Detection** (existing)
   - Uses MediaPipe hand landmarks
   - Detects open palm gesture
   - More precise for hand tracking

2. **Pose-based Detection** (new)
   - Uses YOLO pose keypoints
   - Detects wrist above shoulder
   - Works from further distances
   - More reliable in crowded classrooms

### Intelligent Modal Management
- **First-raiser priority**: Tracks who raised hand first
- **Multi-camera support**: Handles both camera A and B
- **Temporal tracking**: Remembers pose state across frames (2.5 second timeout)
- **Cooldown suppression**: Prevents immediate re-triggering after modal close

## Configuration

### Enable/Disable
The pose detection is automatically initialized when `FaceRecognitionSystem` is created:
```python
self.pose_detection_enabled = self.pose_detector.pose_enabled
```

### Confidence Threshold
Default threshold for keypoint confidence: `0.5` (50%)
Adjust in `check_wrist_above_shoulder()` method if needed.

### Spatial Tolerance
Poses are matched to faces with a **2x expansion** of face bounding box for robustness.

## Usage

### In Your Application

The pose detection works automatically in the WebSocket `/ws/recognize` endpoint:

```python
# Pose detection is called automatically in detect_hands_and_check_modal()
modal_info = face_system.detect_hands_and_check_modal(
    frame,
    results,
    session_id,
    camera_slot=camera_slot,
    modal_session_id=modal_session_id,
    frame_ts=frame_ts
)

# modal_info will contain:
{
    'modal_active': True,
    'detection_type': 'pose',  # or 'hand'
    'track_id': 'person_123',
    'person_name': 'John Doe',
    'person_id_number': 'S12345',
    'hand_position': 'wrist_above_shoulder',
    'pose_result': {
        'left_raised': True,
        'right_raised': False,
        'left_wrist_pos': (x, y),
        'left_shoulder_pos': (x, y),
        # ...
    }
}
```

### Test Script

Run the included test script to verify pose detection:
```bash
python test_pose_detection.py
```

**Features**:
- Real-time webcam pose detection
- Visual feedback (circles on wrists/shoulders, connecting lines)
- Console output showing detection results
- Works without webcam (synthetic frame demo)

## Performance Considerations

### Speed
- **YOLO nano**: ~50-100 FPS on CPU (depending on resolution)
- Lightweight model suitable for real-time classroom use

### Resource Usage
- **Memory**: ~100-150 MB (compared to ~500 MB for full models)
- **CPU**: Optimized for CPU-based inference
- **Can run on**: CPU, GPU (if available), Edge devices

### Optimization Tips
1. Lower input resolution if running on limited hardware
2. Use frame skipping (detect every N frames if needed)
3. GPU acceleration available if CUDA is installed

## Troubleshooting

### Pose Detection Not Working
**Check**:
1. Ultralytics installed: `pip list | grep ultralytics`
2. Model file exists or can be downloaded: `yolov8n-pose.pt`
3. Frame quality (poor lighting, occlusion)

### Modal Not Triggering
**Check**:
1. `self.pose_detection_enabled` is `True`
2. Wrist is clearly above shoulder (Y-coordinate difference)
3. Person is within reasonable distance from camera
4. Confidence threshold check (0.5 by default)

### False Positives
**Adjust**:
1. Increase confidence threshold in `check_wrist_above_shoulder()`
2. Add duration requirement (must be raised for X frames)
3. Filter by face confidence score

## Future Enhancements

Possible improvements:
1. **Gesture recognition**: Identify specific hand gestures
2. **Attention detection**: Monitor student focus/engagement
3. **Movement analysis**: Detect disruptive behavior
4. **Multi-person tracking**: Handle overlapping poses in crowded scenes
5. **Confidence visualization**: Show keypoint confidence on overlay

## API Reference

### PoseDetection Class

```python
class PoseDetection:
    def __init__(self, model_name='yolov8n-pose.pt'):
        """Initialize YOLO pose model"""
    
    def detect_poses(self, frame):
        """
        Detect poses in frame and return keypoints.
        
        Args:
            frame: numpy array (BGR image)
        
        Returns:
            List of detected persons with keypoints
        """
    
    def check_wrist_above_shoulder(self, pose_dict, threshold=0.5):
        """
        Check if wrist is above shoulder (raised hand gesture).
        
        Args:
            pose_dict: Dictionary with keypoints and confidence
            threshold: Confidence threshold (0.0-1.0)
        
        Returns:
            Dict with:
            - wrist_above_shoulder: bool
            - left_raised: bool
            - right_raised: bool
            - left_wrist_pos: (x, y) or None
            - right_wrist_pos: (x, y) or None
            - left_shoulder_pos: (x, y) or None
            - right_shoulder_pos: (x, y) or None
        """
```

## Example Output

When a person raises their hand:
```
[FRAME 245] Person 0: WRIST RAISED!
  - Left raised: True
  - Right raised: False
  - Left wrist pos: (245, 150)
  - Left shoulder pos: (240, 280)
```

Modal info returned to frontend:
```json
{
    "modal_active": true,
    "detection_type": "pose",
    "track_id": "camera1:track_123",
    "person_name": "Alice Johnson",
    "person_id_number": "S00145",
    "section": "Section A",
    "hand_position": "wrist_above_shoulder",
    "hand_side": "left",
    "timestamp": "2024-04-15T10:30:45",
    "first_raised_at": 1713180645.234
}
```

## Requirements

- `ultralytics>=8.0.0` (provides YOLO)
- `opencv-python` (image processing)
- `numpy` (array operations)
- Model file `yolov8n-pose.pt` (automatically downloaded)

All requirements are already in your `requirements.txt`.

## Notes

- Pose detection runs **alongside** hand detection, not instead of it
- Both detection methods can trigger modals
- First-raiser priority is maintained across both methods
- Detection quality depends on lighting, camera angle, and person-to-camera distance
