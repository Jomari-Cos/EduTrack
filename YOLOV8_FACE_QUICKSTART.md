# YOLOv8-Face Quick Reference

## Installation

```bash
pip install ultralytics insightface opencv-python mediapipe
```

The required version of ultralytics is already in `requirements.txt`.

## Basic Usage

### Initialize System
```python
from face_system import FaceRecognitionSystem

system = FaceRecognitionSystem(
    model_name='buffalo_l',              # InsightFace model
    yolo_model_path='yolov8m-face.pt'    # YOLOv8-Face model
)
```

### Detect & Recognize Faces
```python
import cv2

frame = cv2.imread('image.jpg')
results, stats = system.recognize_faces_with_tracking(frame)
```

### Visualize Results
```python
# Simple visualization
output_frame = system.draw_detections(frame, results)

# With track IDs
output_frame = system.draw_detections_with_tracks(frame, results)

cv2.imshow('Results', output_frame)
cv2.waitKey(0)
```

## Result Format

Each element in `results` contains:
```python
{
    'bbox': [x1, y1, x2, y2],           # Bounding box coordinates
    'landmarks': [...],                  # 5 facial landmarks
    'name': 'John Doe',                 # Name or 'Unknown'
    'id_number': 'ID123',               # ID or 'N/A'
    'section': 'Class_A',               # Section or 'Unknown'
    'confidence': 0.95,                 # Recognition confidence (0-1)
    'det_score': 0.98,                  # Detection confidence (0-1)
    'track_id': 'track_123_456_1',      # Unique identifier
    'recognized': True,                 # Boolean flag
    'needs_recognition': False          # Whether recognition was run
}
```

## Statistics

The `stats` dictionary contains:
```python
{
    'total_faces': 5,                   # Total detected
    'recognized_count': 3,              # How many were recognized
    'cached_count': 2,                  # How many used cache
    'optimization_rate': 40.0           # Percentage using cache
}
```

## Session Management

Use sessions for multi-frame processing:
```python
# Process video with persistent tracking
session_id = 'my_video_session'

cap = cv2.VideoCapture('video.mp4')
while True:
    ret, frame = cap.read()
    if not ret:
        break
    
    # Results are tracked across frames
    results, stats = system.recognize_faces_with_tracking(
        frame, 
        session_id=session_id
    )
    
    output = system.draw_detections(frame, results)
    cv2.imshow('Video', output)
    cv2.waitKey(1)

# Cleanup
system.clear_session_tracking(session_id)
cap.release()
```

## Visualization Options

### Option 1: Basic (Recommended)
```python
output = system.draw_detections(frame, results)
```
Shows:
- Bounding boxes (green for recognized, red for unknown)
- Name and ID for recognized faces
- Confidence score below box

### Option 2: With Track IDs
```python
output = system.draw_detections_with_tracks(frame, results)
```
Shows:
- Everything from Option 1
- Plus track ID below confidence
- Useful for debugging

## Handling Unknown Faces

Faces that aren't in the database show as "Unknown" with:
- Red bounding box
- "Unknown" label
- No confidence score

Example:
```python
for result in results:
    if result['name'] == 'Unknown':
        print(f"Unknown person detected at {result['bbox']}")
    else:
        print(f"Recognized: {result['name']} ({result['id_number']})")
```

## Performance Tips

### For Real-time Processing
```python
# Only use track IDs if needed
results, stats = system.recognize_faces_with_tracking(frame)
output = system.draw_detections(frame, results)  # Faster than with_tracks
```

### For High Accuracy
```python
# Keep detection threshold low
# Already set to 0.3 in detect_faces()
```

### For Speed
```python
# Reuse session_id across frames
# Cached recognition is ~10x faster
```

## Debugging

### Check Detection Count
```python
results, stats = system.recognize_faces_with_tracking(frame)
print(f"Detected: {stats['total_faces']}")
```

### Check Recognition Quality
```python
for result in results:
    print(f"{result['name']}: confidence={result['confidence']:.3f}")
```

### Verify Track IDs
```python
for result in results:
    print(f"Track: {result['track_id']} -> {result['name']}")
```

## Common Issues

### Q: Faces not detected?
**A**: Lower confidence threshold in `detect_faces()`:
```python
# Change from conf=0.3 to conf=0.2
yolo_results = self.yolo_detector(frame, conf=0.2, verbose=False)
```

### Q: All faces showing as "Unknown"?
**A**: Database might be empty. Register faces first:
```python
system.create_section('Class_A')
system.start_registration('session_1', 'John Doe', 'ID001', 'Class_A')
# ... capture faces ...
system.finish_registration('session_1')
```

### Q: Bounding boxes flickering?
**A**: Use provided visualization methods:
```python
output = system.draw_detections(frame, results)  # Don't clear manually
```

### Q: High latency?
**A**: Use caching with session IDs:
```python
results, stats = system.recognize_faces_with_tracking(
    frame, 
    session_id='my_session'  # Enable caching
)
print(f"Cache hit rate: {stats['optimization_rate']}%")
```

## Testing

Run the included test script:
```bash
# Test single image
python test_yolov8_face.py image path/to/image.jpg --output out.jpg

# Test video
python test_yolov8_face.py video path/to/video.mp4

# Test webcam (30 seconds)
python test_yolov8_face.py webcam --duration 30
```

## File Structure

```
face_system.py
├── FaceRecognitionSystem
│   ├── detect_faces()              # YOLOv8 + InsightFace detection
│   ├── recognize_faces_with_tracking()
│   ├── draw_detections()           # Visualization (new)
│   ├── draw_detections_with_tracks()
│   └── ... (other methods unchanged)
└── FaceTracker
    └── (tracking logic - unchanged)
```

## Key Differences from Previous Version

| Feature | Before | After |
|---------|--------|-------|
| Detection | InsightFace only | YOLOv8-Face + InsightFace |
| Detects unknowns | No | **Yes** |
| Unknown labels | No | **Yes** |
| Visualizations | Manual | **Built-in methods** |
| Performance | Slower for unknown faces | **Faster, consistent** |

## Integration Example (Flask Route)

```python
from flask import Blueprint, request, jsonify
import cv2
import numpy as np
import base64

blueprint = Blueprint('face', __name__)
system = FaceRecognitionSystem()

@blueprint.route('/detect_faces', methods=['POST'])
def detect_faces():
    # Get image from request
    data = request.json
    image_data = base64.b64decode(data['image'])
    nparr = np.frombuffer(image_data, np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    
    # Detect & recognize
    results, stats = system.recognize_faces_with_tracking(
        frame,
        session_id=data.get('session_id')
    )
    
    # Visualize
    output = system.draw_detections(frame, results)
    
    # Return annotated image
    _, buffer = cv2.imencode('.jpg', output)
    output_data = base64.b64encode(buffer).decode()
    
    return jsonify({
        'image': output_data,
        'results': results,
        'stats': stats
    })
```

## Environment Variables

None required. System auto-downloads YOLOv8-Face model on first run.

## GPU Support

Enable GPU acceleration:
```python
system.yolo_detector.to('cuda')  # NVIDIA GPU
# or
system.yolo_detector.to('cpu')   # CPU (default)
```

For InsightFace GPU:
```python
system.app.prepare(ctx_id=0)  # GPU device 0
```

---

For detailed documentation, see: `YOLOV8_FACE_INTEGRATION.md`
