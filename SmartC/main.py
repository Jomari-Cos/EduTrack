from flask import Flask, render_template, request, jsonify, redirect, url_for, Response, session, flash, send_from_directory
from flask_sock import Sock
from flask_socketio import SocketIO, emit, join_room, leave_room
import cv2
from werkzeug.utils import secure_filename
import os
from datetime import datetime
from flask import jsonify
import numpy as np
import openai
import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from dotenv import load_dotenv
import html 

import pickle
import threading
import time
import json
import ast
from datetime import date

# Load environment variables
load_dotenv()
# app.py - Updated with reliable hand detection and modal support
from flask import Flask, render_template, request, jsonify, session, Response
import cv2
import numpy as np
import uuid
import json
from datetime import datetime
import base64
import io
from PIL import Image
import face_system
import threading
from sqlalchemy import and_, case, func, inspect, or_, text
from sqlalchemy.exc import SQLAlchemyError
from Sub_app.models import db, Student, Teacher, Attendance, Score, SystemSettings, get_student_analytics, evaluate_student_status, PasswordResetToken, TeacherFormulaSettings, SystemFormulaSettings
from Sub_app.admin import admin_bp
from Sub_app.update_attendance import attendance_bp

app = Flask(__name__)
app.secret_key = os.getenv("SECRET_KEY", "fallback-secret-key-change-me")

# Initialize WebSocket support
sock = Sock(app)

# Initialize SocketIO for real-time face recognition
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='threading', worker_threads=12)

# Development Config - Auto-reload templates
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0

# Database Config - Use single database at project root
BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DATABASE_PATH = os.path.join(BASE_DIR, 'instance', 'smartclassroom.db')
app.config["SQLALCHEMY_DATABASE_URI"] = f"sqlite:///{DATABASE_PATH}"
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
db.init_app(app)


def ensure_student_academic_columns():
    """Add missing student academic columns for existing SQLite databases."""
    try:
        inspector = inspect(db.engine)
        columns = {col["name"] for col in inspector.get_columns("student")}
        statements = []

        if "college" not in columns:
            statements.append(
                "ALTER TABLE student ADD COLUMN college VARCHAR(120) NOT NULL DEFAULT 'College of Engineering'"
            )
        if "department" not in columns:
            statements.append(
                "ALTER TABLE student ADD COLUMN department VARCHAR(120) NOT NULL DEFAULT 'Computer Engineering'"
            )

        if statements:
            with db.engine.begin() as conn:
                for stmt in statements:
                    conn.execute(text(stmt))
    except Exception as exc:
        print(f"Warning: could not ensure student academic columns: {exc}")


with app.app_context():
    ensure_student_academic_columns()

# Register Blueprints
app.register_blueprint(admin_bp)
app.register_blueprint(attendance_bp)

# Custom route to serve static files from parent directory as fallback
@app.route('/static/uploads/<path:subpath>')
def serve_parent_uploads(subpath):
    """Serve files from multiple upload locations with intelligent fallback"""
    # List of paths to check in order
    paths_to_check = [
        # 1. App's static/uploads/students subfolder
        (os.path.join(app.root_path, 'static', 'uploads', 'students', subpath), 
         os.path.join(app.root_path, 'static', 'uploads', 'students')),
        # 2. App's static/uploads root folder
        (os.path.join(app.root_path, 'static', 'uploads', subpath),
         os.path.join(app.root_path, 'static', 'uploads')),
        # 3. Parent directory's static/uploads folder
        (os.path.join(os.path.dirname(app.root_path), 'static', 'uploads', subpath),
         os.path.join(os.path.dirname(app.root_path), 'static', 'uploads'))
    ]
    
    # If subpath contains a subdirectory (like students/xxx or teachers/xxx), also check without it
    if '/' in subpath:
        filename_only = subpath.split('/')[-1]
        # Add more fallback paths
        paths_to_check.extend([
            # App's root uploads with just filename
            (os.path.join(app.root_path, 'static', 'uploads', filename_only),
             os.path.join(app.root_path, 'static', 'uploads')),
            # Parent's root uploads with just filename  
            (os.path.join(os.path.dirname(app.root_path), 'static', 'uploads', filename_only),
             os.path.join(os.path.dirname(app.root_path), 'static', 'uploads'))
        ])
    
    # Check each path
    for file_path, directory in paths_to_check:
        if os.path.exists(file_path):
            # Extract the relative path from the directory
            relative_path = os.path.relpath(file_path, directory)
            return send_from_directory(directory, relative_path)
    
    # If not found in any location, return 404
    return "File not found", 404

# Face Recognition
FACE_DB_PATH = os.path.join('face_database')
os.makedirs(FACE_DB_PATH, exist_ok=True)

# Global variables for face recognition
face_db = {}
recognition_active = False
current_frame = None
frame_lock = threading.Lock()
recognized_students = {}  # Track recently recognized students

# Global variables for AI face enrollment
enrollment_active = False
current_student = None
samples_collected = 0
total_samples_needed = 15
enrollment_data = {
    'embeddings': [],
    'timestamps': [],
    'quality_scores': []
}
enrollment_camera = None
enrollment_camera_initialized = False

# Global camera for face recognition (not initialized at startup)
camera = None
camera_initialized = False

class SimpleFaceDetector:
    """Simple face detector using OpenCV Haar Cascades for enrollment"""
    def __init__(self):
        self.face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        self.eye_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_eye.xml')
    
    def detect_faces(self, frame):
        """Detect faces in frame using Haar Cascades"""
        try:
            if frame is None:
                return {'face_detected': False}
                
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = self.face_cascade.detectMultiScale(
                gray,
                scaleFactor=1.1,
                minNeighbors=5,
                minSize=(30, 30),
                flags=cv2.CASCADE_SCALE_IMAGE
            )
            
            if len(faces) > 0:
                # Get the largest face
                faces = sorted(faces, key=lambda x: x[2] * x[3], reverse=True)
                x, y, w, h = faces[0]
                
                # Simple quality checks
                quality = self._check_face_quality(frame, x, y, w, h)
                
                return {
                    'face_detected': True,
                    'face_data': {
                        'region': {'x': int(x), 'y': int(y), 'w': int(w), 'h': int(h)},
                        'confidence': 0.8,
                        'quality': quality['overall'],
                        'quality_breakdown': quality
                    }
                }
            else:
                return {'face_detected': False}
                
        except Exception as e:
            print(f"Error in face detection: {str(e)}")
            return {'face_detected': False}
    
    def _check_face_quality(self, frame, x, y, w, h):
        """Check face quality based on simple metrics"""
        quality = {
            'overall': 'poor',
            'brightness': 0,
            'sharpness': 0,
            'alignment': 0,
            'size': 0
        }
        
        try:
            # Extract face region
            face_roi = frame[y:y+h, x:x+w]
            
            if face_roi.size > 0:
                # Brightness check
                gray_face = cv2.cvtColor(face_roi, cv2.COLOR_BGR2GRAY)
                brightness = np.mean(gray_face)
                quality['brightness'] = min(abs(brightness - 127) / 127, 1.0)
                
                # Sharpness check
                sharpness = cv2.Laplacian(gray_face, cv2.CV_64F).var()
                quality['sharpness'] = min(sharpness / 1000, 1.0)
                
                # Size check
                frame_area = frame.shape[0] * frame.shape[1]
                face_area = w * h
                size_ratio = face_area / frame_area
                quality['size'] = min(size_ratio / 0.3, 1.0)
                
                # Alignment check (simple center-based)
                frame_center_x = frame.shape[1] // 2
                face_center_x = x + w // 2
                alignment_x = 1 - min(abs(face_center_x - frame_center_x) / frame_center_x, 1.0)
                
                frame_center_y = frame.shape[0] // 2
                face_center_y = y + h // 2
                alignment_y = 1 - min(abs(face_center_y - frame_center_y) / frame_center_y, 1.0)
                
                quality['alignment'] = (alignment_x + alignment_y) / 2
                
                # Overall quality
                weights = {'brightness': 0.2, 'sharpness': 0.3, 'size': 0.2, 'alignment': 0.3}
                overall_score = (
                    quality['brightness'] * weights['brightness'] +
                    quality['sharpness'] * weights['sharpness'] +
                    quality['size'] * weights['size'] +
                    quality['alignment'] * weights['alignment']
                )
                
                if overall_score > 0.7:
                    quality['overall'] = 'good'
                elif overall_score > 0.4:
                    quality['overall'] = 'fair'
                else:
                    quality['overall'] = 'poor'
            
            return quality
            
        except Exception as e:
            print(f"Error in quality check: {str(e)}")
            return quality

# Initialize face detector for enrollment
face_detector = SimpleFaceDetector()

def init_enrollment_camera():
    """Initialize camera for enrollment"""
    global enrollment_camera, enrollment_camera_initialized
    
    try:
        # Release existing camera if any
        if enrollment_camera is not None:
            enrollment_camera.release()
            enrollment_camera = None
        
        # Try different camera indices
        for camera_index in [0, 1, 2]:
            try:
                print(f"🔍 Trying to initialize enrollment camera at index {camera_index}...")
                enrollment_camera = cv2.VideoCapture(camera_index)
                
                # Set camera properties
                enrollment_camera.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
                enrollment_camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
                enrollment_camera.set(cv2.CAP_PROP_FPS, 30)
                
                # Test if camera works by reading a frame
                success, test_frame = enrollment_camera.read()
                if success and test_frame is not None:
                    print(f"✅ Enrollment camera initialized successfully at index {camera_index}")
                    enrollment_camera_initialized = True
                    return True
                else:
                    enrollment_camera.release()
                    enrollment_camera = None
                    
            except Exception as e:
                print(f"❌ Failed to initialize camera at index {camera_index}: {e}")
                if enrollment_camera:
                    enrollment_camera.release()
                    enrollment_camera = None
        
        print("❌ Could not initialize any enrollment camera")
        enrollment_camera_initialized = False
        return False
        
    except Exception as e:
        print(f"❌ Error initializing enrollment camera: {str(e)}")
        enrollment_camera_initialized = False
        return False


# ============================================================================
# ADD TEACHER ROUTE - FIXED VERSION
# ============================================================================

@app.route('/add-teacher', methods=['POST'])
def add_teacher():
    """Add teacher route - fixed version in main app"""
    try:
        # Get form data
        teacher_name = request.form.get('teacher_name')
        teacher_id = request.form.get('teacher_id')
        teacher_email = request.form.get('teacher_email')
        teacher_password = request.form.get('teacher_password')
        assigned_classes_json = request.form.get('assigned_classes', '[]')
        rfid_code = request.form.get('rfid_code')
        
        print(f"📝 Adding teacher: {teacher_name}, ID: {teacher_id}, Email: {teacher_email}")
        
        # Check if teacher already exists
        existing_teacher = Teacher.query.filter_by(teacher_id=teacher_id).first()
        if existing_teacher:
            flash('Teacher with this ID already exists!', 'error')
            return redirect(url_for('admin.admin_dashboard'))
        
        # Parse assigned classes
        try:
            assigned_classes = json.loads(assigned_classes_json)
        except:
            assigned_classes = []
        
        # Handle file upload
        teacher_photo = request.files.get('teacher_photo')
        photo_filename = None
        
        if teacher_photo and teacher_photo.filename:
            # Create uploads directory if it doesn't exist
            uploads_dir = os.path.join('static', 'uploads')
            os.makedirs(uploads_dir, exist_ok=True)
            
            # Secure filename and save
            filename = secure_filename(teacher_photo.filename)
            photo_filename = f"teacher_{teacher_id}_{filename}"
            photo_path = os.path.join(uploads_dir, photo_filename)
            teacher_photo.save(photo_path)
            print(f"💾 Saved teacher photo: {photo_filename}")
        
        # Create new teacher
        new_teacher = Teacher(
            teacher_id=teacher_id,
            name=teacher_name,
            email=teacher_email,
            assigned_classes=json.dumps(assigned_classes),
            rfid_code=rfid_code,
            image=photo_filename
        )
        
        # Set password
        new_teacher.set_password(teacher_password)
        
        # Add to database
        db.session.add(new_teacher)
        db.session.commit()
        
        print(f"✅ Teacher added successfully: {teacher_name}")
        flash(f'Teacher {teacher_name} added successfully!', 'success')
        return redirect(url_for('admin.admin_dashboard'))
        
    except Exception as e:
        db.session.rollback()
        print(f"❌ Error adding teacher: {str(e)}")
        flash(f'Error adding teacher: {str(e)}', 'error')
        return redirect(url_for('admin.admin_dashboard'))


# ============================================================================
# ORIGINAL ROUTES (KEEP ALL YOUR EXISTING FUNCTIONALITY)
# ============================================================================

@app.route("/send-score-attendance-csv", methods=["POST"])
def send_score_attendance_csv():
    """Receive CSV content and send as attachment to the current teacher's email."""
    try:
        if session.get("role") != "teacher":
            return jsonify({"success": False, "message": "Only teachers can use this feature."}), 403

        teacher = Teacher.query.filter_by(teacher_id=session.get("teacher_id")).first()
        if not teacher or not teacher.email:
            return jsonify({"success": False, "message": "Teacher email not found."}), 400

        data = request.get_json()
        csv_content = data.get("csv_content")
        filename = data.get("filename", "score_attendance.csv")

        if not csv_content:
            return jsonify({"success": False, "message": "CSV content is required."}), 400

        # Prepare email
        sender_email = "edutrackclassroom@gmail.com"
        sender_password = "tgah nczm lnvj zezx"
        receiver_email = teacher.email
        teacher_name = teacher.name or "Teacher"


        message = MIMEMultipart()
        message["Subject"] = f"EduTrack Score & Attendance Export ({datetime.now().strftime('%b %d, %Y')})"
        message["From"] = f"EduTrack System <{sender_email}>"
        message["To"] = receiver_email

        html_body = f"""
        <html>
        <head>
            <style>
                body {{ font-family: 'Segoe UI', Arial, sans-serif; background: #f4f6fb; margin: 0; padding: 0; }}
                .container {{ max-width: 600px; margin: 40px auto; background: #fff; border-radius: 10px; box-shadow: 0 2px 8px #e0e7ef; overflow: hidden; }}
                .header {{ background: linear-gradient(90deg, #2563eb 0%, #38bdf8 100%); color: #fff; padding: 32px 24px 18px 24px; text-align: center; }}
                .header h1 {{ margin: 0; font-size: 2rem; letter-spacing: 1px; }}
                .header p {{ margin: 8px 0 0 0; font-size: 1.1rem; }}
                .content {{ padding: 28px 24px 18px 24px; }}
                .summary {{ background: #f1f5f9; border-left: 4px solid #2563eb; padding: 18px; border-radius: 6px; margin-bottom: 18px; }}
                .summary strong {{ color: #2563eb; }}
                .footer {{ background: #f9fafb; color: #64748b; text-align: center; font-size: 0.95rem; padding: 18px 0; border-top: 1px solid #e5e7eb; }}
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h1>EduTrack Export</h1>
                    <p>Score & Attendance Data</p>
                </div>
                <div class="content">
                    <div class="summary">
                        <p><strong>Hello {teacher_name},</strong></p>
                        <p>Your requested <strong>Score & Attendance</strong> data export is attached as a CSV file.<br>
                        <span style='color:#64748b;'>Date:</span> <strong>{datetime.now().strftime('%B %d, %Y')}</strong></p>
                    </div>
                    <p style="margin-bottom: 0.5em;">If you have any questions or need further assistance, please contact the system administrator.</p>
                    <p style="margin-top: 0.5em; color: #64748b; font-size: 0.98rem;">This is an automated message from EduTrack Smart Classroom System.</p>
                </div>
                <div class="footer">
                    &copy; {datetime.now().year} EduTrack. All rights reserved.
                </div>
            </div>
        </body>
        </html>
        """
        message.attach(MIMEText(html_body, "html"))

        # Attach CSV
        from email.mime.base import MIMEBase
        from email import encoders
        import io
        csv_bytes = csv_content.encode("utf-8")
        part = MIMEBase('application', 'octet-stream')
        part.set_payload(csv_bytes)
        encoders.encode_base64(part)
        part.add_header('Content-Disposition', f'attachment; filename="{filename}"')
        message.attach(part)

        # Send email
        try:
            with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
                server.login(sender_email, sender_password)
                server.sendmail(sender_email, receiver_email, message.as_string())
            return jsonify({"success": True, "message": f"CSV sent to {receiver_email}"})
        except smtplib.SMTPAuthenticationError:
            return jsonify({"success": False, "message": "Email authentication failed. Please check credentials."}), 500
        except Exception as e:
            return jsonify({"success": False, "message": f"Failed to send email: {str(e)}"}), 500
    except Exception as e:
        return jsonify({"success": False, "message": f"Error: {str(e)}"}), 500


