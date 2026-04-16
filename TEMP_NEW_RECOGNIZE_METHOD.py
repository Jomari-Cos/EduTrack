# New recognize_faces_with_tracking method for per-frame recognition
# This replaces the entire old tracking-based method

    def recognize_faces_with_tracking(self, frame, section_name=None, session_id=None, camera_slot='single', modal_session_id=None, frame_ts=None, ai_input_max_side=None):
        """
        Real-time per-frame face recognition (NO tracking state persistence).
        Every frame recognizes all detected faces independently.
        """
        self._log(f"\n[RECOGNITION] Starting per-frame recognition, session: {session_id}")
        
        # Generate session_id if needed (only for modal state, not for face tracking)
        if not session_id:
            session_id = f"session_{int(time.time())}_{hash(frame.tobytes()) % 10000}"
            self._log(f"[SESSION] Generated session_id: {session_id}")
        
        # 1. Detect faces
        faces = self.detect_faces(frame, camera_slot=camera_slot, ai_input_max_side=ai_input_max_side)
        self._log(f"[FACE DETECT] Found {len(faces)} faces")
        
        if not faces:
            # No faces detected, return empty results
            optimization_stats = {
                'total_faces': 0,
                'recognized_count': 0,
                'recognition_rate': 0
            }
            return [], optimization_stats, None
        
        results = []
        now_wall = time.time()
        
        # 2. Recognize each face independently (per-frame, no cross-frame caching)
        for i, face in enumerate(faces):
            bbox = face['bbox']
            embedding = face['embedding']
            
            # Extract embedding if missing (in fast mode)
            if embedding is None:
                embedding = self._extract_embedding_from_crop(frame, bbox)
                if embedding is None:
                    embedding = self._extract_embedding_from_full_frame_near_bbox(
                        frame, bbox, camera_slot=camera_slot, ai_input_max_side=ai_input_max_side
                    )
            
            # Recognize this face
            recognition = self._recognize_single_face(embedding, section_name)
            
            # Fallback: zoom-in recognition for weak matches
            if recognition['confidence'] < 0.60 and embedding is not None:
                zoom_result = self._zoom_crop_and_recognize(frame, bbox, section_name)
                if zoom_result and zoom_result.get('confidence', 0) > recognition['confidence']:
                    recognition = zoom_result
            
            # Build result dict for this face
            results.append({
                'bbox': bbox.tolist() if isinstance(bbox, np.ndarray) else bbox,
                'landmarks': face.get('landmarks', []).tolist() if isinstance(face.get('landmarks', []), np.ndarray) else face.get('landmarks', []),
                'name': recognition['name'],
                'id_number': recognition.get('id_number', 'N/A'),
                'section': recognition.get('section', 'Unknown'),
                'confidence': recognition['confidence'],
                'det_score': face.get('det_score', 0.0),
                'tracked': False,  # No tracking in per-frame mode
                'recognized': recognition['name'] != 'Unknown'
            })
        
        # 3. Duplicate suppression (collapse overlapping detections)
        results = self._suppress_duplicate_tracks_in_results(results)
        self._log(f"[RECOGNITION] After dedup: {len(results)} unique faces")
        
        # 4. Check for hand-raise modal (YOLO pose - wrist above shoulder)
        modal_info = None
        if self.pose_detection_enabled and session_id:
            self._log("[RECOGNITION] Checking for wrist-above-shoulder modal...")
            modal_info = self.detect_poses_and_check_modal(
                frame, results, session_id,
                camera_slot=camera_slot,
                modal_session_id=modal_session_id,
                frame_ts=frame_ts
            )
            
            if modal_info:
                self._log(f"[RECOGNITION] Modal triggered! Person: {modal_info.get('person_name')}")
                # Attach modal info to the corresponding face result
                for result in results:
                    # Match by bounding box proximity if needed
                    modal_bbox = modal_info.get('face_bbox')
                    result_bbox = result.get('bbox')
                    if modal_bbox and result_bbox:
                        # Simple check: if bboxes are close, attach modal
                        dist = np.linalg.norm(np.array(modal_bbox[:2]) - np.array(result_bbox[:2]))
                        if dist < 50:  # Pixels
                            result['modal_info'] = modal_info
                            break
            else:
                self._log("[RECOGNITION] No wrist raise detected")
        
        # 5. Optimization stats
        optimization_stats = {
            'total_faces': len(results),
            'recognized_count': sum(1 for r in results if r['recognized']),
            'recognition_rate': 100.0  # All faces recognized every frame
        }
        
        if results:
            results[0]['optimization_stats'] = optimization_stats
        
        return results, optimization_stats, modal_info
