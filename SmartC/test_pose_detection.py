#!/usr/bin/env python3
"""
Test script for YOLO pose detection with wrist-above-shoulder modal triggering.
This demonstrates how the pose detection feature works in the EduTrack system.
"""

import cv2
import numpy as np
from face_system import PoseDetection, FaceRecognitionSystem

def test_pose_detection():
    """Test pose detection on a single frame or video"""
    print("=" * 60)
    print("POSE DETECTION TEST - WRIST ABOVE SHOULDER")
    print("=" * 60)
    
    # Initialize pose detector
    pose_detector = PoseDetection(model_name='yolov8n-pose.pt')
    
    if not pose_detector.pose_enabled:
        print("[ERROR] Pose detection failed to initialize!")
        return
    
    print("[SUCCESS] Pose detector initialized!")
    print(f"  Model: YOLO Pose (nano)")
    print(f"  Detects: 17 body keypoints per person")
    print(f"  - Keypoint 5: Left Shoulder")
    print(f"  - Keypoint 6: Right Shoulder") 
    print(f"  - Keypoint 9: Left Wrist")
    print(f"  - Keypoint 10: Right Wrist")
    print()
    
    # Try to capture from webcam
    print("Attempting to open webcam...")
    cap = cv2.VideoCapture(0)
    
    if not cap.isOpened():
        print("[ERROR] Could not open webcam. Testing with synthetic frame instead.")
        # Create a synthetic frame for demonstration
        test_frame = np.ones((480, 640, 3), dtype=np.uint8) * 200
        cv2.putText(test_frame, "Raise your hand when using real camera!", 
                   (50, 100), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 0, 255), 2)
        cap = None
    else:
        print("[SUCCESS] Webcam opened! Press Q to quit.")
        print()
        print("INSTRUCTIONS:")
        print("1. Raise your hand above your shoulder")
        print("2. The system will detect the raised wrist")
        print("3. A modal dialog will be triggered")
        print("4. Press Q to exit")
        print()
    
    frame_count = 0
    
    while True:
        if cap:
            ret, frame = cap.read()
            if not ret:
                print("Failed to read frame from webcam")
                break
        else:
            # Use synthetic frame once
            frame = test_frame
            if frame_count > 0:
                break
        
        frame_count += 1
        
        # Detect poses
        poses = pose_detector.detect_poses(frame)
        
        # Check each pose
        wrist_raised_count = 0
        for idx, pose in enumerate(poses):
            result = pose_detector.check_wrist_above_shoulder(pose, threshold=0.5)
            
            if result['wrist_above_shoulder']:
                wrist_raised_count += 1
                print(f"[FRAME {frame_count}] Person {idx}: WRIST RAISED!")
                print(f"  - Left raised: {result['left_raised']}")
                print(f"  - Right raised: {result['right_raised']}")
                print(f"  - Left wrist pos: {result['left_wrist_pos']}")
                print(f"  - Right wrist pos: {result['right_wrist_pos']}")
                
                # Draw visualization
                if result['left_raised'] and result['left_wrist_pos'] and result['left_shoulder_pos']:
                    cv2.circle(frame, result['left_wrist_pos'], 5, (0, 255, 0), -1)
                    cv2.circle(frame, result['left_shoulder_pos'], 5, (255, 0, 0), -1)
                    cv2.line(frame, result['left_wrist_pos'], result['left_shoulder_pos'], (0, 255, 0), 2)
                    cv2.putText(frame, "LEFT HAND RAISED", (10, 30), 
                               cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 0), 2)
                
                if result['right_raised'] and result['right_wrist_pos'] and result['right_shoulder_pos']:
                    cv2.circle(frame, result['right_wrist_pos'], 5, (0, 255, 255), -1)
                    cv2.circle(frame, result['right_shoulder_pos'], 5, (255, 0, 0), -1)
                    cv2.line(frame, result['right_wrist_pos'], result['right_shoulder_pos'], (0, 255, 255), 2)
                    cv2.putText(frame, "RIGHT HAND RAISED", (10, 60), 
                               cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 255), 2)
        
        if cap:
            # Show frame with visualization
            cv2.putText(frame, f"Poses detected: {len(poses)} | Raised hands: {wrist_raised_count}", 
                       (10, frame.shape[0] - 20), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 0), 2)
            cv2.imshow('Pose Detection - Raise Your Hand!', frame)
            
            # Press Q to exit
            if cv2.waitKey(1) & 0xFF == ord('q'):
                break
        else:
            # For synthetic frame, just display once then exit
            print("\nNote: Using synthetic frame (no webcam detected)")
            print("To test with real camera, ensure one is connected!")
    
    if cap:
        cap.release()
    cv2.destroyAllWindows()
    
    print("\n" + "=" * 60)
    print("TEST COMPLETED")
    print("=" * 60)

def test_integration_with_face_system():
    """Test pose detection integrated with face recognition system"""
    print("\n" + "=" * 60)
    print("INTEGRATION TEST - FACE + POSE")
    print("=" * 60)
    
    try:
        # Initialize face recognition system (this will also initialize pose detector)
        print("Initializing FaceRecognitionSystem with pose detection...")
        face_system = FaceRecognitionSystem()
        
        if face_system.pose_detection_enabled:
            print("[SUCCESS] Pose detection enabled in face system!")
            print("\nFeatures:")
            print("  ✓ Hand-based modal (open palm) - existing")
            print("  ✓ Pose-based modal (wrist above shoulder) - NEW")
            print("\nWhen a person's wrist is detected above shoulder,")
            print("a modal will be triggered automatically!")
        else:
            print("[WARNING] Pose detection not available in face system")
            
    except Exception as e:
        print(f"[ERROR] Integration test failed: {e}")

if __name__ == '__main__':
    # Run pose detection test
    test_pose_detection()
    
    # Test integration
    test_integration_with_face_system()