@app.route("/")
def index():
    # Get or create system settings
    system_settings = SystemSettings.query.first()
    if not system_settings:
        system_settings = SystemSettings()
        db.session.add(system_settings)
        db.session.commit()
    
    return render_template("mainH.html", system_settings=system_settings)

@app.route("/login", methods=["POST"])
def login():
    data = request.get_json()
    username = data.get("username")
    password = data.get("password")

    teacher = Teacher.query.filter_by(teacher_id=username).first()
    if teacher and teacher.check_password(password):
        session["role"] = "teacher"
        session["teacher_id"] = teacher.teacher_id
        session["teacher_name"] = teacher.name
        session["teacher_email"] = teacher.email
        session["teacher_photo"] = teacher.photo  # ✅ Store teacher photo path
        
        return jsonify({"success": True, "redirect": url_for("dashboard")})

    elif username == "admin1" and password == "123":
        session["role"] = "admin"
        return jsonify({"success": True, "redirect": url_for("admin.admin_dashboard")})
    
    else:
        return jsonify({"success": False, "message": "Invalid username or password!"})

@app.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return redirect(url_for("index"))


# ============================================================================
# PASSWORD RESET ROUTES
# ============================================================================

@app.route("/request-password-reset", methods=["POST"])
def request_password_reset():
    """Request password reset via email"""
    try:
        from email_config import send_password_reset_email
        
        data = request.get_json()
        identifier = data.get("identifier", "").strip()  # Can be teacher_id or email
        
        if not identifier:
            return jsonify({
                "success": False, 
                "message": "Please provide your Teacher ID or email"
            })
        
        # Find teacher by ID or email
        teacher = Teacher.query.filter(
            (Teacher.teacher_id == identifier) | (Teacher.email == identifier)
        ).first()
        
        if not teacher:
            # Don't reveal if teacher exists (security)
            return jsonify({
                "success": True, 
                "message": "If this account exists, a password reset link has been sent to the registered email."
            })
        
        # Check if teacher has an email
        if not teacher.email:
            return jsonify({
                "success": False,
                "message": "No email address associated with this account. Please contact administrator."
            })
        
        # Invalidate any existing tokens for this teacher
        existing_tokens = PasswordResetToken.query.filter_by(
            teacher_id=teacher.teacher_id,
            used=False
        ).all()
        for token in existing_tokens:
            token.mark_as_used()
        
        # Create new reset token
        reset_token = PasswordResetToken(teacher.teacher_id, expiry_minutes=60)
        db.session.add(reset_token)
        db.session.commit()
        
        # Build reset link
        reset_link = url_for('reset_password_page', 
                           token=reset_token.token, 
                           _external=True)
        
        # Send email
        success, message = send_password_reset_email(
            recipient_email=teacher.email,
            teacher_name=teacher.name,
            reset_link=reset_link,
            teacher_id=teacher.teacher_id
        )
        
        if success:
            return jsonify({
                "success": True,
                "message": "Password reset link has been sent to your email address."
            })
        else:
            # Log the error but don't expose details to user
            print(f"❌ Email sending failed: {message}")
            return jsonify({
                "success": False,
                "message": "Failed to send email. Please contact administrator."
            })
            
    except Exception as e:
        print(f"❌ Password reset request error: {str(e)}")
        db.session.rollback()
        return jsonify({
            "success": False,
            "message": "An error occurred. Please try again later."
        })


@app.route("/reset-password-rfid", methods=["POST"])
def reset_password_rfid():
    """Reset password using RFID verification"""
    try:
        from email_config import send_password_change_notification
        
        data = request.get_json()
        rfid_code = data.get("rfid_code", "").strip()
        new_password = data.get("new_password", "").strip()
        confirm_password = data.get("confirm_password", "").strip()
        
        # Validation
        if not rfid_code:
            return jsonify({"success": False, "message": "Please scan your RFID card"})
        
        if not new_password or len(new_password) < 6:
            return jsonify({
                "success": False, 
                "message": "Password must be at least 6 characters long"
            })
        
        if new_password != confirm_password:
            return jsonify({
                "success": False, 
                "message": "Passwords do not match"
            })
        
        # Find teacher by RFID
        teacher = Teacher.query.filter_by(rfid_code=rfid_code).first()
        
        if not teacher:
            return jsonify({
                "success": False, 
                "message": "Invalid RFID card or no account associated"
            })
        
        # Update password
        teacher.set_password(new_password)
        db.session.commit()
        
        # Send notification email (optional, don't fail if it doesn't work)
        if teacher.email:
            send_password_change_notification(
                teacher.email, 
                teacher.name, 
                teacher.teacher_id
            )
        
        return jsonify({
            "success": True,
            "message": "Password reset successful! You can now log in with your new password."
        })
        
    except Exception as e:
        print(f"❌ RFID password reset error: {str(e)}")
        db.session.rollback()
        return jsonify({
            "success": False,
            "message": "An error occurred. Please try again."
        })


@app.route("/reset-password/<token>", methods=["GET"])
def reset_password_page(token):
    """Display password reset page"""
    try:
        # Verify token
        reset_token = PasswordResetToken.query.filter_by(token=token).first()
        
        if not reset_token or not reset_token.is_valid():
            flash("This password reset link is invalid or has expired.", "error")
            return redirect(url_for("index"))
        
        # Render password reset form
        return render_template("reset_password.html", token=token)
        
    except Exception as e:
        print(f"❌ Reset password page error: {str(e)}")
        flash("An error occurred. Please try again.", "error")
        return redirect(url_for("index"))


@app.route("/reset-password", methods=["POST"])
def reset_password():
    """Process password reset"""
    try:
        from email_config import send_password_change_notification
        
        data = request.get_json()
        token = data.get("token", "").strip()
        new_password = data.get("new_password", "").strip()
        confirm_password = data.get("confirm_password", "").strip()
        
        # Validation
        if not new_password or len(new_password) < 6:
            return jsonify({
                "success": False,
                "message": "Password must be at least 6 characters long"
            })
        
        if new_password != confirm_password:
            return jsonify({
                "success": False,
                "message": "Passwords do not match"
            })
        
        # Verify token
        reset_token = PasswordResetToken.query.filter_by(token=token).first()
        
        if not reset_token or not reset_token.is_valid():
            return jsonify({
                "success": False,
                "message": "This reset link is invalid or has expired"
            })
        
        # Get teacher
        teacher = Teacher.query.filter_by(teacher_id=reset_token.teacher_id).first()
        
        if not teacher:
            return jsonify({
                "success": False,
                "message": "Teacher account not found"
            })
        
        # Update password
        teacher.set_password(new_password)
        
        # Mark token as used
        reset_token.mark_as_used()
        
        db.session.commit()
        
        # Send notification email
        if teacher.email:
            send_password_change_notification(
                teacher.email,
                teacher.name,
                teacher.teacher_id
            )
        
        return jsonify({
            "success": True,
            "message": "Password reset successful! You can now log in with your new password."
        })
        
    except Exception as e:
        print(f"❌ Password reset error: {str(e)}")
        db.session.rollback()
        return jsonify({
            "success": False,
            "message": "An error occurred. Please try again."
        })


def _normalize_class_value(value):
    return str(value or "").strip().lower()


def _get_teacher_class_pairs(teacher):
    """Return normalized class scopes assigned to a teacher."""
    scopes = []
    if not teacher:
        return scopes

    seen = set()
    for class_info in teacher.get_classes():
        if not isinstance(class_info, dict):
            continue

        college = class_info.get("college") or class_info.get("college_level")
        department = class_info.get("department") or class_info.get("department_level")
        grade = class_info.get("grade") or class_info.get("grade_level") or class_info.get("class_Level")
        section = class_info.get("section") or class_info.get("strand") or class_info.get("section_Level")

        grade_key = _normalize_class_value(grade)
        section_key = _normalize_class_value(section)
        if not grade_key or not section_key:
            continue

        scope = {
            "college": _normalize_class_value(college),
            "department": _normalize_class_value(department),
            "grade": grade_key,
            "section": section_key,
        }

        dedupe_key = (scope["college"], scope["department"], scope["grade"], scope["section"])
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        scopes.append(scope)

    return scopes


def _scope_matches_values(college, department, grade, section, teacher_class_pairs):
    if not teacher_class_pairs:
        return False

    grade_key = _normalize_class_value(grade)
    section_key = _normalize_class_value(section)
    college_key = _normalize_class_value(college)
    department_key = _normalize_class_value(department)

    for scope in teacher_class_pairs:
        if scope.get("grade") != grade_key or scope.get("section") != section_key:
            continue
        if scope.get("college") and scope.get("college") != college_key:
            continue
        if scope.get("department") and scope.get("department") != department_key:
            continue
        return True

    return False


def _student_matches_teacher_classes(student, teacher_class_pairs):
    if not student:
        return False
    return _scope_matches_values(
        getattr(student, "college", ""),
        getattr(student, "department", ""),
        getattr(student, "grade_level", ""),
        getattr(student, "section", ""),
        teacher_class_pairs,
    )


def _analytics_row_matches_teacher_classes(row, teacher_class_pairs):
    return _scope_matches_values(
        row.get("college", ""),
        row.get("department", ""),
        row.get("grade_level", ""),
        row.get("section", ""),
        teacher_class_pairs,
    )


def _get_selected_teacher_class_from_session():
    return {
        "college": _normalize_class_value(session.get("current_college", "")),
        "department": _normalize_class_value(session.get("current_department", "")),
        "grade": _normalize_class_value(session.get("current_grade", "")),
        "section": _normalize_class_value(session.get("current_section", "")),
    }


def _student_matches_selected_class(student, selected_scope):
    if not student or not selected_scope:
        return False

    if selected_scope.get("grade") and _normalize_class_value(student.grade_level) != selected_scope.get("grade"):
        return False
    if selected_scope.get("section") and _normalize_class_value(student.section) != selected_scope.get("section"):
        return False
    if selected_scope.get("college") and _normalize_class_value(getattr(student, "college", "")) != selected_scope.get("college"):
        return False
    if selected_scope.get("department") and _normalize_class_value(getattr(student, "department", "")) != selected_scope.get("department"):
        return False

    return True


def _get_registered_face_ids():
    """Read registered face IDs from the active face database in memory."""
    with system_lock:
        id_map = face_system.face_database.get('id_map', {})
        return set(id_map.keys())


def _get_teacher_students(teacher):
    teacher_class_pairs = _get_teacher_class_pairs(teacher)
    if not teacher_class_pairs:
        return []

    all_students = Student.query.all()
    filtered = [s for s in all_students if _student_matches_teacher_classes(s, teacher_class_pairs)]
    return filtered


def _get_current_teacher_from_session():
    if session.get("role") != "teacher":
        return None
    teacher_id = session.get("teacher_id")
    if not teacher_id:
        return None
    return Teacher.query.filter_by(teacher_id=teacher_id).first()


def _teacher_can_access_student(student):
    """Return True when the logged-in teacher can access the given student."""
    if session.get("role") != "teacher":
        return True
    teacher = _get_current_teacher_from_session()
    if not teacher or not student:
        return False
    return _student_matches_teacher_classes(student, _get_teacher_class_pairs(teacher))


def _get_teacher_allowed_student_ids(teacher):
    """Return normalized student IDs a teacher is allowed to monitor."""
    if not teacher:
        return set()
    students = _get_teacher_students(teacher)
    return {
        str(s.student_id).strip()
        for s in students
        if getattr(s, "student_id", None)
    }


def _apply_teacher_scope_to_recognition_results(results, allowed_student_ids):
    """Mask recognized faces that are outside the teacher's assigned student scope."""
    if allowed_student_ids is None:
        return results, 0

    scoped_results = []
    masked_count = 0
    for face in (results or []):
        id_number = str(face.get("id_number") or "").strip()
        is_recognized = face.get("name") != "Unknown" and id_number and id_number != "N/A"

        if is_recognized and id_number not in allowed_student_ids:
            masked = dict(face)
            masked["name"] = "Unknown"
            masked["id_number"] = "N/A"
            masked["section"] = "Unknown"
            masked["recognized"] = False
            masked.pop("modal_info", None)
            scoped_results.append(masked)
            masked_count += 1
            continue

        scoped_results.append(face)

    return scoped_results, masked_count


def _build_teacher_scope_condition(teacher):
    """Build an SQLAlchemy condition that limits Student rows to teacher classes."""
    teacher_class_pairs = _get_teacher_class_pairs(teacher)
    if not teacher_class_pairs:
        return None

    conditions = []
    for scope in teacher_class_pairs:
        parts = [
            func.lower(func.trim(Student.grade_level)) == scope.get("grade"),
            func.lower(func.trim(Student.section)) == scope.get("section"),
        ]

        if scope.get("college"):
            parts.append(func.lower(func.trim(Student.college)) == scope.get("college"))
        if scope.get("department"):
            parts.append(func.lower(func.trim(Student.department)) == scope.get("department"))

        conditions.append(and_(*parts))

    return or_(*conditions) if conditions else None


@app.route("/dashboard")
def dashboard():
    # Only allow teachers
    if session.get("role") != "teacher":
        return redirect(url_for("index"))

    # Get current teacher
    current_teacher_id = session.get("teacher_id")
    teacher = Teacher.query.filter_by(teacher_id=current_teacher_id).first()
    if not teacher:
        return redirect(url_for("index"))

    teacher_class_pairs = _get_teacher_class_pairs(teacher)

    # Get teacher's formula settings (defaults if not found)
    score_weight = teacher.score_weight if teacher else 0.7
    attendance_weight = teacher.attendance_weight if teacher else 0.3

    # Analytics data with status evaluations
    raw_student = get_student_analytics(score_weight=score_weight, attendance_weight=attendance_weight)
    
    # Add status evaluations to each student
    student_evaluations = evaluate_student_status()
    for student in raw_student:
        # Find corresponding evaluation
        eval_data = next((e for e in student_evaluations if e['student']['student_id'] == student['student_id']), None)
        if eval_data:
            student['flags'] = eval_data['flags']
            student['status_info'] = eval_data['status']
        else:
            student['flags'] = []
            student['status_info'] = {'overall_status': 'good'}

    # Restrict analytics to this teacher's assigned college/department/grade/section scopes.
    raw_student = [
        s for s in raw_student
        if _analytics_row_matches_teacher_classes(s, teacher_class_pairs)
    ]

    # Get students assigned to the current teacher.
    students = _get_teacher_students(teacher)
    today = datetime.now().date()

    # Attach today's attendance status to each student
    for s in students:
        attendance_record = Attendance.query.filter_by(student_id=s.id, date=today).first()
        # Add a property `status` to each student object
        s.status = attendance_record.status if attendance_record else "Absent"
        # Optional: also add a boolean for easier JS handling
        s.is_present = True if s.status == "Present" else False

    # Pass students and other info to template
    import time
    return render_template(
        "dashboard.html",
        students=students,
        teacher=teacher,
        raw_student=raw_student,
        today=today,
        timestamp=int(time.time())
    )



@app.route("/send-student-report", methods=["POST"])
def send_student_report():
    """Send student performance report via email"""
    try:
        data = request.get_json()
        student_id = data.get("student_id")
        
        if not student_id:
            return jsonify({"success": False, "message": "Student ID is required"}), 400
        
        # Get student information
        student = Student.query.filter_by(student_id=student_id).first()
        
        if not student:
            return jsonify({"success": False, "message": "Student not found"}), 404

        if not _teacher_can_access_student(student):
            return jsonify({"success": False, "message": "Access denied for this student"}), 403
        
        # Get student analytics
        teacher = Teacher.query.filter_by(teacher_id=session.get("teacher_id")).first()
        score_weight = teacher.score_weight if teacher else 0.7
        attendance_weight = teacher.attendance_weight if teacher else 0.3
        
        analytics = get_student_analytics(score_weight=score_weight, attendance_weight=attendance_weight)
        student_analytics = next((s for s in analytics if s['student_id'] == student_id), None)
        
        # Get attendance records
        attendance_records = Attendance.query.filter_by(student_id=student.id).all()
        present_count = sum(1 for a in attendance_records if a.status == "Present")
        late_count = sum(1 for a in attendance_records if a.status == "Late")
        absent_count = sum(1 for a in attendance_records if a.status == "Absent")
        total_days = len(attendance_records) if attendance_records else 1
        attendance_rate = round((present_count / total_days) * 100, 2) if total_days > 0 else 0
        
        # Get scores - FIXED: Use student.student_id (string) instead of student.id
        scores = Score.query.filter_by(student_id=student.student_id).all()
        print(f"📊 Found {len(scores)} scores for student {student.student_id}")
        
        subject_scores = {}
        for score in scores:
            # FIXED: Use 'subject' instead of 'subject_name' and 'points' instead of 'score'
            if score.subject not in subject_scores:
                subject_scores[score.subject] = []
            subject_scores[score.subject].append(score.points)
        
        print(f"📚 Subject scores: {subject_scores}")
        
        subject_averages = {subject: round(sum(points) / len(points), 2) 
                          for subject, points in subject_scores.items() if points}
        
        print(f"📈 Subject averages: {subject_averages}")
        
        # Generate AI Insight with fallback
        ai_insight = ""
        ai_insight_available = False
        
        # Try OpenAI first
        try:
            print(f"🤖 Generating AI insight for {student.name}...")
            print(f"   - Attendance: {attendance_rate}%")
            print(f"   - Subjects: {subject_averages}")
            
            prompt = f"""
            You are an expert educational data analyst. Analyze the following student performance data and generate a concise, data-driven report.

            STUDENT DATA:
            - Name: {student.name}
            - Attendance Rate: {attendance_rate}%
            - Subject Scores: {subject_averages}

            TASK:
            Produce a structured analytics summary with the following sections:

            1. Overall Performance
            Summarize the student's attendance percentage and overall score trend (e.g., consistent, strong, or below average).
            Identify the strongest and weakest subjects numerically.

            2. Subject Analysis
            List each subject with its score and classify performance as:
            (Excellent: 90–100, Good: 80–89, Fair: 70–79, Needs Improvement: <70).

            3. Performance Indicators
            Calculate and present key metrics:
            • Average score across all subjects  
            • Highest and lowest subject scores  
            • Attendance classification (Excellent ≥90%, Good 80-89%, Fair 70-79%, Poor <70%)

            4. Analytical Summary
            Provide one sentence describing the overall academic standing based solely on numerical trends and comparisons.

            RULES:
            - Focus strictly on quantitative and analytical insights.
            - Avoid any personal traits, emotions, or behavioral comments.
            - Use clear, professional, and concise language.
            - Format output in plain text for email (no markdown symbols like ** or #).
            - Keep it under 300 words.
            """
            
            response = openai.chat.completions.create(
                model="gpt-4o-mini",
                messages=[{"role": "user", "content": prompt}],
                max_tokens=400,
                temperature=0.7,
            )
            
            ai_insight = response.choices[0].message.content.strip()
            if ai_insight:
                ai_insight_available = True
                print(f"✅ AI Insight generated successfully ({len(ai_insight)} chars)")
            else:
                raise Exception("Empty response from OpenAI")
        except Exception as e:
            print(f"⚠️ OpenAI failed: {str(e)}")
            print(f"📋 Using fallback AI insight generator...")
            
            # Fallback: Rule-based insight generation
            try:
                # Calculate metrics
                if subject_averages and len(subject_averages) > 0:
                    avg_score = round(sum(subject_averages.values()) / len(subject_averages), 2)
                    max_subject = max(subject_averages.items(), key=lambda x: x[1])
                    min_subject = min(subject_averages.items(), key=lambda x: x[1])
                    has_scores = True
                else:
                    avg_score = 0
                    max_subject = ("No Scores", 0)
                    min_subject = ("No Scores", 0)
                    has_scores = False
                
                # Classify attendance
                if attendance_rate >= 90:
                    attendance_class = "Excellent"
                    attendance_desc = "outstanding"
                elif attendance_rate >= 80:
                    attendance_class = "Good"
                    attendance_desc = "good"
                elif attendance_rate >= 70:
                    attendance_class = "Fair"
                    attendance_desc = "fair"
                else:
                    attendance_class = "Needs Improvement"
                    attendance_desc = "below expected standards"
                
                # Classify overall performance (only if has scores)
                if has_scores:
                    if avg_score >= 90:
                        performance_class = "Excellent"
                        performance_desc = "exceptional"
                    elif avg_score >= 80:
                        performance_class = "Good"
                        performance_desc = "strong"
                    elif avg_score >= 70:
                        performance_class = "Fair"
                        performance_desc = "satisfactory"
                    else:
                        performance_class = "Needs Improvement"
                        performance_desc = "requiring attention"
                else:
                    performance_class = "Pending"
                    performance_desc = "not yet evaluated"
                
                # Build insight text with proper HTML line breaks
                ai_insight = f"""1. OVERALL PERFORMANCE

Attendance Rate: {attendance_rate}% ({attendance_class})"""
                
                if has_scores:
                    ai_insight += f"""
Overall Academic Performance: {performance_class}
Average Score: {avg_score}%

{student.name} demonstrates {attendance_desc} attendance with a {attendance_rate}% rate. Academic performance is {performance_desc}, showing an average of {avg_score}% across all subjects."""
                else:
                    ai_insight += f"""
Overall Academic Performance: Pending Assessment
Average Score: No scores recorded yet

{student.name} demonstrates {attendance_desc} attendance with a {attendance_rate}% rate. Academic performance assessment is pending as no subject scores have been recorded yet."""
                
                ai_insight += """

2. SUBJECT ANALYSIS

"""
                
                # Add subject-by-subject analysis
                if has_scores:
                    for subject, score in sorted(subject_averages.items(), key=lambda x: x[1], reverse=True):
                        if score >= 90:
                            classification = "Excellent (90-100)"
                        elif score >= 80:
                            classification = "Good (80-89)"
                        elif score >= 70:
                            classification = "Fair (70-79)"
                        else:
                            classification = "Needs Improvement (<70)"
                        ai_insight += f"• {subject}: {score}% — {classification}\n"
                else:
                    ai_insight += "No subject scores have been recorded for this student yet. Academic assessment will be available once scores are entered into the system.\n"
                
                ai_insight += f"""
3. PERFORMANCE INDICATORS
"""
                
                if has_scores:
                    ai_insight += f"""
• Highest Performing Subject: {max_subject[0]} ({max_subject[1]}%)
• Lowest Performing Subject: {min_subject[0]} ({min_subject[1]}%)
• Overall Average Score: {avg_score}%
• Number of Subjects: {len(subject_averages)}
• Attendance Classification: {attendance_class}

4. ANALYTICAL SUMMARY

"""
                    if avg_score >= 85:
                        ai_insight += f"{student.name} is performing at a {performance_desc} level with {attendance_desc} attendance. The student demonstrates strong academic abilities and should maintain current study practices."
                    elif avg_score >= 75:
                        ai_insight += f"{student.name} shows {performance_desc} academic performance with {attendance_desc} attendance. There is potential for improvement, particularly in lower-scoring subjects."
                    elif avg_score >= 60:
                        ai_insight += f"{student.name} demonstrates {performance_desc} academic performance with {attendance_desc} attendance. Additional academic support and tutoring in weaker subjects is recommended."
                    else:
                        ai_insight += f"{student.name} requires immediate academic intervention. Performance is {performance_desc} and would significantly benefit from one-on-one tutoring and enhanced study support."
                else:
                    ai_insight += f"""
• Attendance Classification: {attendance_class}
• Academic Scores: Not yet available
• Assessment Status: Pending

4. ANALYTICAL SUMMARY

{student.name} currently has {attendance_desc} attendance ({attendance_rate}%). Once academic scores are recorded, a comprehensive performance analysis will be available. Regular attendance is crucial for academic success."""
                
                ai_insight_available = True
                print(f"✅ Fallback AI Insight generated successfully ({len(ai_insight)} chars)")
                print(f"   Has scores: {has_scores}, Avg: {avg_score}%, Attendance: {attendance_rate}%")
            except Exception as fallback_error:
                print(f"❌ Fallback generation failed: {str(fallback_error)}")
                import traceback
                traceback.print_exc()
                ai_insight = """Performance Summary

Unable to generate detailed analytics at this time due to a technical issue.

Student Information:
• Attendance and performance data is being tracked
• Please contact your teacher for personalized feedback
• This report will be updated once the system issue is resolved

Thank you for your patience."""
                ai_insight_available = True
        
        print(f"📄 AI Insight content preview: {ai_insight[:100]}...")
        
        # HTML escape the AI insight content for safe rendering
        ai_insight_escaped = html.escape(ai_insight).replace('\n', '<br>')
        
        # Create email content
        email_body = f"""
        <html>
        <head>
            <style>
                body {{ font-family: Arial, sans-serif; line-height: 1.6; color: #333; }}
                .container {{ max-width: 600px; margin: 0 auto; padding: 20px; }}
                .header {{ background-color: #2563eb; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0; }}
                .teacher-info {{ background-color: #1e40af; color: white; padding: 12px 20px; font-size: 14px; }}
                .content {{ background-color: #f9fafb; padding: 20px; border: 1px solid #e5e7eb; }}
                .section {{ margin-bottom: 20px; }}
                .section-title {{ font-size: 18px; font-weight: bold; color: #2563eb; margin-bottom: 10px; }}
                .stats-grid {{ display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-top: 10px; }}
                .stat-card {{ background: white; padding: 15px; border-radius: 8px; text-align: center; border: 1px solid #e5e7eb; }}
                .stat-value {{ font-size: 24px; font-weight: bold; margin-bottom: 5px; }}
                .stat-label {{ font-size: 14px; color: #6b7280; }}
                .present {{ color: #10b981; }}
                .late {{ color: #f59e0b; }}
                .absent {{ color: #ef4444; }}
                .subject-item {{ background: white; padding: 10px; margin: 5px 0; border-radius: 5px; border-left: 4px solid #2563eb; }}
                .ai-insight {{ background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 20px; border-radius: 8px; margin: 20px 0; }}
                .ai-insight-title {{ font-size: 20px; font-weight: bold; margin-bottom: 15px; display: flex; align-items: center; gap: 10px; }}
                .ai-insight-content {{ background: rgba(255, 255, 255, 0.95); color: #1f2937; padding: 15px; border-radius: 5px; line-height: 1.8; white-space: pre-wrap; }}
                .footer {{ text-align: center; margin-top: 20px; color: #6b7280; font-size: 12px; }}
                .teacher-signature {{ background: #f3f4f6; padding: 15px; margin-top: 20px; border-left: 4px solid #2563eb; border-radius: 5px; }}
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h1>Student Performance Report</h1>
                    <p>{datetime.now().strftime("%B %d, %Y")}</p>
                </div>
                <div class="teacher-info">
                    <strong>From:</strong> {teacher.name if teacher else 'Your Teacher'} | 
                    <strong>Email:</strong> {teacher.email if teacher else 'N/A'} | 
                    <strong>Teacher ID:</strong> {teacher.teacher_id if teacher else 'N/A'}
                </div>
                <div class="content">
                    <div class="section">
                        <h2>Student Information</h2>
                        <p><strong>Name:</strong> {student.name}</p>
                        <p><strong>Student ID:</strong> {student.student_id}</p>
                        <p><strong>College:</strong> {getattr(student, 'college', 'College of Engineering')}</p>
                        <p><strong>Department / Course:</strong> {getattr(student, 'department', 'Computer Engineering')}</p>
                        <p><strong>Grade Level:</strong> {student.grade_level}</p>
                        <p><strong>Section:</strong> {student.section}</p>
                    </div>
                    
                    <div class="section">
                        <div class="section-title">Attendance Summary</div>
                        <div class="stats-grid">
                            <div class="stat-card">
                                <div class="stat-value present">{present_count}</div>
                                <div class="stat-label">Present</div>
                            </div>
                            <div class="stat-card">
                                <div class="stat-value late">{late_count}</div>
                                <div class="stat-label">Late</div>
                            </div>
                            <div class="stat-card">
                                <div class="stat-value absent">{absent_count}</div>
                                <div class="stat-label">Absent</div>
                            </div>
                        </div>
                        <p style="text-align: center; margin-top: 15px; font-size: 18px;">
                            <strong>Attendance Rate: <span class="present">{attendance_rate}%</span></strong>
                        </p>
                    </div>
                    
                    <div class="section">
                        <div class="section-title">Subject Performance</div>
                        {"".join([f'<div class="subject-item"><strong>{subject}:</strong> {avg}%</div>' 
                                 for subject, avg in subject_averages.items()]) if subject_averages 
                         else '<p style="color: #6b7280; font-style: italic;">No scores recorded yet.</p>'}
                    </div>
                    
                    {f'''<div class="section">
                        <div class="section-title">Overall Average</div>
                        <p style="text-align: center; font-size: 24px; font-weight: bold; color: #2563eb;">
                            {student_analytics.get("average_score", "N/A") if student_analytics and student_analytics.get("average_score") else "N/A"}%
                        </p>
                    </div>''' if subject_averages else ''}
                    
                    <div class="ai-insight">
                        <div class="ai-insight-title">
                            <span style="font-size: 24px;">🤖</span>
                            AI Performance Summary
                        </div>
                        <div class="ai-insight-content">
                            {ai_insight_escaped}
                        </div>
                    </div>
                    
                    <div class="teacher-signature">
                        <p style="margin: 0 0 8px 0; font-weight: 600; color: #1f2937;">Report Generated By:</p>
                        <p style="margin: 0 0 4px 0;"><strong>Teacher:</strong> {teacher.name if teacher else 'N/A'}</p>
                        <p style="margin: 0 0 4px 0;"><strong>Email:</strong> {teacher.email if teacher else 'N/A'}</p>
                        <p style="margin: 0 0 4px 0;"><strong>Contact:</strong> {teacher.contact_info if teacher and teacher.contact_info else 'N/A'}</p>
                        <p style="margin: 8px 0 0 0; font-size: 12px; color: #6b7280;">Feel free to reach out if you have any questions about this report.</p>
                    </div>
                    
                    <div class="footer">
                        <p>This is an automated report from EduTrack Smart Classroom System</p>
                        <p>For questions or concerns, please contact your teacher at {teacher.email if teacher else 'the school'}</p>
                    </div>
                </div>
            </div>
        </body>
        </html>
        """
        
        # Email configuration
        sender_email = "edutrackclassroom@gmail.com"
        sender_password = "tgah nczm lnvj zezx"
        receiver_email = student.email
        
        if not sender_password:
            return jsonify({
                "success": False,
                "message": "Email configuration error: GMAIL_APP_PASSWORD not set"
            }), 500
        
        # Create message
        message = MIMEMultipart("alternative")
        teacher_name = teacher.name if teacher else "Your Teacher"
        message["Subject"] = f"Performance Report - {student.name} (from {teacher_name})"
        message["From"] = f"{teacher_name} <{sender_email}>" if teacher else sender_email
        message["To"] = receiver_email
        message["Reply-To"] = teacher.email if teacher else sender_email
        
        # Attach HTML content
        html_part = MIMEText(email_body, "html")
        message.attach(html_part)
        
        # Send email using Gmail SMTP
        try:
            with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
                server.login(sender_email, sender_password)
                server.sendmail(sender_email, receiver_email, message.as_string())
            
            return jsonify({
                "success": True, 
                "message": f"Report sent successfully to {receiver_email}"
            })
        
        except smtplib.SMTPAuthenticationError:
            return jsonify({
                "success": False, 
                "message": "Email authentication failed. Please check email credentials."
            }), 500
        except Exception as email_error:
            return jsonify({
                "success": False, 
                "message": f"Failed to send email: {str(email_error)}"
            }), 500
            
    except Exception as e:
        return jsonify({
            "success": False, 
            "message": f"Error generating report: {str(e)}"
        }), 500



@app.route("/stop-face-recognition", methods=["POST"])
def stop_face_recognition():
    global recognition_active, camera, camera_initialized
    recognition_active = False
    
    # Release camera when face recognition stops
    if camera:
        camera.release()
        camera = None
        camera_initialized = False
    
    return jsonify({"success": True, "message": "Face recognition stopped"})


def mark_attendance(student_id, student_name):
    """Mark attendance for recognized student"""
    try:
        today = datetime.now().date()
        
        # Check if attendance already marked today
        existing_attendance = Attendance.query.filter_by(
            student_id=student_id, 
            date=today
        ).first()
        
        if not existing_attendance:
            # Create new attendance record
            new_attendance = Attendance(
                student_id=student_id,
                date=today,
                status="Present",
                time_in=datetime.now().time()
            )
            db.session.add(new_attendance)
            db.session.commit()
            print(f"✅ Attendance marked for {student_name}")
        
    except Exception as e:
        print(f"❌ Error marking attendance for {student_name}: {e}")
        

@app.route("/set-current-class", methods=["POST"])
def set_current_class():
    data = request.get_json()
    session["current_college"] = data.get("college", "")
    session["current_department"] = data.get("department", "")
    session["current_grade"] = data.get("grade", "")
    session["current_section"] = data.get("section", "")
    session["current_subject"] = data.get("subject", "")
    session["current_class_index"] = data.get("index", 1)  # default to 1 if not provided
    return jsonify({"success": True})

@app.route("/get-current-class")
def get_current_class():
    return jsonify({
        "college": session.get("current_college", ""),
        "department": session.get("current_department", ""),
        "grade": session.get("current_grade", ""),
        "section": session.get("current_section", ""),
        "subject": session.get("current_subject", ""),
        "index": session.get("current_class_index", 1)
    })

@app.route("/face_recognize")
def face_recognize():
    teacher = _get_current_teacher_from_session()
    if teacher:
        students = _get_teacher_students(teacher)
    else:
        students = Student.query.all()
    return render_template("face_recognize.html", students=students)




@app.route("/get-recognized-students")
def get_recognized_students():
    """Get list of recently recognized students"""
    global recognized_students
    
    students_list = []
    for student_id, data in recognized_students.items():
        students_list.append({
            'student_id': student_id,
            'name': data['name'],
            'confidence': round(data['confidence'], 2),
            'last_seen': datetime.fromtimestamp(data['last_seen']).strftime('%H:%M:%S')
        })
    
    return jsonify(students_list)


@app.route("/quick-stats")
def get_quick_stats():
    try:
        today = date.today()

        grade = request.args.get("grade")
        section = request.args.get("section")
        subject = request.args.get("subject")

        teacher = _get_current_teacher_from_session()
        teacher_scope = _build_teacher_scope_condition(teacher) if teacher else None

        if teacher and teacher_scope is None:
            return jsonify({
                "active_students": 0,
                "active_students_change": 0,
                "average_engagement": 0,
                "average_engagement_change": 0,
                "needs_assistance": 0,
                "needs_assistance_change": 0,
                "present": 0,
                "total": 0,
                "attendance_percent": 0
            })

        students_query = db.session.query(Student)

        if teacher_scope is not None:
            students_query = students_query.filter(teacher_scope)

        if grade:
            students_query = students_query.filter(Student.grade_level == grade)
        if section:
            students_query = students_query.filter(Student.section == section)

        students_in_class = students_query.all()
        student_ids = [s.id for s in students_in_class]

        if not student_ids:
            return jsonify({
                "active_students": 0,
                "active_students_change": 0,
                "average_engagement": 0,
                "average_engagement_change": 0,
                "needs_assistance": 0,
                "needs_assistance_change": 0,
                "present": 0,
                "total": 0,
                "attendance_percent": 0
            })

        total_students = len(student_ids)

        active_students = (
            db.session.query(func.count(Attendance.id))
            .filter(
                Attendance.student_id.in_(student_ids),
                Attendance.status == "Present",
                func.date(Attendance.date) == today
            )
            .scalar()
            or 0
        )
        active_students_change = 5

        avg_engagement_query = db.session.query(func.avg(Score.points)).filter(
            Score.student_id.in_(student_ids)
        )

        if subject:
            avg_engagement_query = avg_engagement_query.filter(Score.subject == subject)

        avg_engagement = avg_engagement_query.scalar() or 0
        avg_engagement = round(avg_engagement, 2)
        avg_engagement_change = -2

        low_performers = (
            db.session.query(Student.student_id)
            .join(Score, Score.student_id == Student.student_id)
            .filter(Student.id.in_(student_ids))
            .group_by(Student.student_id)
            .having(func.avg(Score.points) < 70)
            .count()
        )
        needs_assistance_change = 1

        total_attendance_today = (
            db.session.query(func.count(Attendance.id))
            .filter(
                Attendance.student_id.in_(student_ids),
                func.date(Attendance.date) == today
            )
            .scalar()
            or 0
        )

        present_today = (
            db.session.query(func.count(Attendance.id))
            .filter(
                Attendance.student_id.in_(student_ids),
                Attendance.status == "Present",
                func.date(Attendance.date) == today
            )
            .scalar()
            or 0
        )

        attendance_percent = (
            round((present_today / total_students) * 100, 2)
            if total_students > 0 else 0
        )

        quick_stats = {
            "active_students": active_students,
            "active_students_change": active_students_change,
            "average_engagement": avg_engagement,
            "average_engagement_change": avg_engagement_change,
            "needs_assistance": low_performers,
            "needs_assistance_change": needs_assistance_change,
            "present": present_today,
            "total": total_students,
            "attendance_percent": attendance_percent,
        }

        return jsonify(quick_stats)

    except Exception as e:
        print("❌ Error generating quick stats:", e)
        return jsonify({"error": str(e)}), 500


DEFAULT_RECITATION_FORMULA = "raw_average"
DEFAULT_ATTENDANCE_FORMULA = "(present_count + 0.5 * late_count) / max(total_days, 1) * 100"


def _get_or_create_teacher_formula_settings(teacher):
    if not teacher:
        return None

    settings = TeacherFormulaSettings.query.filter_by(teacher_id=teacher.teacher_id).first()
    if settings:
        return settings

    system_formula = SystemFormulaSettings.query.first()
    default_recitation = system_formula.recitation_formula if system_formula else DEFAULT_RECITATION_FORMULA
    default_attendance = system_formula.attendance_formula if system_formula else DEFAULT_ATTENDANCE_FORMULA

    settings = TeacherFormulaSettings(
        teacher_id=teacher.teacher_id,
        recitation_formula=default_recitation,
        attendance_formula=default_attendance,
    )
    db.session.add(settings)
    db.session.commit()
    return settings


def _safe_formula_eval(node, variables):
    if isinstance(node, ast.Expression):
        return _safe_formula_eval(node.body, variables)

    if isinstance(node, ast.Constant):
        if isinstance(node.value, (int, float)):
            return float(node.value)
        raise ValueError("Only numeric constants are allowed")

    if isinstance(node, ast.Name):
        if node.id in variables:
            return float(variables[node.id])
        raise ValueError(f"Unknown variable: {node.id}")

    if isinstance(node, ast.BinOp):
        left = _safe_formula_eval(node.left, variables)
        right = _safe_formula_eval(node.right, variables)

        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        if isinstance(node.op, ast.Div):
            return left / right
        if isinstance(node.op, ast.Mod):
            return left % right
        raise ValueError("Unsupported operation")

    if isinstance(node, ast.UnaryOp):
        operand = _safe_formula_eval(node.operand, variables)
        if isinstance(node.op, ast.UAdd):
            return +operand
        if isinstance(node.op, ast.USub):
            return -operand
        raise ValueError("Unsupported unary operation")

    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        func_name = node.func.id
        args = [_safe_formula_eval(arg, variables) for arg in node.args]

        if func_name == "min":
            return min(args)
        if func_name == "max":
            return max(args)
        if func_name == "round":
            if len(args) == 1:
                return round(args[0])
            if len(args) == 2:
                return round(args[0], int(args[1]))
            raise ValueError("round() supports 1 or 2 arguments")
        if func_name == "abs":
            if len(args) != 1:
                raise ValueError("abs() expects 1 argument")
            return abs(args[0])

    raise ValueError("Unsupported expression")


def _evaluate_teacher_formula(expression, variables, fallback=0.0):
    if not expression or not str(expression).strip():
        return float(fallback)

    parsed = ast.parse(str(expression).strip(), mode="eval")
    result = _safe_formula_eval(parsed, variables)
    if not isinstance(result, (int, float)):
        return float(fallback)
    return float(result)


def _clamp_grade(value):
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return 0.0
    return round(max(0.0, min(100.0, numeric)), 2)

@app.route("/top-students-data")
def top_students_data():
    try:
        # Get optional filters from request
        grade = request.args.get('grade', '')
        section = request.args.get('section', '')
        subject = request.args.get('subject', '')

        teacher = _get_current_teacher_from_session()
        teacher_class_pairs = _get_teacher_class_pairs(teacher) if teacher else None

        if teacher and not teacher_class_pairs:
            return jsonify([])

        if teacher and grade and section:
            requested_pair = (_normalize_class_value(grade), _normalize_class_value(section))
            allowed_pairs = {
                (
                    _normalize_class_value(scope.get("grade")),
                    _normalize_class_value(scope.get("section")),
                )
                for scope in teacher_class_pairs
            }
            if requested_pair not in allowed_pairs:
                return jsonify([])
        
        # Fetch analytics with current filters
        analytics = get_student_analytics(grade=grade, section=section, subject=subject)

        if teacher_class_pairs is not None:
            allowed_pairs = {
                (
                    _normalize_class_value(scope.get("grade")),
                    _normalize_class_value(scope.get("section")),
                )
                for scope in teacher_class_pairs
            }
            analytics = [
                s for s in analytics
                if (
                    _normalize_class_value(s.get("grade_level")),
                    _normalize_class_value(s.get("section"))
                ) in allowed_pairs
            ]

        if not analytics:
            return jsonify([])

        formula_settings = _get_or_create_teacher_formula_settings(teacher)
        recitation_formula = (
            formula_settings.recitation_formula
            if formula_settings
            else DEFAULT_RECITATION_FORMULA
        )
        attendance_formula = (
            formula_settings.attendance_formula
            if formula_settings
            else DEFAULT_ATTENDANCE_FORMULA
        )

        # Keep recitation and attendance grades separate for reports.
        for s in analytics:
            raw_subject_scores = s.get("raw_subject_scores") or {}
            raw_values = [float(v) for v in raw_subject_scores.values() if isinstance(v, (int, float))]
            raw_average = round(sum(raw_values) / len(raw_values), 2) if raw_values else 0

            subject_totals = s.get("subject_totals") or {}
            total_points = sum(float(v) for v in subject_totals.values() if isinstance(v, (int, float)))
            s["total_points"] = round(total_points, 2)

            subject_counts = s.get("subject_counts") or {}
            score_entries = sum(int(v) for v in subject_counts.values() if isinstance(v, (int, float)))

            present_count = int(s.get("present_count") or 0)
            late_count = int(s.get("late_count") or 0)
            absent_count = int(s.get("absent_count") or 0)
            total_days = present_count + late_count + absent_count
            attendance_rate = float(s.get("attendance") or 0)

            recitation_vars = {
                "raw_average": raw_average,
                "total_points": total_points,
                "score_entries": score_entries,
                "subject_count": len(raw_values),
            }
            attendance_vars = {
                "attendance_rate": attendance_rate,
                "present_count": present_count,
                "late_count": late_count,
                "absent_count": absent_count,
                "total_days": total_days,
            }

            s["recitation_grade"] = _clamp_grade(
                _evaluate_teacher_formula(recitation_formula, recitation_vars, fallback=raw_average)
            )
            s["attendance_grade"] = _clamp_grade(
                _evaluate_teacher_formula(attendance_formula, attendance_vars, fallback=attendance_rate)
            )

        # Get top 3 students by summed score points only.
        top_students = sorted(
            analytics,
            key=lambda x: (
                -float(x.get("total_points", 0) or 0),
                str(x.get("last_name", "")).lower(),
                str(x.get("first_name", "")).lower(),
            )
        )[:3]

        response = []
        for idx, s in enumerate(top_students, start=1):
            first = s.get("first_name", "")
            middle = s.get("middle_initial", "")
            last = s.get("last_name", "")
            name = f"{first} {middle + '. ' if middle else ''}{last}".strip()

            photo_path = s.get("image", "")

            if photo_path:
                if not (photo_path.startswith("/static/") or photo_path.startswith("http")):
                    photo_path = f"/static/uploads/{photo_path}"
            else:
                photo_path = ""

            response.append({
                "rank": idx,
                "name": name,
                "attendance": round(s.get("attendance", 0), 2),
                "average_score": round(s.get("average_score", 0), 2),
                "recitation_grade": s.get("recitation_grade", 0),
                "attendance_grade": s.get("attendance_grade", 0),
                "performance": s.get("recitation_grade", 0),
                "total_points": s.get("total_points", 0),
                "photo": photo_path,
                "college": s.get("college", "College of Engineering"),
                "department": s.get("department", "Computer Engineering"),
                "grade": s.get("grade_level", ""),
                "section": s.get("section", ""),
                "subject": subject if subject else "Overall",
                "subject_scores": s.get("subject_scores", {})
            })

        return jsonify(response)

    except Exception as e:
        print("❌ Error generating top students:", e)
        return jsonify({"error": str(e)}), 500

@app.route("/login-rfid", methods=["POST"])
def login_rfid():
    data = request.get_json()
    rfid_code = data.get("rfid_code")

    teacher = Teacher.query.filter_by(rfid_code=rfid_code).first()

    if teacher:
        session["teacher_id"] = teacher.teacher_id
        session["teacher_name"] = teacher.name
        session["role"] = "teacher"
        session["teacher_email"] = teacher.email
        return jsonify({"success": True, "redirect": "/dashboard"})
    
    return jsonify({"success": False, "message": "Invalid RFID card"})

@app.route("/save-points", methods=["POST"])
def save_points():
    try:
        data = request.get_json()

        student = Student.query.filter_by(student_id=data.get("student_id")).first()
        if not student:
            return jsonify({"success": False, "message": "Student not found"}), 404
        if not _teacher_can_access_student(student):
            return jsonify({"success": False, "message": "Unauthorized student access"}), 403

        raw_date = data.get("date")
        if raw_date.endswith("Z"):
            raw_date = raw_date.replace("Z", "+00:00")
        parsed_date = datetime.fromisoformat(raw_date)

        score = Score(
            student_id=data["student_id"],
            subject=data["subject"],
            points=int(data["points"]),
            date=parsed_date
        )

        db.session.add(score)
        db.session.commit()

        return jsonify({"success": True, "message": "Points saved!"})

    except Exception as e:
        print("❌ Error in /save-points:", str(e))
        return jsonify({"success": False, "message": str(e)}), 400


@app.route('/api/live-recitation-points', methods=['GET'])
def live_recitation_points():
    """Return accumulated recitation points per student for live monitoring."""
    try:
        section = (request.args.get('section') or '').strip()
        subject = (request.args.get('subject') or '').strip()
        date_param = (request.args.get('date') or '').strip()

        target_date = date.today()
        if date_param:
            try:
                target_date = datetime.strptime(date_param, '%Y-%m-%d').date()
            except ValueError:
                return jsonify({'success': False, 'message': 'Invalid date format. Use YYYY-MM-DD.'}), 400

        query = (
            db.session.query(
                Student.student_id.label('student_id'),
                Student.first_name.label('first_name'),
                Student.middle_initial.label('middle_initial'),
                Student.last_name.label('last_name'),
                Student.section.label('section'),
                func.sum(Score.points).label('total_points'),
                func.max(Score.date).label('last_awarded_at')
            )
            .join(Student, Student.student_id == Score.student_id)
            .filter(func.date(Score.date) == target_date)
        )

        if subject:
            query = query.filter(Score.subject == subject)

        if section and section.lower() != 'all':
            query = query.filter(Student.section == section)

        teacher = _get_current_teacher_from_session()
        teacher_scope = _build_teacher_scope_condition(teacher) if teacher else None
        if teacher and teacher_scope is None:
            return jsonify({'success': True, 'rows': [], 'total_students': 0, 'date': str(target_date)})
        if teacher_scope is not None:
            query = query.filter(teacher_scope)

        rows = (
            query
            .group_by(
                Student.student_id,
                Student.first_name,
                Student.middle_initial,
                Student.last_name,
                Student.section
            )
            .order_by(func.sum(Score.points).desc(), Student.last_name.asc(), Student.first_name.asc())
            .all()
        )

        response_rows = []
        for row in rows:
            middle = f" {row.middle_initial}." if row.middle_initial else ''
            response_rows.append({
                'student_id': row.student_id,
                'name': f"{row.first_name}{middle} {row.last_name}".strip(),
                'section': row.section,
                'total_points': int(row.total_points or 0),
                'last_awarded_at': row.last_awarded_at.isoformat() if row.last_awarded_at else None,
            })

        return jsonify({
            'success': True,
            'rows': response_rows,
            'total_students': len(response_rows),
            'date': str(target_date),
            'section': section,
            'subject': subject,
        })

    except Exception as e:
        return jsonify({'success': False, 'message': str(e)}), 500

@app.route("/chart-data")
def get_chart_data():
    college = request.args.get("college", "").strip()
    department = request.args.get("department", "").strip()
    grade = request.args.get("grade", "").strip()
    section = request.args.get("section", "").strip()
    sdate = request.args.get("sdate", "").strip()
    edate = request.args.get("edate", "").strip()
    filter_by_college = college and college.lower() != "all"
    filter_by_department = department and department.lower() != "all"
    filter_by_grade = grade and grade.lower() != "all"
    filter_by_section = section and section.lower() != "all"

    teacher = _get_current_teacher_from_session()
    teacher_scope = _build_teacher_scope_condition(teacher) if teacher else None

    def empty_chart_payload():
        return {
            "attendance": {"labels": [], "values": []},
            "scores": {"labels": [], "values": []},
            "average": {"labels": [], "values": []},
            "metric": {"labels": [], "values": []},
            "correlation": {"labels": [], "values": []},
            "attendance_trend": {"labels": [], "values": []},
            "summary": {"total_students": 0, "total_present": 0},
        }

    if teacher and teacher_scope is None:
        return jsonify(empty_chart_payload())

    def safe_filter(query, model):
        if teacher_scope is not None:
            query = query.filter(teacher_scope)
        if filter_by_college:
            query = query.filter(Student.college == college)
        if filter_by_department:
            query = query.filter(Student.department == department)
        if filter_by_grade:
            query = query.filter(Student.grade_level == grade)
        if filter_by_section:
            query = query.filter(Student.section == section)
        return query
    
    def date_filter(query, date_column):
        """Apply date filtering if sdate and edate are provided"""
        if sdate:
            query = query.filter(date_column >= sdate)
        if edate:
            query = query.filter(date_column <= edate)
        return query

    try:
        attendance_query = (
            db.session.query(
                Student.id,
                Student.first_name,
                Student.middle_initial,
                Student.last_name,
                func.count(
                    case((Attendance.status == "Present", 1))
                ).label("present_count"),
            )
            .outerjoin(Attendance, Attendance.student_id == Student.id)
        )
        attendance_query = safe_filter(attendance_query, Student)
        attendance_query = date_filter(attendance_query, Attendance.date)
        attendance_data = attendance_query.group_by(Student.id).all()

        attendance_labels = [
            f"{s.first_name} {s.middle_initial + '. ' if s.middle_initial else ''}{s.last_name}"
            for s in attendance_data
        ]
        attendance_values = [s.present_count or 0 for s in attendance_data]

        scores_query = (
            db.session.query(
                Score.subject,
                func.avg(Score.points).label("avg_score"),
            )
            .join(Student, Student.student_id == Score.student_id)
        )
        scores_query = safe_filter(scores_query, Student)
        scores_query = date_filter(scores_query, Score.date)
        scores_data = scores_query.group_by(Score.subject).all()

        score_labels = [s.subject for s in scores_data]
        score_values = [round(s.avg_score or 0, 2) for s in scores_data]

        average_query = (
            db.session.query(
                Student.grade_level,
                Student.section,
                func.avg(Score.points).label("avg_score"),
            )
            .join(Score, Score.student_id == Student.student_id)
        )
        average_query = safe_filter(average_query, Student)
        average_query = date_filter(average_query, Score.date)
        average_data = average_query.group_by(Student.grade_level, Student.section).all()

        average_labels = [f"{a.grade_level}-{a.section}" for a in average_data]
        average_values = [round(a.avg_score or 0, 2) for a in average_data]

        metric_query = (
            db.session.query(
                func.strftime("%W", Score.date).label("week_number"),
                func.sum(Score.points).label("total_points"),
            )
            .join(Student, Student.student_id == Score.student_id)
        )
        metric_query = safe_filter(metric_query, Student)
        metric_query = date_filter(metric_query, Score.date)
        metric_data = metric_query.group_by("week_number").order_by("week_number").all()

        metric_labels = [f"Week {int(m.week_number) + 1}" for m in metric_data]
        metric_values = [m.total_points or 0 for m in metric_data]

        correlation_query = (
            db.session.query(
                Student.id,
                Student.first_name,
                Student.middle_initial,
                Student.last_name,
                func.avg(Score.points).label("avg_score"),
                func.count(
                    case((Attendance.status == "Present", 1))
                ).label("attendance_count"),
            )
            .outerjoin(Score, Score.student_id == Student.student_id)
            .outerjoin(Attendance, Attendance.student_id == Student.id)
        )
        correlation_query = safe_filter(correlation_query, Student)
        # Apply date filtering to both Score and Attendance
        if sdate:
            correlation_query = correlation_query.filter(
                or_(Score.date >= sdate, Attendance.date >= sdate, Score.date.is_(None), Attendance.date.is_(None))
            )
        if edate:
            correlation_query = correlation_query.filter(
                or_(Score.date <= edate, Attendance.date <= edate, Score.date.is_(None), Attendance.date.is_(None))
            )
        correlation_data = correlation_query.group_by(Student.id).all()

        correlation_labels = [
            f"{s.first_name} {s.middle_initial + '. ' if s.middle_initial else ''}{s.last_name}"
            for s in correlation_data
        ]
        correlation_values = [
            round(((s.avg_score or 0) * 0.7) + ((s.attendance_count or 0) * 0.3), 2)
            for s in correlation_data
        ]

        attendance_trend_query = (
            db.session.query(
                func.strftime("%W", Attendance.date).label("week_number"),
                func.count(
                    case((Attendance.status == "Present", 1))
                ).label("present_count"),
            )
            .join(Student, Student.id == Attendance.student_id)
        )
        attendance_trend_query = safe_filter(attendance_trend_query, Student)
        attendance_trend_query = date_filter(attendance_trend_query, Attendance.date)
        attendance_trend_data = attendance_trend_query.group_by("week_number").order_by("week_number").all()

        attendance_trend_labels = [f"Week {int(a.week_number) + 1}" for a in attendance_trend_data]
        attendance_trend_values = [a.present_count or 0 for a in attendance_trend_data]

        total_students_query = db.session.query(func.count(Student.id))
        total_present_query = (
            db.session.query(func.count(Attendance.id))
            .join(Student, Student.id == Attendance.student_id)
            .filter(Attendance.status == "Present")
        )

        if teacher_scope is not None:
            total_students_query = total_students_query.filter(teacher_scope)
            total_present_query = total_present_query.filter(teacher_scope)

        if filter_by_section:
            total_students_query = total_students_query.filter(Student.section == section)
            total_present_query = total_present_query.filter(Student.section == section)
        
        # Apply date filtering to total_present_query
        if sdate:
            total_present_query = total_present_query.filter(Attendance.date >= sdate)
        if edate:
            total_present_query = total_present_query.filter(Attendance.date <= edate)

        total_students = total_students_query.scalar() or 0
        total_present = total_present_query.scalar() or 0

        chart_data = {
            "attendance": {"labels": attendance_labels, "values": attendance_values},
            "scores": {"labels": score_labels, "values": score_values},
            "average": {"labels": average_labels, "values": average_values},
            "metric": {"labels": metric_labels, "values": metric_values},
            "correlation": {"labels": correlation_labels, "values": correlation_values},
            "attendance_trend": {"labels": attendance_trend_labels, "values": attendance_trend_values},
            "summary": {"total_students": total_students, "total_present": total_present},
        }

        return jsonify(chart_data)

    except SQLAlchemyError as e:
        db.session.rollback()
        return jsonify({"error": "Database error", "details": str(e)}), 500

    except Exception as e:
        return jsonify({"error": "Unexpected error", "details": str(e)}), 500
    

# AI Insights - Configure OpenAI API key from environment variable
# Set your API key as environment variable: OPENAI_API_KEY
openai.api_key = os.getenv("OPENAI_API_KEY")

def generate_mock_insight(name, attendance, subjects):
    """Generate insightful feedback without OpenAI API"""
    
    # Calculate subject metrics
    scores = list(subjects.values()) if subjects else []
    avg_score = round(sum(scores) / len(scores), 2) if scores else 0
    highest_subject = max(subjects.items(), key=lambda x: x[1]) if subjects else ("N/A", 0)
    lowest_subject = min(subjects.items(), key=lambda x: x[1]) if subjects else ("N/A", 0)
    
    # Classify performance levels
    def classify_score(score):
        if score >= 90: return "Excellent"
        elif score >= 80: return "Good"
        elif score >= 70: return "Fair"
        else: return "Needs Improvement"
    
    def classify_attendance(att):
        if att >= 90: return "Excellent"
        elif att >= 80: return "Good"
        elif att >= 70: return "Fair"
        else: return "Poor"
    
    # Build the insight report
    insight = f"**Overall Performance**\n\n"
    insight += f"{name} demonstrates a {classify_score(avg_score).lower()} academic performance with an average score of {avg_score}% across all subjects. "
    insight += f"Attendance rate is {attendance}% ({classify_attendance(attendance)}). "
    
    if subjects:
        insight += f"Academic strength is in {highest_subject[0]} ({highest_subject[1]}%), while {lowest_subject[0]} ({lowest_subject[1]}%) requires additional attention.\n\n"
    
    # Subject Analysis
    insight += f"**Subject Analysis**\n\n"
    if subjects:
        for subject, score in sorted(subjects.items(), key=lambda x: x[1], reverse=True):
            classification = classify_score(score)
            insight += f"• **{subject}**: {score}% - {classification}\n"
    else:
        insight += "• No subject data available for analysis.\n"
    
    # Performance Indicators
    insight += f"\n**Performance Indicators**\n\n"
    insight += f"• Average Score: {avg_score}%\n"
    if subjects:
        insight += f"• Highest Subject: {highest_subject[0]} ({highest_subject[1]}%)\n"
        insight += f"• Lowest Subject: {lowest_subject[0]} ({lowest_subject[1]}%)\n"
    insight += f"• Attendance Classification: {classify_attendance(attendance)}\n"
    
    # Recommendations
    insight += f"\n**Analytical Summary**\n\n"
    
    if avg_score >= 85 and attendance >= 85:
        insight += f"{name} shows strong overall academic performance with consistent attendance, positioning them in the high-performing category."
    elif avg_score >= 75 and attendance >= 75:
        insight += f"{name} maintains satisfactory academic standing with regular attendance, showing potential for further improvement."
    elif avg_score < 75 or attendance < 75:
        insight += f"{name} would benefit from targeted academic support and improved attendance to enhance overall performance."
    else:
        insight += f"{name} shows varied performance across metrics, requiring focused attention on identified weak areas."
    
    if subjects and (highest_subject[1] - lowest_subject[1]) > 20:
        insight += f" Notable performance gap of {round(highest_subject[1] - lowest_subject[1], 1)}% between strongest and weakest subjects suggests need for balanced focus."
    
    return insight

@app.route("/generate_student_insight", methods=["POST"])
def generate_student_insight():
    data = request.get_json()

    name = data.get("name", "Student")
    attendance = data.get("attendance", "N/A")
    subjects = data.get("subjects", {})

   
    prompt = f"""
    You are an expert educational data analyst. Analyze the following student performance data and generate a concise, data-driven report.

    STUDENT DATA:
    - Name: {name}
    - Attendance Rate: {attendance}%
    - Subject Scores: {subjects}

    TASK:
    Produce a structured analytics summary with the following sections:

    1. **Overall Performance**
    - Summarize the student’s attendance percentage and overall score trend (e.g., consistent, strong, or below average).
    - Identify the strongest and weakest subjects numerically.

    2. **Subject Analysis**
    - List each subject with its score and classify performance as:
        (Excellent: 90–100, Good: 80–89, Fair: 70–79, Needs Improvement: <70).

    3. **Performance Indicators**
    - Calculate and present key metrics:
        • Average score across all subjects  
        • Highest and lowest subject scores  
        • Attendance classification:  
        - Excellent ≥ 90%  
        - Good 80–89%  
        - Fair 70–79%  
        - Poor < 70%

    4. **Analytical Summary**
    - Provide one sentence describing the overall academic standing based solely on numerical trends and comparisons.

    RULES:
    - Focus strictly on quantitative and analytical insights.
    - Avoid any personal traits, emotions, or behavioral comments.
    - Use clear, professional, and concise language.
    - Format output in markdown for readability.
    """
    try:
        response = openai.chat.completions.create(
            model="gpt-4o-mini",
            messages=[{"role": "user", "content": prompt}],
            max_tokens=300,
            temperature=0.7,
        )

        feedback = response.choices[0].message.content.strip()
        return jsonify({"insight": feedback})

    except Exception as e:
        print(f"⚠️ OpenAI API failed ({str(e)}), using mock response fallback")
        # Generate intelligent mock response when OpenAI is unavailable
        mock_feedback = generate_mock_insight(name, attendance, subjects)
        return jsonify({"insight": mock_feedback})

@app.route("/get-student/<student_id>")
def get_student(student_id):
    student = Student.query.filter_by(student_id=student_id).first()
    today = datetime.now().date()

    if student and not _teacher_can_access_student(student):
        return jsonify({"success": False, "message": "Access denied"}), 403
    
    if student:
        # Check today's attendance
        attendance = Attendance.query.filter_by(student_id=student.id, date=today).first()
        is_present = attendance.status == "Present" if attendance else False

        return jsonify({
            "success": True,
            "student_name": f"{student.first_name} {student.last_name}",
            "is_present": is_present  # <-- new field
        })
    
    return jsonify({"success": False})

# Initialize face system in tracking-first mode:
# quick bbox tracking for all faces, recognition only for new/unknown crops.
face_system = face_system.FaceRecognitionSystem(
    fast_mode=True,
    detection_interval=4,
    detection_resize=640  # OPTIMIZED: was 3840 (10x smaller = faster detection)
)

# Lock for thread safety
system_lock = threading.Lock()
# Per-camera locks for parallel processing (avoids serialization bottleneck)
system_lock_A = threading.Lock()
system_lock_B = threading.Lock()
# WebSocket send lock (ensure thread-safe writes to client)
ws_send_lock = threading.Lock()

# Predefined sections
DEFAULT_SECTIONS = []  # Your hardcoded defaults

def get_all_sections_with_defaults():
    """Get all sections including defaults, efficiently"""
    # Start with default sections
    all_sections = set(DEFAULT_SECTIONS)
    
    # Query only the assigned_classes column (more efficient)
    teachers = Teacher.query.with_entities(Teacher.assigned_classes).all()
    
    for teacher_data in teachers:
        if teacher_data.assigned_classes:
            try:
                classes = json.loads(teacher_data.assigned_classes)
                for class_info in classes:
                    section = class_info.get('section')
                    if section:
                        all_sections.add(section)
            except (json.JSONDecodeError, TypeError):
                continue
    
    return sorted(list(all_sections))


@app.route('/api/teacher/pending-face-enrollments', methods=['GET'])
def get_teacher_pending_face_enrollments():
    """Students assigned to the logged-in teacher that still need face enrollment."""
    try:
        if session.get("role") != "teacher":
            return jsonify({"success": False, "message": "Unauthorized"}), 401

        teacher_id = session.get("teacher_id")
        teacher = Teacher.query.filter_by(teacher_id=teacher_id).first()
        if not teacher:
            return jsonify({"success": False, "message": "Teacher not found"}), 404

        students = _get_teacher_students(teacher)
        selected_scope = _get_selected_teacher_class_from_session()
        registered_ids = _get_registered_face_ids()

        pending_students = []
        for student in students:
            if _normalize_class_value(selected_scope.get("section")) and not _student_matches_selected_class(student, selected_scope):
                continue

            if student.student_id in registered_ids:
                continue

            pending_students.append({
                "id": student.id,
                "student_id": student.student_id,
                "name": student.name,
                "college": getattr(student, "college", "College of Engineering"),
                "department": getattr(student, "department", "Computer Engineering"),
                "grade_level": student.grade_level,
                "section": student.section,
                "strand": student.section,
                "image_url": f"/static/uploads/{student.image}" if student.image else "",
            })

        pending_students.sort(key=lambda s: (s["grade_level"], s["section"], s["name"]))

        return jsonify({
            "success": True,
            "count": len(pending_students),
            "students": pending_students
        })
    except Exception as e:
        return jsonify({"success": False, "message": str(e), "students": []}), 500


@app.route('/teacher/enroll-face/<student_id>', methods=['GET'])
def teacher_enroll_face(student_id):
    """Entry point for teacher-controlled face enrollment with class-level restriction."""
    if session.get("role") != "teacher":
        return redirect(url_for("index"))

    teacher = Teacher.query.filter_by(teacher_id=session.get("teacher_id")).first()
    if not teacher:
        flash("Teacher account not found.", "error")
        return redirect(url_for("index"))

    student = Student.query.filter_by(student_id=student_id).first()
    if not student:
        flash("Student not found.", "error")
        return redirect(url_for("dashboard"))

    teacher_class_pairs = _get_teacher_class_pairs(teacher)
    if not _student_matches_teacher_classes(student, teacher_class_pairs):
        flash("You are not allowed to enroll face data for this student.", "error")
        return redirect(url_for("dashboard"))

    if student.student_id in _get_registered_face_ids():
        flash("This student already has a registered face.", "info")
        return redirect(url_for("dashboard"))

    session['teacher_enrollment_target'] = {
        'student_id': student.student_id,
        'name': student.name,
        'section': student.section,
        'grade_level': student.grade_level,
        'teacher_id': teacher.teacher_id
    }

    return redirect(url_for('register_page', teacher_mode=1))


@app.route('/register')
def register_page():
    prefill_name = request.args.get('name', '')
    prefill_student_id = request.args.get('student_id', '')
    prefill_section = request.args.get('section', '')
    lock_enrollment_target = False

    teacher_mode = request.args.get('teacher_mode') == '1'
    if session.get("role") == "teacher" and not teacher_mode:
        flash("Please start face enrollment from your pending student list.", "error")
        return redirect(url_for('dashboard'))

    if teacher_mode and session.get("role") == "teacher":
        target = session.get('teacher_enrollment_target')
        if not target:
            flash("Please choose a student from your pending enrollment list.", "error")
            return redirect(url_for('dashboard'))

        if target.get('teacher_id') != session.get('teacher_id'):
            flash("Enrollment session mismatch. Please try again.", "error")
            return redirect(url_for('dashboard'))

        prefill_name = target.get('name', '')
        prefill_student_id = target.get('student_id', '')
        prefill_section = target.get('section', '')
        lock_enrollment_target = True

    return render_template(
        'face_register.html',
        prefill_name=prefill_name,
        prefill_student_id=prefill_student_id,
        prefill_section=prefill_section,
        lock_enrollment_target=lock_enrollment_target
    )

@app.route('/recognize')
def recognize_page():
    return render_template('recognize.html')

# ====================================================
# TEACHER SETTINGS API
# ====================================================
@app.route('/api/teacher/settings', methods=['GET'])
def get_teacher_settings():
    """Get current teacher's formula settings."""
    try:
        teacher_id = session.get('teacher_id')
        if not teacher_id:
            return jsonify({'success': False, 'message': 'Not logged in'}), 401
        
        teacher = Teacher.query.filter_by(teacher_id=teacher_id).first()
        if not teacher:
            return jsonify({'success': False, 'message': 'Teacher not found'}), 404

        formula_settings = _get_or_create_teacher_formula_settings(teacher)
        
        return jsonify({
            'success': True,
            'settings': {
                'score_weight': teacher.score_weight,
                'attendance_weight': teacher.attendance_weight,
                'recitation_formula': formula_settings.recitation_formula if formula_settings else DEFAULT_RECITATION_FORMULA,
                'attendance_formula': formula_settings.attendance_formula if formula_settings else DEFAULT_ATTENDANCE_FORMULA,
            }
        })
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)}), 500

@app.route('/api/teacher/settings', methods=['POST'])
def update_teacher_settings():
    """Update teacher's formula settings."""
    try:
        teacher_id = session.get('teacher_id')
        if not teacher_id:
            return jsonify({'success': False, 'message': 'Not logged in'}), 401
        
        teacher = Teacher.query.filter_by(teacher_id=teacher_id).first()
        if not teacher:
            return jsonify({'success': False, 'message': 'Teacher not found'}), 404
        
        data = request.get_json() or {}
        formula_settings = _get_or_create_teacher_formula_settings(teacher)

        recitation_formula = str(
            data.get('recitation_formula', formula_settings.recitation_formula if formula_settings else DEFAULT_RECITATION_FORMULA)
        ).strip()
        attendance_formula = str(
            data.get('attendance_formula', formula_settings.attendance_formula if formula_settings else DEFAULT_ATTENDANCE_FORMULA)
        ).strip()

        if not recitation_formula or not attendance_formula:
            return jsonify({'success': False, 'message': 'Both formulas are required'}), 400

        recitation_probe = {'raw_average': 85, 'total_points': 340, 'score_entries': 4, 'subject_count': 4}
        attendance_probe = {'attendance_rate': 90, 'present_count': 18, 'late_count': 2, 'absent_count': 1, 'total_days': 21}

        try:
            _evaluate_teacher_formula(recitation_formula, recitation_probe, fallback=85)
            _evaluate_teacher_formula(attendance_formula, attendance_probe, fallback=90)
        except Exception as ex:
            return jsonify({'success': False, 'message': f'Invalid formula: {str(ex)}'}), 400

        formula_settings.recitation_formula = recitation_formula
        formula_settings.attendance_formula = attendance_formula

        if 'score_weight' in data and 'attendance_weight' in data:
            score_weight = float(data.get('score_weight', teacher.score_weight))
            attendance_weight = float(data.get('attendance_weight', teacher.attendance_weight))
            if score_weight < 0 or attendance_weight < 0:
                return jsonify({'success': False, 'message': 'Weights must be positive'}), 400
            teacher.score_weight = score_weight
            teacher.attendance_weight = attendance_weight

        db.session.commit()
        
        return jsonify({
            'success': True,
            'message': 'Settings updated successfully',
            'settings': {
                'score_weight': teacher.score_weight,
                'attendance_weight': teacher.attendance_weight,
                'recitation_formula': formula_settings.recitation_formula,
                'attendance_formula': formula_settings.attendance_formula,
            }
        })
    except ValueError:
        return jsonify({'success': False, 'message': 'Invalid values'}), 400
    except Exception as e:
        db.session.rollback()
        return jsonify({'success': False, 'message': str(e)}), 500

@app.route('/api/sections', methods=['GET'])
def get_sections():
    """Get all available sections."""
    teacher_target = session.get('teacher_enrollment_target')
    if session.get('role') == 'teacher' and not teacher_target:
        return jsonify({'sections': []})

    if session.get('role') == 'teacher' and teacher_target:
        target_section = teacher_target.get('section', '').strip()
        person_count = 0

        with system_lock:
            for section in face_system.get_all_sections():
                if section.get('name') == target_section:
                    person_count = section.get('person_count', 0)
                    break

        if target_section:
            return jsonify({
                'sections': [{
                    'name': target_section,
                    'person_count': person_count,
                    'total_samples': 0
                }]
            })

    with system_lock:
        sections = face_system.get_all_sections()
    
    # Add default sections that might not have any persons yet
    existing_section_names = [s['name'] for s in sections]
    all_sections = sections.copy()
    
    for section_name in DEFAULT_SECTIONS:
        if section_name not in existing_section_names:
            all_sections.append({
                'name': section_name,
                'person_count': 0,
                'total_samples': 0
            })
    
    return jsonify({'sections': all_sections})

@app.route('/api/create_section', methods=['POST'])
def create_section():
    """Create a new section."""
    data = request.json
    section_name = data.get('name', '').strip()
    
    if not section_name:
        return jsonify({'success': False, 'message': 'Section name is required'})
    
    with system_lock:
        result = face_system.create_section(section_name)
    
    return jsonify(result)

@app.route('/api/start_registration', methods=['POST'])
def start_registration():
    data = request.json
    person_name = data.get('name', '').strip()
    id_number = data.get('id_number', '').strip()
    section_name = data.get('section', '').strip()
    try:
        samples_per_angle = int(data.get('samples_per_angle', 15))
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Samples per angle must be a valid number'}), 400

    if samples_per_angle < 8 or samples_per_angle > 40:
        return jsonify({'success': False, 'message': 'Samples per angle must be between 8 and 40'}), 400

    teacher_target = session.get('teacher_enrollment_target')
    if session.get('role') == 'teacher' and not teacher_target:
        return jsonify({'success': False, 'message': 'Start enrollment from your pending student list.'}), 403

    if session.get('role') == 'teacher' and teacher_target:
        expected_name = str(teacher_target.get('name', '')).strip()
        expected_id = str(teacher_target.get('student_id', '')).strip()
        expected_section = str(teacher_target.get('section', '')).strip()

        if id_number != expected_id:
            return jsonify({'success': False, 'message': 'You can only enroll the selected student ID from your class.'}), 403
        if section_name != expected_section:
            return jsonify({'success': False, 'message': 'Section does not match the selected student.'}), 403
        if _normalize_class_value(person_name) != _normalize_class_value(expected_name):
            return jsonify({'success': False, 'message': 'Name does not match the selected student.'}), 403

        teacher = Teacher.query.filter_by(teacher_id=session.get('teacher_id')).first()
        student = Student.query.filter_by(student_id=expected_id).first()
        if not teacher or not student:
            return jsonify({'success': False, 'message': 'Teacher or student record not found.'}), 404
        if not _student_matches_teacher_classes(student, _get_teacher_class_pairs(teacher)):
            return jsonify({'success': False, 'message': 'You are not allowed to enroll this student.'}), 403
    
    if not person_name:
        return jsonify({'success': False, 'message': 'Name is required'})
    
    if not id_number:
        return jsonify({'success': False, 'message': 'ID number is required'})
    
    if not section_name:
        return jsonify({'success': False, 'message': 'Section is required'})
    
    # Generate session ID
    session_id = str(uuid.uuid4())
    
    with system_lock:
        result = face_system.start_registration(session_id, person_name, id_number, section_name, samples_per_angle)
    
    if result['success']:
        session['registration_session'] = session_id
        session['person_name'] = result['person_name']
        session['id_number'] = result['id_number']
        session['section_name'] = result['section_name']
    
    return jsonify(result)

@app.route('/api/check_id', methods=['POST'])
def check_id_availability():
    """Check if an ID number is available."""
    data = request.json
    id_number = data.get('id_number', '').strip()
    
    if not id_number:
        return jsonify({'available': False, 'message': 'ID number is required'})

    teacher_target = session.get('teacher_enrollment_target')
    if session.get('role') == 'teacher' and not teacher_target:
        return jsonify({'available': False, 'message': 'Start enrollment from your pending student list.'})

    if session.get('role') == 'teacher' and teacher_target:
        expected_id = str(teacher_target.get('student_id', '')).strip()
        if id_number != expected_id:
            return jsonify({'available': False, 'message': f'Use the assigned student ID: {expected_id}'})
    
    with system_lock:
        result = face_system.check_id_availability(id_number)
    
    return jsonify(result)

@app.route('/api/process_registration_frame', methods=['POST'])
def process_registration_frame():
    try:
        if 'registration_session' not in session:
            return jsonify({'success': False, 'message': 'No active registration session'})

        session_id = session['registration_session']
        payload = request.get_json(silent=True) or {}

        # Get image from request
        image_uri = payload.get('image')
        if not image_uri or not isinstance(image_uri, str):
            return jsonify({'success': False, 'message': 'No image provided'})

        if ',' not in image_uri:
            return jsonify({'success': False, 'message': 'Invalid image payload format'})

        # Decode base64 image
        image_data = image_uri.split(',', 1)[1]
        nparr = np.frombuffer(base64.b64decode(image_data), np.uint8)
        frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

        if frame is None:
            return jsonify({'success': False, 'message': 'Failed to decode image'})

        with system_lock:
            result = face_system.process_registration_frame(session_id, frame)

        return jsonify(result)
    except Exception as e:
        import traceback
        print(f"Error in process_registration_frame: {str(e)}")
        print(traceback.format_exc())
        return jsonify({'success': False, 'message': f'Backend error while processing frame: {str(e)}'}), 500

@app.route('/api/next_registration_angle', methods=['POST'])
def next_registration_angle():
    if 'registration_session' not in session:
        return jsonify({'success': False, 'message': 'No active registration session'})
    
    session_id = session['registration_session']
    
    with system_lock:
        result = face_system.next_registration_angle(session_id)
    
    return jsonify(result)

@app.route('/api/finish_registration', methods=['POST'])
def finish_registration():
    try:
        if 'registration_session' not in session:
            return jsonify({'success': False, 'message': 'No active registration session'})

        session_id = session['registration_session']

        with system_lock:
            result = face_system.finish_registration(session_id)

        if result.get('success'):
            # Clear session
            session.pop('registration_session', None)
            session.pop('person_name', None)
            session.pop('id_number', None)
            session.pop('section_name', None)
            session.pop('teacher_enrollment_target', None)

        return jsonify(result)
    except Exception as e:
        import traceback
        print(f"Error in finish_registration: {str(e)}")
        print(traceback.format_exc())
        return jsonify({'success': False, 'message': f'Backend error while finishing registration: {str(e)}'}), 500

@app.route('/api/cancel_registration', methods=['POST'])
def cancel_registration():
    if 'registration_session' not in session:
        return jsonify({'success': False, 'message': 'No active registration session'})
    
    session_id = session['registration_session']
    
    with system_lock:
        result = face_system.cancel_registration(session_id)
    
    # Clear session
    session.pop('registration_session', None)
    session.pop('person_name', None)
    session.pop('id_number', None)
    session.pop('section_name', None)
    
    return jsonify(result)

@app.route('/api/recognize_face', methods=['POST'])
def recognize_face():
    # Get image from request
    if 'image' not in request.json:
        return jsonify({'success': False, 'message': 'No image provided'})
    
    # Get section from request
    section_name = request.json.get('section', None)

    teacher_allowed_ids = None
    teacher_scope_debug = None
    if session.get("role") == "teacher":
        teacher = _get_current_teacher_from_session()
        if not teacher:
            return jsonify({'success': False, 'message': 'Teacher session is invalid'}), 403

        teacher_class_pairs = _get_teacher_class_pairs(teacher)
        if not teacher_class_pairs:
            return jsonify({'success': True, 'faces': [], 'optimization_stats': {}, 'modal_info': None, 'hand_landmarks': [], 'session_id': None})

        teacher_allowed_ids = _get_teacher_allowed_student_ids(teacher)
        teacher_scope_debug = {
            'scope_enforced': True,
            'allowed_students_count': len(teacher_allowed_ids),
            'masked_out_of_scope': 0,
        }
        allowed_sections = {scope.get("section") for scope in teacher_class_pairs if scope.get("section")}
        requested_section_key = _normalize_class_value(section_name)
        selected_scope = _get_selected_teacher_class_from_session()
        selected_section_key = selected_scope.get("section")

        if requested_section_key and requested_section_key in allowed_sections:
            section_name = requested_section_key
        elif selected_section_key and selected_section_key in allowed_sections:
            section_name = selected_section_key
        elif len(allowed_sections) == 1:
            section_name = next(iter(allowed_sections))
        else:
            section_name = None

    # Get optional camera identifier
    camera_id = request.json.get('camera', None)
    
    # Get hand detection setting from request (default to True)
    enable_hand_detection = request.json.get('enable_hand_detection', True)
    ai_input_max_side = request.json.get('ai_input_max_side', 960)
    
    # Get session ID or generate one
    session_id = request.json.get('session_id')
    if not session_id:
        # Generate a base session ID for tracking
        session_id = str(uuid.uuid4())
    
    # Decode base64 image
    image_data = request.json['image'].split(',')[1]
    nparr = np.frombuffer(base64.b64decode(image_data), np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    
    if frame is None:
        return jsonify({'success': False, 'message': 'Failed to decode image'})
    
    # Namespace session per camera so tracking is independent per device
    if camera_id:
        if not session_id:
            session_id = f"{uuid.uuid4()}_{camera_id}"
        else:
            if not session_id.endswith(f"_{camera_id}"):
                session_id = f"{session_id}_{camera_id}"

    with system_lock:
        if section_name:
            section_lookup = {
                _normalize_class_value(sec): sec
                for sec in face_system.face_database.get('section_list', [])
            }
            section_name = section_lookup.get(_normalize_class_value(section_name), section_name)

        camera_slot = 'camera2' if camera_id == 'B' else 'camera1'
        results, optimization_stats, modal_info = face_system.recognize_faces_with_tracking(
            frame,
            section_name,
            session_id,
            camera_slot=camera_slot,
            modal_session_id=session_id,
            frame_ts=time.time(),
            ai_input_max_side=ai_input_max_side
        )

        # Hand landmarks are drawn by frontend MediaPipe; avoid duplicate backend pass.
        hand_landmarks = []

        if teacher_allowed_ids is not None:
            results, masked_count = _apply_teacher_scope_to_recognition_results(results, teacher_allowed_ids)
            recognized_count = len([
                face for face in results
                if face.get('name') != 'Unknown'
            ])
            total_faces = len(results)
            optimization_stats = dict(optimization_stats or {})
            optimization_stats['recognized_count'] = recognized_count
            optimization_stats['total_faces'] = total_faces
            optimization_stats['optimization_rate'] = (
                ((total_faces - recognized_count) / total_faces) * 100
                if total_faces > 0 else 0
            )

            active_modal = next(
                (face.get('modal_info') for face in results if face.get('modal_info', {}).get('modal_active')),
                None
            )
            modal_info = active_modal if active_modal else {'modal_active': False}
            if teacher_scope_debug is not None:
                teacher_scope_debug['masked_out_of_scope'] = masked_count
    
    return jsonify({
        'success': True,
        'faces': results,
        'optimization_stats': optimization_stats,
        'modal_info': modal_info,
        'hand_landmarks': hand_landmarks,  # Add hand landmarks to response
        'session_id': session_id,
        'camera': camera_id,
        'timestamp': datetime.now().isoformat(),
        'debug_info': {
            'hand_detection_enabled': face_system.hand_detection_enabled,
            'hands_detected': len(hand_landmarks),
            'faces_detected': len(results)
        },
        'debug_scope': teacher_scope_debug
    })

@app.route('/api/clear_tracking', methods=['POST'])
def clear_tracking():
    """Clear tracking for a session."""
    data = request.json
    session_id = data.get('session_id')
    
    if not session_id:
        return jsonify({'success': False, 'message': 'Session ID is required'})
    
    with system_lock:
        result = face_system.clear_session_tracking(session_id)
    
    return jsonify(result)

@app.route('/api/database_stats', methods=['GET'])
def get_database_stats():
    with system_lock:
        stats = face_system.get_database_stats()
    
    return jsonify(stats)

@app.route('/api/section_persons', methods=['GET'])
def get_section_persons():
    section_name = request.args.get('section')
    if not section_name:
        return jsonify({'success': False, 'message': 'Section name is required'})
    
    with system_lock:
        persons = face_system.get_section_persons(section_name)
    
    return jsonify({
        'success': True,
        'section': section_name,
        'persons': persons,
        'count': len(persons)
    })

@app.route('/api/delete_section', methods=['POST'])
def delete_section():
    data = request.json
    section_name = data.get('name', '').strip()
    
    if not section_name:
        return jsonify({'success': False, 'message': 'Section name is required'})
    
    with system_lock:
        result = face_system.delete_section(section_name)
    
    return jsonify(result)

# ===================================================================
# WEBSOCKET ENDPOINT FOR REAL-TIME STREAMING
# ===================================================================

def _process_websocket_frame(ws, data, ws_config):
    """Process a single frame in a separate thread for parallel camera handling"""
    try:
        image_data = data.get('image', '').split(',')[1]
        camera_id = data.get('camera', None)
        frame_seq = data.get('frame_seq', None)
        
        # Decode base64 image
        nparr = np.frombuffer(base64.b64decode(image_data), np.uint8)
        frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        
        if frame is None:
            with ws_send_lock:
                ws.send(json.dumps({
                    'type': 'error',
                    'message': 'Failed to decode image'
                }))
            return
        
        # Select or create a session id for this camera so tracking is independent
        if camera_id == 'B':
            sess = ws_config.get('session_id_B')
            if not sess:
                sess = f"{uuid.uuid4()}_B"
                ws_config['session_id_B'] = sess
        else:
            sess = ws_config.get('session_id_A')
            if not sess:
                sess = f"{uuid.uuid4()}_A"
                ws_config['session_id_A'] = sess

        # Process frame with face recognition using per-camera lock
        # This enables true parallel processing of Camera A and Camera B
        camera_lock = system_lock_B if camera_id == 'B' else system_lock_A
        with camera_lock:
            section_name = ws_config['section']
            if section_name:
                section_lookup = {
                    _normalize_class_value(sec): sec
                    for sec in face_system.face_database.get('section_list', [])
                }
                section_name = section_lookup.get(_normalize_class_value(section_name), section_name)

            camera_slot = 'camera2' if camera_id == 'B' else 'camera1'
            results, optimization_stats, modal_info = face_system.recognize_faces_with_tracking(
                frame,
                section_name,
                sess,
                camera_slot=camera_slot,
                modal_session_id=sess,
                frame_ts=time.time(),
                ai_input_max_side=ws_config.get('ai_input_max_side', 960)
            )

            # Hand landmarks are drawn by frontend MediaPipe; avoid duplicate backend pass.
            hand_landmarks = []

            if ws_config.get('teacher_scope_enabled'):
                results, masked_count = _apply_teacher_scope_to_recognition_results(
                    results,
                    ws_config.get('teacher_allowed_ids')
                )

                recognized_count = len([
                    face for face in results
                    if face.get('name') != 'Unknown'
                ])
                total_faces = len(results)
                optimization_stats = dict(optimization_stats or {})
                optimization_stats['recognized_count'] = recognized_count
                optimization_stats['total_faces'] = total_faces
                optimization_stats['optimization_rate'] = (
                    ((total_faces - recognized_count) / total_faces) * 100
                    if total_faces > 0 else 0
                )

                active_modal = next(
                    (face.get('modal_info') for face in results if face.get('modal_info', {}).get('modal_active')),
                    None
                )
                modal_info = active_modal if active_modal else {'modal_active': False}
            else:
                masked_count = 0
        
        # Send results back to client (include camera id if provided)
        resp = {
            'type': 'recognition_result',
            'faces': results,
            'optimization_stats': optimization_stats,
            'modal_info': modal_info,
            'hand_landmarks': hand_landmarks,
            'frame_seq': frame_seq,
            'frame_size': {
                'width': int(frame.shape[1]),
                'height': int(frame.shape[0])
            },
            'debug_scope': {
                'scope_enforced': bool(ws_config.get('teacher_scope_enabled')),
                'allowed_students_count': len(ws_config.get('teacher_allowed_ids') or []),
                'masked_out_of_scope': int(masked_count or 0),
            },
            'session_id': sess,
            'timestamp': datetime.now().isoformat()
        }
        if camera_id is not None:
            resp['camera'] = camera_id

        # Send result back with WebSocket lock for thread safety
        with ws_send_lock:
            ws.send(json.dumps(resp))
            
    except Exception as e:
        print(f"Error in _process_websocket_frame: {e}")
        try:
            with ws_send_lock:
                ws.send(json.dumps({
                    'type': 'error',
                    'message': f'Frame processing error: {str(e)}'
                }))
        except:
            pass

@sock.route('/ws/recognize')
def websocket_recognize(ws):
    """WebSocket endpoint for real-time face recognition streaming"""
    print("WebSocket client connected")
    
    # WebSocket session configuration (support per-camera session ids)
    ws_config = {
        'session_id_A': None,
        'session_id_B': None,
        'section': None,
        'enable_hand_detection': True,
        'enable_tracking': True,
        'ai_input_max_side': 960,
        'teacher_scope_enabled': False,
        'teacher_allowed_ids': None
    }
    
    try:
        while True:
            # Receive message from client
            message = ws.receive()
            
            if not message:
                continue
                
            try:
                data = json.loads(message)
                msg_type = data.get('type')
                
                # Handle configuration message
                if msg_type == 'config':
                    # Accept optional per-camera session ids
                    ws_config['session_id_A'] = data.get('session_id_A')
                    ws_config['session_id_B'] = data.get('session_id_B')
                    ws_config['section'] = data.get('section')
                    ws_config['enable_hand_detection'] = data.get('enable_hand_detection', True)
                    ws_config['enable_tracking'] = data.get('enable_tracking', True)
                    ws_config['ai_input_max_side'] = data.get('ai_input_max_side', 960)

                    if session.get('role') == 'teacher':
                        teacher = _get_current_teacher_from_session()
                        if not teacher:
                            ws.send(json.dumps({
                                'type': 'error',
                                'message': 'Teacher session is invalid'
                            }))
                            continue

                        teacher_class_pairs = _get_teacher_class_pairs(teacher)
                        if not teacher_class_pairs:
                            ws_config['teacher_scope_enabled'] = True
                            ws_config['teacher_allowed_ids'] = set()
                            ws_config['section'] = None
                        else:
                            ws_config['teacher_scope_enabled'] = True
                            ws_config['teacher_allowed_ids'] = _get_teacher_allowed_student_ids(teacher)

                            allowed_sections = {
                                scope.get('section')
                                for scope in teacher_class_pairs
                                if scope.get('section')
                            }
                            requested_section_key = _normalize_class_value(data.get('section'))
                            selected_scope = _get_selected_teacher_class_from_session()
                            selected_section_key = selected_scope.get('section')

                            if requested_section_key and requested_section_key in allowed_sections:
                                ws_config['section'] = requested_section_key
                            elif selected_section_key and selected_section_key in allowed_sections:
                                ws_config['section'] = selected_section_key
                            elif len(allowed_sections) == 1:
                                ws_config['section'] = next(iter(allowed_sections))
                            else:
                                ws_config['section'] = None
                    else:
                        ws_config['teacher_scope_enabled'] = False
                        ws_config['teacher_allowed_ids'] = None

                    print(f"WebSocket configured: sessionA={ws_config['session_id_A']}, sessionB={ws_config['session_id_B']}, section={ws_config['section']}")
                    
                    # Send acknowledgment
                    ws.send(json.dumps({
                        'type': 'config_ack',
                        'message': 'Configuration received'
                    }))
                
                # Handle frame data
                elif msg_type == 'frame':
                    # Process frame in a separate thread to allow parallel processing of multiple cameras
                    frame_thread = threading.Thread(
                        target=_process_websocket_frame,
                        args=(ws, data, ws_config),
                        daemon=True
                    )
                    frame_thread.start()
                
                # Handle ping message (keep-alive)
                elif msg_type == 'ping':
                    ws.send(json.dumps({'type': 'pong'}))
                    
            except json.JSONDecodeError as e:
                print(f"JSON decode error: {e}")
                ws.send(json.dumps({
                    'type': 'error',
                    'message': 'Invalid JSON format'
                }))
            except Exception as e:
                print(f"Error processing WebSocket message: {e}")
                ws.send(json.dumps({
                    'type': 'error',
                    'message': str(e)
                }))
                
    except Exception as e:
        print(f"WebSocket connection error: {e}")
    finally:
        print("WebSocket client disconnected")

# ===================================================================
# END WEBSOCKET ENDPOINT
# ===================================================================

@app.route('/api/check_session', methods=['GET'])
def check_session():
    if 'registration_session' in session:
        return jsonify({
            'active': True,
            'person_name': session.get('person_name', 'Unknown'),
            'id_number': session.get('id_number', 'N/A'),
            'section_name': session.get('section_name', 'Unknown')
        })
    return jsonify({'active': False})

@app.route('/api/close_modal', methods=['POST'])
def close_modal():
    """Close an active modal."""
    data = request.json
    session_id = data.get('session_id')
    track_id = data.get('track_id')
    
    if not session_id or not track_id:
        return jsonify({'success': False, 'message': 'Session ID and Track ID are required'})
    
    with system_lock:
        result = face_system.close_modal(session_id, track_id)
    
    return jsonify(result)


# ===================================================================
# ADD THESE ROUTES TO YOUR FLASK APP
# ===================================================================

@app.route('/api/mark_attendance', methods=['POST'])
def mark_attendance():
    try:
        data = request.json
        
        student_id = data.get('student_id')
        student_name = data.get('student_name')
        section = data.get('section')
        date_str = data.get('date')
        status_raw = data.get('status', 'Present')
        status_map = {
            'present': 'Present',
            'absent': 'Absent',
            'late': 'Late',
            'excused': 'Excused',
        }
        status_key = str(status_raw or 'present').strip().lower()
        if status_key not in status_map:
            return jsonify({'success': False, 'message': f"Invalid status '{status_raw}'"}), 400
        status = status_map[status_key]
        
        if not student_id or student_id == 'N/A':
            return jsonify({'success': False, 'message': 'Student ID required'})
        
        # Parse date
        try:
            attendance_date = datetime.strptime(date_str, '%Y-%m-%d').date()
        except:
            attendance_date = date.today()
        
        # Check if student exists
        student = Student.query.filter_by(student_id=student_id).first()
        
        # If not found by ID, try by name and section
        if not student and student_name and section:
            # Try to find by name (first name and last name)
            names = student_name.split(' ')
            if len(names) >= 2:
                first_name = names[0]
                last_name = names[-1]
                
                student = Student.query.filter(
                    and_(
                        Student.first_name.ilike(f'%{first_name}%'),
                        Student.last_name.ilike(f'%{last_name}%'),
                        Student.section == section
                    )
                ).first()
        
        if not student:
            return jsonify({
                'success': False, 
                'message': f'Student {student_name or student_id} not found in database'
            })

        if not _teacher_can_access_student(student):
            return jsonify({
                'success': False,
                'message': 'Access denied for this student'
            }), 403
        
        # Check if attendance already exists for today
        existing_attendance = Attendance.query.filter(
            and_(
                Attendance.student_id == student.id,
                Attendance.date == attendance_date
            )
        ).first()
        
        if existing_attendance:
            existing_status = status_map.get(
                str(existing_attendance.status or '').strip().lower(),
                str(existing_attendance.status or 'Absent').strip().title() or 'Absent'
            )

            updated = False

            # Normalize legacy lowercase statuses so all modules read the same values.
            if existing_attendance.status != existing_status:
                existing_attendance.status = existing_status
                updated = True

            # Auto/manual save behaves like upsert: if the day record exists but status differs,
            # update it to the requested status.
            if existing_status != status:
                existing_attendance.status = status
                existing_status = status
                updated = True

            if updated:
                db.session.commit()
                return jsonify({
                    'success': True,
                    'message': f'Attendance updated for {student.name}',
                    'already_marked': True,
                    'updated': True,
                    'status': existing_status
                })

            return jsonify({
                'success': True,
                'message': f'Attendance already marked for {student.name} today',
                'already_marked': True,
                'updated': False,
                'status': existing_status
            })
        
        # Create new attendance record
        new_attendance = Attendance(
            student_id=student.id,
            date=attendance_date,
            status=status
        )
        
        db.session.add(new_attendance)
        db.session.commit()
        
        return jsonify({
            'success': True,
            'message': f'Attendance marked for {student.name}',
            'student_name': student.name,
            'student_id': student.student_id,
            'section': student.section,
            'status': status
        })
        
    except Exception as e:
        db.session.rollback()
        import traceback
        print(f"Error marking attendance: {str(e)}")
        print(traceback.format_exc())
        return jsonify({
            'success': False,
            'message': f'Error marking attendance: {str(e)}'
        })

from sqlalchemy import and_
@app.route('/api/today_attendance', methods=['GET'])
def today_attendance():
    try:
        today = date.today()
        teacher = _get_current_teacher_from_session()
        teacher_class_pairs = _get_teacher_class_pairs(teacher) if teacher else []

        status_map = {
            'present': 'Present',
            'absent': 'Absent',
            'late': 'Late',
            'excused': 'Excused',
        }
        
        # Get list of students marked present today
        # Get all data first, then compute names in Python
        today_attendance_data = db.session.query(
            Student.first_name,
            Student.middle_initial,
            Student.last_name,
            Student.student_id,
            Student.college,
            Student.department,
            Student.section,
            Student.grade_level,
            Attendance.status
        ).join(
            Attendance, 
            Student.id == Attendance.student_id
        ).filter(
            Attendance.date == today
        ).all()
        
        # Build the attendance list with computed names
        attendance_list = []
        status_summary = {
            'Present': 0,
            'Absent': 0,
            'Late': 0,
            'Excused': 0,
        }

        for data in today_attendance_data:
            if teacher:
                if not _scope_matches_values(
                    data.college,
                    data.department,
                    data.grade_level,
                    data.section,
                    teacher_class_pairs,
                ):
                    continue

            # Build the name manually
            if data.middle_initial:
                full_name = f"{data.first_name} {data.middle_initial}. {data.last_name}"
            else:
                full_name = f"{data.first_name} {data.last_name}"

            normalized_status = status_map.get(
                str(data.status or '').strip().lower(),
                str(data.status or 'Absent').strip().title() or 'Absent'
            )
            if normalized_status not in status_summary:
                status_summary[normalized_status] = 0
            status_summary[normalized_status] += 1
            
            attendance_list.append({
                'name': full_name,
                'student_id': data.student_id,
                'college': data.college,
                'department': data.department,
                'grade_level': data.grade_level,
                'section': data.section,
                'status': normalized_status,
            })

        total_count = len(attendance_list)
        present_count = status_summary.get('Present', 0)
        
        return jsonify({
            'success': True,
            'date': today.isoformat(),
            'count': present_count,
            'present_count': present_count,
            'total_count': total_count,
            'status_summary': status_summary,
            'attendance_list': attendance_list
        })
        
    except Exception as e:
        import traceback
        print(f"❌ Error fetching attendance: {str(e)}")
        print(traceback.format_exc())
        return jsonify({
            'success': False,
            'message': f'Error fetching attendance: {str(e)}'
        })


@app.route('/api/consecutive_absentees', methods=['GET'])
def consecutive_absentees():
    """Return students whose latest attendance streak contains 3+ consecutive absences."""
    try:
        minimum_streak = request.args.get('days', default=3, type=int) or 3
        minimum_streak = max(1, minimum_streak)

        teacher = _get_current_teacher_from_session()
        if teacher:
            students = _get_teacher_students(teacher)
        else:
            students = Student.query.all()

        status_map = {
            'present': 'Present',
            'absent': 'Absent',
            'late': 'Late',
            'excused': 'Excused',
        }

        result_rows = []
        for student in students:
            records = Attendance.query.filter_by(student_id=student.id).order_by(Attendance.date.desc()).all()
            if not records:
                continue

            streak = 0
            streak_dates = []
            for record in records:
                normalized_status = status_map.get(
                    str(record.status or '').strip().lower(),
                    str(record.status or 'Absent').strip().title() or 'Absent'
                )
                if normalized_status != 'Absent':
                    break
                streak += 1
                streak_dates.append(record.date.isoformat())

            if streak < minimum_streak:
                continue

            result_rows.append({
                'student_id': student.student_id,
                'name': student.name,
                'college': getattr(student, 'college', None),
                'department': getattr(student, 'department', None),
                'grade_level': getattr(student, 'grade_level', None),
                'section': getattr(student, 'section', None),
                'absence_streak': streak,
                'streak_dates': streak_dates,
            })

        result_rows.sort(
            key=lambda row: (
                -int(row.get('absence_streak') or 0),
                str(row.get('name') or '').lower(),
            )
        )

        return jsonify({
            'success': True,
            'minimum_streak': minimum_streak,
            'count': len(result_rows),
            'students': result_rows,
        })
    except Exception as e:
        import traceback
        print(f"❌ Error fetching consecutive absentees: {str(e)}")
        print(traceback.format_exc())
        return jsonify({
            'success': False,
            'message': f'Error fetching consecutive absentees: {str(e)}'
        }), 500


# ===================================================================
# API ENDPOINT: GET ALL STUDENTS
# ===================================================================
@app.route('/api/students', methods=['GET'])
def get_all_students():
    """Get all students from database"""
    try:
        teacher = _get_current_teacher_from_session()

        # Query students (scoped for teachers)
        if teacher:
            students = _get_teacher_students(teacher)
            students = sorted(
                students,
                key=lambda s: (
                    _normalize_class_value(s.section),
                    _normalize_class_value(s.last_name),
                    _normalize_class_value(s.first_name)
                )
            )
        else:
            students = Student.query.order_by(
                Student.section,
                Student.last_name,
                Student.first_name
            ).all()
        
        student_list = []
        for student in students:
            # Get image URL or placeholder
            image_url = None
            if student.image:
                # Check if image is stored as path or filename
                if student.image.startswith(('http://', 'https://')):
                    image_url = student.image
                elif student.image.startswith('/static/uploads/students/'):
                    # Already has correct path
                    image_url = student.image
                elif student.image.startswith('/static/uploads/'):
                    # Path without students subfolder - keep as is since images might be in root uploads
                    image_url = student.image
                elif student.image.startswith('/uploads/'):
                    # Fix old path format - try students subfolder first, fallback will handle root
                    image_url = student.image.replace('/uploads/', '/static/uploads/')
                else:
                    # Just a filename - images are in root uploads folder, not students subfolder
                    image_url = f"/static/uploads/{student.image}"
            
            student_list.append({
                'id': student.id,
                'student_id': student.student_id,
                'name': student.name,
                'first_name': student.first_name,
                'middle_initial': student.middle_initial,
                'last_name': student.last_name,
                'email': student.email,
                'college': getattr(student, 'college', 'College of Engineering'),
                'department': getattr(student, 'department', 'Computer Engineering'),
                'section': student.section,
                'grade_level': student.grade_level,
                'gender': student.gender,
                'image_url': image_url,
                'guardian_name': student.guardian_name,
                'guardian_contact': student.guardian_contact
            })
        
        return jsonify({
            'success': True,
            'count': len(student_list),
            'students': student_list
        })
        
    except Exception as e:
        print(f"Error fetching students: {str(e)}")
        return jsonify({
            'success': False,
            'message': str(e),
            'students': []
        }), 500

# Optional: Add endpoint to filter by section
@app.route('/api/students/section/<section_name>', methods=['GET'])
def get_students_by_section(section_name):
    """Get students filtered by section"""
    try:
        teacher = _get_current_teacher_from_session()

        if teacher:
            students = [
                s for s in _get_teacher_students(teacher)
                if _normalize_class_value(s.section) == _normalize_class_value(section_name)
            ]
            students = sorted(
                students,
                key=lambda s: (
                    _normalize_class_value(s.last_name),
                    _normalize_class_value(s.first_name)
                )
            )
        else:
            students = Student.query.filter_by(section=section_name).order_by(
                Student.last_name,
                Student.first_name
            ).all()
        
        student_list = []
        for student in students:
            image_url = None
            if student.image:
                if student.image.startswith(('http://', 'https://', '/')):
                    image_url = student.image
                else:
                    image_url = f"/uploads/{student.image}"
            
            student_list.append({
                'id': student.id,
                'student_id': student.student_id,
                'name': student.name,
                'college': getattr(student, 'college', 'College of Engineering'),
                'department': getattr(student, 'department', 'Computer Engineering'),
                'section': student.section,
                'grade_level': student.grade_level,
                'image_url': image_url
            })
        
        return jsonify({
            'success': True,
            'count': len(student_list),  # Fix the count to reflect the filtered list                                
            'section': section_name,
            'students': student_list
        })
        
    except Exception as e:
        return jsonify({
            'success': False,
            'message': str(e)
        }), 500

if __name__ == "__main__":
    with app.app_context():
        db.create_all()
        
        print("🚀 Starting Flask application...")
        print("📷 Camera will initialize only when needed (face enrollment or recognition)")
        
        # Get sections from database (now inside app context)
        all_sections = get_all_sections_with_defaults()
        print(f"📊 All sections in database: {all_sections}")
        
        # Create default sections if they don't exist
        with system_lock:
            for section in DEFAULT_SECTIONS:
                face_system.create_section(section)
                print(f"✅ Created section in face system: {section}")
            
            # Also add sections from teachers
            for section in all_sections:
                if section not in DEFAULT_SECTIONS:
                    try:
                        face_system.create_section(section)
                        print(f"✅ Added teacher section to face system: {section}")
                    except Exception as e:
                        print(f"⚠️ Section {section} may already exist: {e}")
    
    app.run(debug=True, host='0.0.0.0', port=5000)