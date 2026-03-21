from flask import Blueprint, render_template, request, redirect, url_for, flash
from .models import db, Student, Teacher, SystemSettings, SystemFormulaSettings, CollegeCampusSettings
import os
from werkzeug.utils import secure_filename
from flask import current_app
import uuid
from werkzeug.security import generate_password_hash
import json
from datetime import datetime
import re
import ast
from sqlalchemy import inspect, text

import os
import pickle
import base64
import cv2
import numpy as np
from flask import Blueprint, request, jsonify, render_template
from concurrent.futures import ThreadPoolExecutor
import face_recognition

admin_bp = Blueprint("admin", __name__, url_prefix="/admin")


def _ensure_student_academic_columns():
    """Ensure legacy databases have required student academic/archive columns."""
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
        if "is_archived" not in columns:
            statements.append(
                "ALTER TABLE student ADD COLUMN is_archived BOOLEAN NOT NULL DEFAULT 0"
            )
        if "archived_at" not in columns:
            statements.append(
                "ALTER TABLE student ADD COLUMN archived_at DATETIME NULL"
            )

        if statements:
            with db.engine.begin() as conn:
                for stmt in statements:
                    conn.execute(text(stmt))
    except Exception as exc:
        print(f"Warning: failed to ensure student academic columns: {exc}")


def _clean_name(value):
    return re.sub(r"[^A-Za-z\s'\-]", "", (value or "").strip())


def _clean_middle_initial(value):
    letters_only = re.sub(r"[^A-Za-z]", "", (value or "").strip())
    return letters_only[:1].upper()


def _clean_phone(value):
    return re.sub(r"\D", "", (value or ""))[:11]


def _is_valid_name(value):
    return bool(re.fullmatch(r"[A-Za-z][A-Za-z\s'\-]*", (value or "").strip()))


def _is_valid_phone(value):
    return bool(re.fullmatch(r"09\d{9}", (value or "").strip()))


def _is_valid_email(value):
    return bool(re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", (value or "").strip()))


def _calculate_age(date_of_birth, today=None):
    today = today or datetime.utcnow().date()
    return today.year - date_of_birth.year - (
        (today.month, today.day) < (date_of_birth.month, date_of_birth.day)
    )


def _is_at_least_age(date_of_birth, minimum_age):
    return _calculate_age(date_of_birth) >= minimum_age

# -----------------------------
# Admin Dashboard
# -----------------------------
@admin_bp.route("/")
def admin_dashboard():
    """Admin dashboard with system settings."""
    _ensure_student_academic_columns()
    students = Student.query.filter_by(is_archived=False).all()
    teachers = Teacher.query.all()
    teachers_json = [{"id": t.id, "name": t.name} for t in teachers]
    
    # Get total counts
    total_students = Student.query.filter_by(is_archived=False).count()
    total_teachers = Teacher.query.count()
    
    # Count registered faces from face_database.pkl (same as face_list page)
    total_face_encodings = 0
    # Use the root directory's face_database.pkl (same level as SmartC folder)
    face_db_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), 'face_database.pkl')
    
    if os.path.exists(face_db_path):
        try:
            with open(face_db_path, 'rb') as f:
                face_database = pickle.load(f)
                # Count total persons across all sections
                for section_name, section_data in face_database.get('sections', {}).items():
                    total_face_encodings += len(section_data)
        except Exception as e:
            print(f"Error loading face database: {e}")
            total_face_encodings = 0
    
    # Get or create system settings
    system_settings = SystemSettings.query.first()
    if not system_settings:
        system_settings = SystemSettings()
        db.session.add(system_settings)
        db.session.commit()
    
    return render_template(
        "admin.html",
        students=students,
        teachers=teachers,
        teachers_json=teachers_json,
        system_settings=system_settings,
        total_students=total_students,
        total_teachers=total_teachers,
        total_face_encodings=total_face_encodings
    )

@admin_bp.route("/students")
def view_students():
    _ensure_student_academic_columns()
    students = Student.query.filter_by(is_archived=False).all()
    
    # Get or create system settings
    system_settings = SystemSettings.query.first()
    if not system_settings:
        system_settings = SystemSettings()
        db.session.add(system_settings)
        db.session.commit()
    
    return render_template("database.html", students=students, system_settings=system_settings)

from flask import jsonify
# -----------------------------
# Add Student
# -----------------------------
@admin_bp.route("/add_student", methods=["POST"])
def add_student():
    from datetime import datetime
    import os, uuid
    from werkzeug.utils import secure_filename
    from flask import flash, redirect, url_for, current_app, request

    try:
        _ensure_student_academic_columns()
        # -----------------------------
        # Collect form data
        # -----------------------------
        first_name = _clean_name(request.form.get("first_name", ""))
        last_name = _clean_name(request.form.get("last_name", ""))
        student_id = request.form.get("student_id", "").strip()
        email = request.form.get("student_email", "").strip()
        dob_str = request.form.get("date_of_birth", "").strip()
        gender = request.form.get("gender", "").strip()
        college = request.form.get("college", "").strip() or "College of Engineering"
        department = request.form.get("department", "").strip() or "Computer Engineering"
        grade_level = request.form.get("grade_level", "").strip()
        section = request.form.get("section", "").strip()
        guardian_name = _clean_name(request.form.get("guardian_name", ""))
        guardian_contact = _clean_phone(request.form.get("guardian_contact", ""))

        # Optional
        middle_initial = _clean_middle_initial(request.form.get("middle_initial", ""))
        contact_info = _clean_phone(request.form.get("contact_info", ""))

        # Action (accept/decline)
        next_action = request.form.get("next_action", "decline")  # default to decline

        # -----------------------------
        # Validate required fields
        # -----------------------------
        required_fields = [
            first_name,
            last_name,
            student_id,
            email,
            dob_str,
            gender,
            college,
            department,
            grade_level,
            section,
            guardian_name,
            guardian_contact,
        ]
        if not all(required_fields):
            flash("⚠️ Please fill in all required fields.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_name(first_name) or not _is_valid_name(last_name):
            flash("⚠️ First and last name must contain letters only.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_name(guardian_name):
            flash("⚠️ Guardian name must contain letters only.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_email(email):
            flash("⚠️ Please enter a valid student email address.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_phone(contact_info):
            flash("⚠️ Student contact number must start with 09 and have exactly 11 digits.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_phone(guardian_contact):
            flash("⚠️ Guardian contact number must start with 09 and have exactly 11 digits.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not re.fullmatch(r"S\d{8}", student_id):
            flash("⚠️ Student ID must be generated by the system.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        # Parse date
        try:
            date_of_birth = datetime.strptime(dob_str, "%Y-%m-%d").date()
        except ValueError:
            flash("⚠️ Invalid date format. Use YYYY-MM-DD.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_at_least_age(date_of_birth, 16):
            flash("⚠️ Student must be at least 16 years old.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        # -----------------------------
        # Handle photo upload
        # -----------------------------
        photo = request.files.get("student_photo")
        filename = None
        if photo and photo.filename.strip():
            upload_folder = os.path.join(current_app.root_path, "static", "uploads", "students")
            os.makedirs(upload_folder, exist_ok=True)
            filename = f"{uuid.uuid4().hex}_{secure_filename(photo.filename)}"
            photo.save(os.path.join(upload_folder, filename))

        # -----------------------------
        # Check duplicates
        # -----------------------------
        if Student.query.filter_by(email=email).first():
            flash("⚠️ A student with this email already exists!", "error")
            return redirect(url_for("admin.admin_dashboard"))
        if Student.query.filter_by(student_id=student_id).first():
            flash("⚠️ A student with this ID already exists!", "error")
            return redirect(url_for("admin.admin_dashboard"))

        # -----------------------------
        # Add student to DB
        # -----------------------------
        new_student = Student(
            first_name=first_name,
            middle_initial=middle_initial or None,
            last_name=last_name,
            student_id=student_id,
            email=email,
            date_of_birth=date_of_birth,
            gender=gender,
            college=college,
            department=department,
            grade_level=grade_level,
            section=section,
            contact_info=contact_info or None,
            guardian_name=guardian_name,
            guardian_contact=guardian_contact,
            image=filename
        )
        db.session.add(new_student)
        db.session.commit()

        flash("✅ Student added successfully!", "success")

        # -----------------------------
        # Keep admin flow focused on enrollment only.
        # Face enrollment is now initiated by teachers from their dashboard.
        # -----------------------------
        return redirect(url_for("admin.admin_dashboard"))

    except Exception as e:
        flash(f"⚠️ Unexpected error: {str(e)}", "error")
        return redirect(url_for("admin.admin_dashboard"))



# -----------------------------
# Add Teacher
# -----------------------------
@admin_bp.route("/add_teacher", methods=["POST"])
def add_teacher():
    try:
        # -----------------------------
        # Collect form data
        # -----------------------------
        first_name = _clean_name(request.form.get("first_name", ""))
        middle_initial = _clean_middle_initial(request.form.get("middle_initial", ""))
        last_name = _clean_name(request.form.get("last_name", ""))

        name_parts = [first_name, middle_initial, last_name]
        name = " ".join(part for part in name_parts if part).strip()

        teacher_id = (request.form.get("teacher_id") or "").strip()
        email = (request.form.get("teacher_email") or "").strip()
        password = request.form.get("teacher_password") or ""
        date_of_birth_str = request.form.get("date_of_birth")
        gender = request.form.get("gender")
        contact_info = _clean_phone(request.form.get("contact_info", ""))
        rfid_code = request.form.get("rfid_code")
        photo = request.files.get("teacher_photo")
        assigned_classes_json = request.form.get("assigned_classes")

        if not first_name or not last_name or not teacher_id or not email:
            flash("⚠️ Please fill in all required teacher fields.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_name(first_name) or not _is_valid_name(last_name):
            flash("⚠️ Teacher first and last name must contain letters only.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_phone(contact_info):
            flash("⚠️ Teacher contact number must start with 09 and have exactly 11 digits.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not _is_valid_email(email):
            flash("⚠️ Please enter a valid teacher email address.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if len(password) < 6:
            flash("⚠️ Teacher password must be at least 6 characters long.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if not re.fullmatch(r"T\d{8}", teacher_id):
            flash("⚠️ Teacher ID must be generated by the system.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        # -----------------------------
        # Convert date
        # -----------------------------
        date_of_birth = None
        if date_of_birth_str:
            try:
                date_of_birth = datetime.strptime(date_of_birth_str, "%Y-%m-%d").date()
            except ValueError:
                flash("⚠️ Invalid date format.", "error")
                return redirect(url_for("admin.admin_dashboard"))

        if not date_of_birth or not _is_at_least_age(date_of_birth, 20):
            flash("⚠️ Teacher must be at least 20 years old.", "error")
            return redirect(url_for("admin.admin_dashboard"))

        # -----------------------------
        # Duplicate checks
        # -----------------------------
        if Teacher.query.filter_by(email=email).first():
            flash("⚠️ A teacher with this email already exists!", "error")
            return redirect(url_for("admin.admin_dashboard"))

        if Teacher.query.filter_by(teacher_id=teacher_id).first():
            flash("⚠️ A teacher with this ID already exists!", "error")
            return redirect(url_for("admin.admin_dashboard"))

        # -----------------------------
        # Hash password
        # -----------------------------
        hashed_password = generate_password_hash(password)

        # -----------------------------
        # Create new Teacher object
        # -----------------------------
        new_teacher = Teacher(
            name=name,
            teacher_id=teacher_id,
            email=email,
            password=hashed_password,
            date_of_birth=date_of_birth,
            gender=gender,
            contact_info=contact_info,
            rfid_code=rfid_code or None,
            created_at=datetime.utcnow()
        )

        # -----------------------------
        # Handle photo upload
        # -----------------------------
        if photo and photo.filename != "":
            from werkzeug.utils import secure_filename
            import os

            # Ensure folder exists
            upload_folder = os.path.join(os.getcwd(), "static", "uploads", "teachers")
            os.makedirs(upload_folder, exist_ok=True)

            # Make a safe filename
            filename = secure_filename(photo.filename)
            filename = f"{teacher_id}_{filename}"  # prepend teacher_id to avoid duplicates

            # Save file
            file_path = os.path.join(upload_folder, filename)
            photo.save(file_path)

            # Store relative path for Flask
            new_teacher.photo = f"uploads/teachers/{filename}"

        # -----------------------------
        # Save assigned classes
        # -----------------------------
        if assigned_classes_json:
            try:
                assigned_classes = json.loads(assigned_classes_json)
                new_teacher.set_classes(assigned_classes)
            except Exception as e:
                print(f"Error saving classes: {e}")
                flash("⚠️ Failed to save assigned classes.", "error")

        # -----------------------------
        # Commit to database
        # -----------------------------
        db.session.add(new_teacher)
        db.session.commit()

        flash("✅ Teacher added successfully!", "success")
        return redirect(url_for("admin.admin_dashboard"))

    except Exception as e:
        db.session.rollback()
        print("❌ Error adding teacher:", e)
        flash("⚠️ Failed to add teacher. Please try again.", "error")
        return redirect(url_for("admin.admin_dashboard"))



@admin_bp.route('/face_enrollment')
def face_enrollment():
    return render_template('face_enrollment.html')

import cv2
from flask import Response

@admin_bp.route('/face_enrollment_video_feed')
def face_enrollment_video_feed():
    def generate():
        cap = cv2.VideoCapture(0)
        while True:
            success, frame = cap.read()
            if not success:
                break
            else:
                ret, buffer = cv2.imencode('.jpg', frame)
                frame = buffer.tobytes()
                yield (b'--frame\r\n'
                       b'Content-Type: image/jpeg\r\n\r\n' + frame + b'\r\n')
        cap.release()
    
    return Response(generate(), mimetype='multipart/x-mixed-replace; boundary=frame')




@admin_bp.route("/api/teacher/<int:teacher_id>", methods=["DELETE"])
def delete_teacher(teacher_id):
    teacher = Teacher.query.get(teacher_id)
    if not teacher:
        return jsonify({"error": "Teacher not found"}), 404

    db.session.delete(teacher)
    db.session.commit()
    return jsonify({"message": "Teacher deleted successfully"})

@admin_bp.route("/api/teacher/<int:teacher_id>", methods=["GET", "PUT"])
def teacher_detail(teacher_id):
    teacher = Teacher.query.get(teacher_id)
    if not teacher:
        return jsonify({"error": "Teacher not found"}), 404

    # -------------------------
    # 🔹 GET Teacher Details
    # -------------------------
    if request.method == "GET":
        try:
            # Ensure it's a list of dicts
            raw_classes = teacher.assigned_classes
            if isinstance(raw_classes, str):
                import json
                try:
                    assigned_classes = json.loads(raw_classes)
                except json.JSONDecodeError:
                    assigned_classes = []
            else:
                assigned_classes = raw_classes or []
        except Exception as e:
            print(f"Error parsing classes for {teacher.name}: {e}")
            assigned_classes = []

        return jsonify({
            "id": teacher.id,
            "name": teacher.name,
            "email": teacher.email,
            "gender": teacher.gender,
            "contact_info": teacher.contact_info,
            "assigned_classes": assigned_classes,  # ✅ send full objects
        })

    # -------------------------
    # 🔹 PUT = Update Teacher
    # -------------------------
    data = request.get_json()
    updated_name = _clean_name(data.get("name", teacher.name))
    updated_email = (data.get("email", teacher.email) or "").strip()
    updated_gender = (data.get("gender", teacher.gender) or "").strip()
    updated_contact = _clean_phone(data.get("contact_info", teacher.contact_info))

    if not _is_valid_name(updated_name):
        return jsonify({"error": "Teacher name must contain letters only."}), 400

    if not _is_valid_email(updated_email):
        return jsonify({"error": "Please enter a valid teacher email address."}), 400

    if updated_contact and not _is_valid_phone(updated_contact):
        return jsonify({"error": "Teacher contact number must start with 09 and have exactly 11 digits."}), 400

    teacher.name = updated_name
    teacher.email = updated_email
    teacher.gender = updated_gender
    teacher.contact_info = updated_contact

    if "assigned_classes" in data:
        import json
        teacher.assigned_classes = json.dumps(data["assigned_classes"])

    db.session.commit()
    return jsonify({"message": "Teacher updated successfully"})


@admin_bp.route("/api/teacher/<int:teacher_id>", methods=["PUT"])
def update_teacher(teacher_id):
    teacher = Teacher.query.get(teacher_id)
    if not teacher:
        return jsonify({"error": "Teacher not found"}), 404

    data = request.get_json()

    updated_name = _clean_name(data.get("name", teacher.name))
    updated_email = (data.get("email", teacher.email) or "").strip()
    updated_gender = (data.get("gender", teacher.gender) or "").strip()
    updated_contact = _clean_phone(data.get("contact_info", teacher.contact_info))

    if not _is_valid_name(updated_name):
        return jsonify({"error": "Teacher name must contain letters only."}), 400

    if not _is_valid_email(updated_email):
        return jsonify({"error": "Please enter a valid teacher email address."}), 400

    if updated_contact and not _is_valid_phone(updated_contact):
        return jsonify({"error": "Teacher contact number must start with 09 and have exactly 11 digits."}), 400

    teacher.name = updated_name
    teacher.email = updated_email
    teacher.gender = updated_gender
    teacher.contact_info = updated_contact

    # Save assigned classes as JSON string
    import json
    teacher.assigned_classes = json.dumps(data.get("assigned_classes", []))

    db.session.commit()
    return jsonify({"message": "Teacher updated successfully"})


@admin_bp.route("/api/teachers")
def get_teachers():
    teachers = Teacher.query.all()
    data = []

    for t in teachers:
        try:
            # Get classes as JSON objects (not formatted strings)
            classes = t.get_classes()  # This returns list of dicts with grade, section, subject
            if not classes:
                classes = []
        except Exception as e:
            print(f"Error loading classes for {t.name}: {e}")
            classes = []

        # ✅ Construct full photo path (for static folder)
        photo_path = None
        if t.photo:
            # Normalize the path to use /static/uploads/teachers/
            if t.photo.startswith(('http://', 'https://')):
                photo_path = t.photo
            elif t.photo.startswith('/static/uploads/teachers/'):
                # Already correct format
                photo_path = t.photo
            elif t.photo.startswith('/static/uploads/'):
                # Add teachers subdirectory
                photo_path = t.photo.replace('/static/uploads/', '/static/uploads/teachers/')
            elif t.photo.startswith('uploads/teachers/'):
                # Add /static/ prefix
                photo_path = f"/{t.photo}".replace('uploads/', 'static/uploads/')
            elif t.photo.startswith('uploads/'):
                # Add /static/ prefix and teachers subdirectory
                photo_path = f"/{t.photo}".replace('uploads/', 'static/uploads/teachers/')
            else:
                # Just a filename
                photo_path = f"/static/uploads/teachers/{t.photo}"

        data.append({
            "id": t.id,
            "name": t.name,
            "teacher_id": t.teacher_id,
            "email": t.email,
            "gender": t.gender or "N/A",
            "contact_info": t.contact_info or "N/A",
            "age": t.age if t.age is not None else "N/A",
            "assigned_classes": classes,   # ✅ now guaranteed to be a list of dicts
            "photo": photo_path,
        })

    return jsonify(data)


# ====================================================
# 📘 STUDENTS API
# ====================================================
@admin_bp.route("/api/student/<int:student_id>", methods=["PUT"])
def update_student(student_id):
    """API endpoint to update student information."""
    try:
        _ensure_student_academic_columns()
        student = Student.query.filter_by(id=student_id, is_archived=False).first()
        if not student:
            return jsonify({"success": False, "error": "Student not found"}), 404
        
        data = request.get_json() or {}

        first_name = _clean_name(data.get('first_name', student.first_name))
        last_name = _clean_name(data.get('last_name', student.last_name))
        middle_initial = _clean_middle_initial(data.get('middle_initial', student.middle_initial))
        student_id_value = (data.get('student_id', student.student_id) or '').strip()
        email = (data.get('email', student.email) or '').strip()
        gender = (data.get('gender', student.gender) or '').strip()
        college = (data.get('college', getattr(student, 'college', 'College of Engineering')) or '').strip()
        department = (data.get('department', getattr(student, 'department', 'Computer Engineering')) or '').strip()
        grade_level = (data.get('grade_level', student.grade_level) or '').strip()
        section = (data.get('section', student.section) or '').strip()
        contact_info = _clean_phone(data.get('contact_info', student.contact_info))
        guardian_name = _clean_name(data.get('guardian_name', student.guardian_name))
        guardian_contact = _clean_phone(data.get('guardian_contact', student.guardian_contact))

        if not _is_valid_name(first_name) or not _is_valid_name(last_name):
            return jsonify({"success": False, "error": "Student first and last name must contain letters only."}), 400

        if not _is_valid_name(guardian_name):
            return jsonify({"success": False, "error": "Guardian name must contain letters only."}), 400

        if not _is_valid_email(email):
            return jsonify({"success": False, "error": "Please enter a valid student email address."}), 400

        if not _is_valid_phone(contact_info):
            return jsonify({"success": False, "error": "Student contact number must start with 09 and have exactly 11 digits."}), 400

        if not _is_valid_phone(guardian_contact):
            return jsonify({"success": False, "error": "Guardian contact number must start with 09 and have exactly 11 digits."}), 400

        if not re.fullmatch(r"S\d{8}", student_id_value):
            return jsonify({"success": False, "error": "Student ID must be generated by the system."}), 400

        existing_student = Student.query.filter_by(student_id=student_id_value).first()
        if existing_student and existing_student.id != student.id:
            return jsonify({"success": False, "error": "A student with this ID already exists."}), 400

        student.first_name = first_name
        student.last_name = last_name
        student.middle_initial = middle_initial or None
        student.student_id = student_id_value
        student.email = email
        student.gender = gender
        student.college = college or 'College of Engineering'
        student.department = department or 'Computer Engineering'
        student.grade_level = grade_level
        student.section = section
        student.contact_info = contact_info
        student.guardian_name = guardian_name
        student.guardian_contact = guardian_contact
        
        db.session.commit()
        
        return jsonify({
            "success": True,
            "message": "Student updated successfully"
        })
    
    except Exception as e:
        db.session.rollback()
        return jsonify({"success": False, "error": str(e)}), 500


@admin_bp.route("/api/student/<int:student_id>", methods=["DELETE"])
def delete_student(student_id):
    """API endpoint to delete a student."""
    try:
        _ensure_student_academic_columns()
        student = Student.query.get(student_id)
        if not student:
            return jsonify({"success": False, "error": "Student not found"}), 404

        if getattr(student, "is_archived", False):
            return jsonify({"success": False, "error": "Student is already archived"}), 400

        student.is_archived = True
        student.archived_at = datetime.utcnow()
        db.session.commit()
        return jsonify({"success": True, "message": "Student archived successfully"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"success": False, "error": str(e)}), 500


@admin_bp.route("/api/students", methods=["GET"])
def get_students():
    _ensure_student_academic_columns()
    students = Student.query.filter_by(is_archived=False).all()
    student_list = [
        {
            "id": s.id,
            "student_id": s.student_id,
            "first_name": s.first_name,
            "middle_initial": s.middle_initial or "",
            "last_name": s.last_name,
            "name": s.name,
            "email": s.email,
            "gender": s.gender,
            "college": getattr(s, "college", "College of Engineering"),
            "department": getattr(s, "department", "Computer Engineering"),
            "grade_level": s.grade_level,
            "section": s.section,
            "guardian_name": s.guardian_name,
            "guardian_contact": s.guardian_contact,
            "contact_info": s.contact_info,
            "image": s.image or "",
        }
        for s in students
    ]
    return jsonify(student_list)




from flask import Blueprint, request, jsonify, render_template
import os, cv2, base64, pickle, numpy as np
import face_recognition
from concurrent.futures import ThreadPoolExecutor


ENCODINGS_PATH = "dataset/encodings.pkl"

# Load existing data or initialize
if os.path.exists(ENCODINGS_PATH):
    with open(ENCODINGS_PATH, "rb") as f:
        data = pickle.load(f)
        known_face_encodings = data.get("encodings", [])
        known_face_names = data.get("names", [])
        known_face_ids = data.get("ids", [])
        known_face_grades = data.get("grades", [])
        known_face_sections = data.get("sections", [])
else:
    known_face_encodings = []
    known_face_names = []
    known_face_ids = []
    known_face_grades = []
    known_face_sections = []

# Camera setup
camera = cv2.VideoCapture(0)

# Registration page
@admin_bp.route('/register')
def register():
    return render_template(
        "face_register.html",
        name=request.args.get('name', ''),
        student_id=request.args.get('student_id', ''),
        grade_level=request.args.get('grade_level', ''),
        section=request.args.get('section', '')
    )

# Capture current live frame
@admin_bp.route('/camera_frame')
def camera_frame():
    ret, frame = camera.read()
    if not ret:
        return Response(status=500)
    _, jpeg = cv2.imencode('.jpg', frame)
    return Response(jpeg.tobytes(), mimetype='image/jpeg')

# Capture frame for registration (base64)
@admin_bp.route('/capture_frame')
def capture_frame():
    ret, frame = camera.read()
    if not ret:
        return jsonify({"status": "failed", "message": "Camera read failed"}), 500
    _, jpeg = cv2.imencode('.jpg', frame)
    encoded = "data:image/jpeg;base64," + base64.b64encode(jpeg.tobytes()).decode('utf-8')
    return jsonify({"frame": encoded})

@admin_bp.route('/face_list')
def register_page():
    return render_template('face_List.html')

# Register face route
@admin_bp.route('/register_face', methods=['POST'])
def register_face():
    data = request.json
    frames = data.get('frames', [])
    name = data.get('name')
    student_id = data.get('studentId')
    grade_level = data.get('gradeLevel')
    section = data.get('section')

    if not all([name, student_id, grade_level, section, frames]):
        return jsonify({"status": "failed", "message": "Missing required fields or frames!"}), 400

    def encode_frame(img_data):
        try:
            img_bytes = base64.b64decode(img_data.split(',')[1])
            np_arr = np.frombuffer(img_bytes, np.uint8)
            frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
            if frame is None:
                return None
            enc = face_recognition.face_encodings(frame)
            return enc[0] if enc else None
        except Exception as e:
            print("Error encoding frame:", e)
            return None

    try:
        with ThreadPoolExecutor(max_workers=5) as executor:
            all_encodings = list(executor.map(encode_frame, frames))
            encodings = [enc for enc in all_encodings if enc is not None]

        if not encodings:
            return jsonify({"status": "failed", "message": "No face detected in frames!"}), 400

        avg_encoding = np.mean(encodings, axis=0)

        known_face_encodings.append(avg_encoding)
        known_face_names.append(name)
        known_face_ids.append(student_id)
        known_face_grades.append(grade_level)
        known_face_sections.append(section)

        os.makedirs("dataset", exist_ok=True)
        with open(ENCODINGS_PATH, "wb") as f:
            pickle.dump({
                "encodings": known_face_encodings,
                "names": known_face_names,
                "ids": known_face_ids,
                "grades": known_face_grades,
                "sections": known_face_sections
            }, f)

        return jsonify({"status": "success", "message": f"{name} ({student_id}) registered successfully!"})

    except Exception as e:
        print("Server error:", e)
        return jsonify({"status": "failed", "message": f"Server error: {e}"}), 500


# ====================================================
# 🔧 SYSTEM SETTINGS API
# ====================================================

@admin_bp.route("/api/upload-logo", methods=["POST"])
def upload_logo():
    """Upload school logo."""
    try:
        if 'logo' not in request.files:
            return jsonify({"success": False, "message": "No file uploaded"}), 400
        
        file = request.files['logo']
        
        if file.filename == '':
            return jsonify({"success": False, "message": "No file selected"}), 400
        
        # Validate file type (optional but recommended)
        allowed_extensions = {'png', 'jpg', 'jpeg', 'gif', 'svg'}
        file_ext = file.filename.rsplit('.', 1)[1].lower() if '.' in file.filename else ''
        
        if file_ext not in allowed_extensions:
            return jsonify({
                "success": False, 
                "message": f"Invalid file type. Allowed: {', '.join(allowed_extensions)}"
            }), 400
        
        # Generate unique filename
        filename = f"{uuid.uuid4().hex}_{secure_filename(file.filename)}"
        
        # Save to static/uploads folder
        upload_folder = os.path.join(current_app.root_path, "static", "uploads")
        os.makedirs(upload_folder, exist_ok=True)
        file_path = os.path.join(upload_folder, filename)
        file.save(file_path)
        
        return jsonify({
            "success": True,
            "filename": filename,
            "message": "Logo uploaded successfully"
        })
    
    except Exception as e:
        print(f"Error uploading logo: {e}")
        return jsonify({"success": False, "message": str(e)}), 500


def get_or_create_settings():
    """Helper function to get or create system settings."""
    settings = SystemSettings.query.first()
    if not settings:
        settings = SystemSettings()
        db.session.add(settings)
        db.session.commit()
    return settings


def get_or_create_formula_settings():
    """Helper function to get or create system formula settings."""
    settings = SystemFormulaSettings.query.first()
    if not settings:
        settings = SystemFormulaSettings()
        db.session.add(settings)
        db.session.commit()
    return settings


def get_or_create_campus_settings():
    """Helper function to get or create campus hierarchy settings."""
    settings = CollegeCampusSettings.query.first()
    if not settings:
        settings = CollegeCampusSettings()
        db.session.add(settings)
        db.session.commit()
    return settings


def _unique_non_empty(items):
    seen = set()
    results = []
    for item in items:
        value = str(item or "").strip()
        if not value:
            continue
        key = value.lower()
        if key in seen:
            continue
        seen.add(key)
        results.append(value)
    return results


def _validate_college_hierarchy(payload):
    if not isinstance(payload, dict):
        raise ValueError("College hierarchy must be an object")

    campus_name = str(payload.get("campus_name") or "").strip()
    colleges = payload.get("colleges")
    if not isinstance(colleges, list):
        raise ValueError("College hierarchy must include a colleges list")

    normalized = {
        "campus_name": campus_name or "Rizal Technological University - Pasig Campus",
        "colleges": [],
    }

    college_names = set()
    for college in colleges:
        if not isinstance(college, dict):
            continue
        college_name = str(college.get("name") or "").strip()
        if not college_name:
            continue
        college_key = college_name.lower()
        if college_key in college_names:
            continue
        college_names.add(college_key)

        departments = college.get("departments")
        if not isinstance(departments, list):
            departments = []

        normalized_departments = []
        department_names = set()
        for dept in departments:
            if not isinstance(dept, dict):
                continue
            dept_name = str(dept.get("name") or "").strip()
            if not dept_name:
                continue
            dept_key = dept_name.lower()
            if dept_key in department_names:
                continue
            department_names.add(dept_key)

            years = dept.get("years")
            if not isinstance(years, list):
                years = []

            normalized_years = []
            year_names = set()
            for year in years:
                if not isinstance(year, dict):
                    continue
                year_name = str(year.get("name") or "").strip()
                if not year_name:
                    continue
                year_key = year_name.lower()
                if year_key in year_names:
                    continue
                year_names.add(year_key)

                sections = _unique_non_empty(year.get("sections") or [])
                subjects = _unique_non_empty(year.get("subjects") or [])
                normalized_years.append(
                    {
                        "name": year_name,
                        "sections": sections,
                        "subjects": subjects,
                    }
                )

            if normalized_years:
                normalized_departments.append(
                    {
                        "name": dept_name,
                        "years": normalized_years,
                    }
                )

        if normalized_departments:
            normalized["colleges"].append(
                {
                    "name": college_name,
                    "departments": normalized_departments,
                }
            )

    if not normalized["colleges"]:
        raise ValueError("Add at least one college with department and year level")

    return normalized


def _derive_legacy_grade_mapping(hierarchy):
    grade_levels = []
    sections_by_grade = {}
    subjects_by_grade = {}

    colleges = hierarchy.get("colleges", []) if isinstance(hierarchy, dict) else []
    for college in colleges:
        for dept in college.get("departments", []):
            for year in dept.get("years", []):
                year_name = str(year.get("name") or "").strip()
                if not year_name:
                    continue
                if year_name not in grade_levels:
                    grade_levels.append(year_name)
                sections_by_grade.setdefault(year_name, [])
                subjects_by_grade.setdefault(year_name, [])

                for section in _unique_non_empty(year.get("sections") or []):
                    if section not in sections_by_grade[year_name]:
                        sections_by_grade[year_name].append(section)

                for subject in _unique_non_empty(year.get("subjects") or []):
                    if subject not in subjects_by_grade[year_name]:
                        subjects_by_grade[year_name].append(subject)

    if not grade_levels:
        grade_levels = ["1st Year", "2nd Year", "3rd Year", "4th Year"]
        sections_by_grade = {grade: [] for grade in grade_levels}
        subjects_by_grade = {grade: [] for grade in grade_levels}

    return {
        "grade_levels": grade_levels,
        "sections_by_grade": sections_by_grade,
        "subjects_by_grade": subjects_by_grade,
    }


def _norm_key(value):
    return str(value or "").strip().lower()


def _build_safe_rename_maps(old_hierarchy, new_hierarchy):
    """
    Build conservative rename maps using index-aligned comparisons only.
    This avoids accidental remapping when lists are inserted/removed/reordered.
    """
    maps = {
        "college": {},
        "department": {},
        "year": {},
        "section": {},
    }

    old_colleges = old_hierarchy.get("colleges", []) if isinstance(old_hierarchy, dict) else []
    new_colleges = new_hierarchy.get("colleges", []) if isinstance(new_hierarchy, dict) else []
    if len(old_colleges) != len(new_colleges):
        return maps

    for old_college, new_college in zip(old_colleges, new_colleges):
        old_college_name = str((old_college or {}).get("name") or "").strip()
        new_college_name = str((new_college or {}).get("name") or "").strip()
        old_college_key = _norm_key(old_college_name)

        if old_college_name and new_college_name and old_college_name != new_college_name:
            maps["college"][old_college_key] = new_college_name

        old_departments = (old_college or {}).get("departments", [])
        new_departments = (new_college or {}).get("departments", [])
        if len(old_departments) != len(new_departments):
            continue

        for old_dept, new_dept in zip(old_departments, new_departments):
            old_dept_name = str((old_dept or {}).get("name") or "").strip()
            new_dept_name = str((new_dept or {}).get("name") or "").strip()
            old_dept_key = _norm_key(old_dept_name)

            if old_college_name and old_dept_name and new_dept_name and old_dept_name != new_dept_name:
                maps["department"][(old_college_key, old_dept_key)] = new_dept_name

            old_years = (old_dept or {}).get("years", [])
            new_years = (new_dept or {}).get("years", [])
            if len(old_years) != len(new_years):
                continue

            for old_year, new_year in zip(old_years, new_years):
                old_year_name = str((old_year or {}).get("name") or "").strip()
                new_year_name = str((new_year or {}).get("name") or "").strip()
                old_year_key = _norm_key(old_year_name)

                if old_college_name and old_dept_name and old_year_name and new_year_name and old_year_name != new_year_name:
                    maps["year"][(old_college_key, old_dept_key, old_year_key)] = new_year_name

                old_sections = (old_year or {}).get("sections", [])
                new_sections = (new_year or {}).get("sections", [])
                if len(old_sections) != len(new_sections):
                    continue

                for old_section, new_section in zip(old_sections, new_sections):
                    old_section_name = str(old_section or "").strip()
                    new_section_name = str(new_section or "").strip()
                    if (
                        old_college_name
                        and old_dept_name
                        and old_year_name
                        and old_section_name
                        and new_section_name
                        and old_section_name != new_section_name
                    ):
                        maps["section"][(old_college_key, old_dept_key, old_year_key, _norm_key(old_section_name))] = new_section_name

    return maps


def _apply_student_academic_renames(rename_maps):
    students = Student.query.all()
    if not students:
        return {
            "updated_students": 0,
            "college_renames": 0,
            "department_renames": 0,
            "year_renames": 0,
            "section_renames": 0,
        }

    updated_students = 0
    college_renames = 0
    department_renames = 0
    year_renames = 0
    section_renames = 0

    for student in students:
        old_college = str(getattr(student, "college", "") or "").strip()
        old_department = str(getattr(student, "department", "") or "").strip()
        old_year = str(getattr(student, "grade_level", "") or "").strip()
        old_section = str(getattr(student, "section", "") or "").strip()

        old_college_key = _norm_key(old_college)
        old_department_key = _norm_key(old_department)
        old_year_key = _norm_key(old_year)
        old_section_key = _norm_key(old_section)

        changed = False

        new_college = rename_maps["college"].get(old_college_key)
        if new_college and new_college != old_college:
            student.college = new_college
            college_renames += 1
            changed = True

        new_department = rename_maps["department"].get((old_college_key, old_department_key))
        if new_department and new_department != old_department:
            student.department = new_department
            department_renames += 1
            changed = True

        new_year = rename_maps["year"].get((old_college_key, old_department_key, old_year_key))
        if new_year and new_year != old_year:
            student.grade_level = new_year
            year_renames += 1
            changed = True

        new_section = rename_maps["section"].get((old_college_key, old_department_key, old_year_key, old_section_key))
        if new_section and new_section != old_section:
            student.section = new_section
            section_renames += 1
            changed = True

        if changed:
            updated_students += 1

    return {
        "updated_students": updated_students,
        "college_renames": college_renames,
        "department_renames": department_renames,
        "year_renames": year_renames,
        "section_renames": section_renames,
    }


def _default_engineering_department_templates():
    return {
        "Mechanical Engineering": {
            "name": "Mechanical Engineering",
            "years": [
                {
                    "name": "1st Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Calculus 1", "Engineering Drawing", "Chemistry for Engineers"],
                },
                {
                    "name": "2nd Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Thermodynamics", "Mechanics of Materials", "Manufacturing Processes"],
                },
                {
                    "name": "3rd Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Fluid Mechanics", "Machine Design", "Heat Transfer"],
                },
                {
                    "name": "4th Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Plant Design", "Mechatronics", "Capstone Project"],
                },
            ],
        },
        "Computer Engineering": {
            "name": "Computer Engineering",
            "years": [
                {
                    "name": "1st Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Programming Fundamentals", "Discrete Mathematics", "NSTP 1"],
                },
                {
                    "name": "2nd Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Data Structures", "Digital Logic Design", "Object-Oriented Programming"],
                },
                {
                    "name": "3rd Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Microprocessors", "Embedded Systems", "Operating Systems"],
                },
                {
                    "name": "4th Year",
                    "sections": ["A", "E", "P"],
                    "subjects": ["Computer Networks", "Computer Architecture", "Capstone Design"],
                },
            ],
        },
    }


def _ensure_engineering_departments(hierarchy):
    if not isinstance(hierarchy, dict):
        return hierarchy, False

    colleges = hierarchy.get("colleges")
    if not isinstance(colleges, list):
        return hierarchy, False

    templates = _default_engineering_department_templates()
    changed = False
    target_college = None

    for college in colleges:
        if isinstance(college, dict) and str(college.get("name") or "").strip().lower() == "college of engineering":
            target_college = college
            break

    if target_college is None:
        target_college = {
            "name": "College of Engineering",
            "departments": [],
        }
        colleges.append(target_college)
        changed = True

    departments = target_college.get("departments")
    if not isinstance(departments, list):
        departments = []
        target_college["departments"] = departments
        changed = True

    existing = {str(dept.get("name") or "").strip().lower() for dept in departments if isinstance(dept, dict)}
    for required_name in ("Mechanical Engineering", "Computer Engineering"):
        if required_name.lower() not in existing:
            departments.append(json.loads(json.dumps(templates[required_name])))
            changed = True

    return hierarchy, changed


def _normalize_section_initials(hierarchy):
    """Normalize legacy section initials to A/E/P where old A/B patterns exist."""
    if not isinstance(hierarchy, dict):
        return hierarchy, False

    colleges = hierarchy.get("colleges")
    if not isinstance(colleges, list):
        return hierarchy, False

    changed = False
    for college in colleges:
        if not isinstance(college, dict):
            continue
        for dept in college.get("departments", []) or []:
            if not isinstance(dept, dict):
                continue
            for year in dept.get("years", []) or []:
                if not isinstance(year, dict):
                    continue

                sections = year.get("sections")
                if not isinstance(sections, list):
                    continue

                cleaned = [str(s or "").strip().upper() for s in sections if str(s or "").strip()]
                if not cleaned:
                    continue

                legacy_set = set(cleaned)
                if legacy_set.issubset({"A", "B"}):
                    year["sections"] = ["A", "E", "P"]
                    changed = True

    return hierarchy, changed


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
        fn = node.func.id
        args = [_safe_formula_eval(arg, variables) for arg in node.args]

        if fn == "min":
            return min(args)
        if fn == "max":
            return max(args)
        if fn == "round":
            if len(args) == 1:
                return round(args[0])
            if len(args) == 2:
                return round(args[0], int(args[1]))
            raise ValueError("round() supports 1 or 2 arguments")
        if fn == "abs":
            if len(args) != 1:
                raise ValueError("abs() expects 1 argument")
            return abs(args[0])

    raise ValueError("Unsupported expression")


def _validate_formula(expression, variables):
    expr = str(expression or "").strip()
    if not expr:
        raise ValueError("Formula cannot be empty")
    parsed = ast.parse(expr, mode="eval")
    _safe_formula_eval(parsed, variables)
    return expr


@admin_bp.route("/api/settings", methods=["GET"])
def get_settings():
    """Get current system settings."""
    try:
        settings = get_or_create_settings()
        formula_settings = get_or_create_formula_settings()
        campus_settings = get_or_create_campus_settings()
        hierarchy = campus_settings.get_hierarchy()

        hierarchy, changed_engineering = _ensure_engineering_departments(hierarchy)
        hierarchy, changed_sections = _normalize_section_initials(hierarchy)
        if changed_engineering or changed_sections:
            campus_settings.set_hierarchy(hierarchy)
            db.session.commit()

        legacy_mapping = _derive_legacy_grade_mapping(hierarchy)
        
        return jsonify({
            "success": True,
            "settings": {
                # School Information
                "school_name": settings.school_name,
                "school_logo": settings.school_logo,
                "school_address": settings.school_address,
                "school_contact": settings.school_contact,
                "school_email": settings.school_email,
                
                # Academic Year
                "academic_year": settings.academic_year,
                "current_term": settings.current_term,

                # College Configuration
                "campus_name": campus_settings.campus_name,
                "college_hierarchy": hierarchy,
                
                # Legacy Grade Configuration (derived for compatibility)
                "grade_levels": legacy_mapping["grade_levels"],
                "sections_by_grade": legacy_mapping["sections_by_grade"],
                "subjects_by_grade": legacy_mapping["subjects_by_grade"],
                
                # Default Weights
                "default_score_weight": settings.default_score_weight,
                "default_attendance_weight": settings.default_attendance_weight,
                "allow_teacher_override": settings.allow_teacher_override,
                "default_recitation_formula": formula_settings.recitation_formula,
                "default_attendance_formula": formula_settings.attendance_formula,
                
                # System Preferences
                "minimum_attendance_percentage": settings.minimum_attendance_percentage,
                "passing_grade": settings.passing_grade,
                "honor_roll_grade": settings.honor_roll_grade,
            }
        })
    except Exception as e:
        print(f"Error getting settings: {e}")
        return jsonify({"success": False, "message": str(e)}), 500


@admin_bp.route("/api/settings", methods=["POST"])
def update_settings():
    """Update system settings."""
    try:
        settings = get_or_create_settings()
        formula_settings = get_or_create_formula_settings()
        campus_settings = get_or_create_campus_settings()
        data = request.get_json()
        migration_summary = None
        
        # Update School Information
        if "school_name" in data:
            settings.school_name = data["school_name"]
        if "school_logo" in data:
            settings.school_logo = data["school_logo"]
        if "school_address" in data:
            settings.school_address = data["school_address"]
        if "school_contact" in data:
            settings.school_contact = data["school_contact"]
        if "school_email" in data:
            settings.school_email = data["school_email"]
        
        # Update Academic Year
        if "academic_year" in data:
            settings.academic_year = data["academic_year"]
        if "current_term" in data:
            settings.current_term = data["current_term"]

        # Update College-Centered Configuration
        if "campus_name" in data:
            campus_settings.campus_name = str(data["campus_name"] or "").strip() or campus_settings.campus_name
        if "college_hierarchy" in data:
            previous_hierarchy = campus_settings.get_hierarchy()
            normalized_hierarchy = _validate_college_hierarchy(data["college_hierarchy"])
            if "campus_name" in data and data.get("campus_name"):
                normalized_hierarchy["campus_name"] = campus_settings.campus_name
            campus_settings.set_hierarchy(normalized_hierarchy)

            if bool(data.get("migrate_student_academics")):
                previous_normalized = _validate_college_hierarchy(previous_hierarchy)
                rename_maps = _build_safe_rename_maps(previous_normalized, normalized_hierarchy)
                migration_summary = _apply_student_academic_renames(rename_maps)

            # Keep existing grade-based consumers working by storing a derived mapping.
            derived = _derive_legacy_grade_mapping(normalized_hierarchy)
            settings.set_grade_levels(derived["grade_levels"])
            settings.set_sections_by_grade(derived["sections_by_grade"])
            settings.set_subjects_by_grade(derived["subjects_by_grade"])
        
        # Update Legacy Grade Configuration (backward compatibility)
        if "grade_levels" in data:
            settings.set_grade_levels(data["grade_levels"])
        if "sections_by_grade" in data:
            settings.set_sections_by_grade(data["sections_by_grade"])
        if "subjects_by_grade" in data:
            settings.set_subjects_by_grade(data["subjects_by_grade"])
        
        # Update Default Weights
        if "default_score_weight" in data:
            weight = float(data["default_score_weight"])
            if 0 <= weight <= 1:
                settings.default_score_weight = weight
        if "default_attendance_weight" in data:
            weight = float(data["default_attendance_weight"])
            if 0 <= weight <= 1:
                settings.default_attendance_weight = weight
        if "allow_teacher_override" in data:
            settings.allow_teacher_override = bool(data["allow_teacher_override"])

        if "default_recitation_formula" in data:
            recitation_probe = {
                "raw_average": 85,
                "total_points": 340,
                "score_entries": 4,
                "subject_count": 4,
            }
            formula_settings.recitation_formula = _validate_formula(data["default_recitation_formula"], recitation_probe)

        if "default_attendance_formula" in data:
            attendance_probe = {
                "attendance_rate": 90,
                "present_count": 18,
                "late_count": 2,
                "absent_count": 1,
                "total_days": 21,
            }
            formula_settings.attendance_formula = _validate_formula(data["default_attendance_formula"], attendance_probe)
        
        # Update System Preferences
        if "minimum_attendance_percentage" in data:
            settings.minimum_attendance_percentage = float(data["minimum_attendance_percentage"])
        if "passing_grade" in data:
            settings.passing_grade = float(data["passing_grade"])
        if "honor_roll_grade" in data:
            settings.honor_roll_grade = float(data["honor_roll_grade"])
        
        # Update timestamp
        settings.updated_at = datetime.utcnow()
        formula_settings.updated_at = datetime.utcnow()
        campus_settings.updated_at = datetime.utcnow()
        
        db.session.commit()

        hierarchy = campus_settings.get_hierarchy()
        legacy_mapping = _derive_legacy_grade_mapping(hierarchy)
        
        response_payload = {
            "success": True,
            "message": "Settings updated successfully",
            "settings": {
                "school_name": settings.school_name,
                "academic_year": settings.academic_year,
                "current_term": settings.current_term,
                "campus_name": campus_settings.campus_name,
                "college_hierarchy": hierarchy,
                "grade_levels": legacy_mapping["grade_levels"],
                "sections_by_grade": legacy_mapping["sections_by_grade"],
                "subjects_by_grade": legacy_mapping["subjects_by_grade"],
                "default_recitation_formula": formula_settings.recitation_formula,
                "default_attendance_formula": formula_settings.attendance_formula,
            }
        }

        if migration_summary is not None:
            response_payload["migration"] = migration_summary

        return jsonify(response_payload)
    except ValueError as e:
        return jsonify({"success": False, "message": f"Invalid value: {str(e)}"}), 400
    except Exception as e:
        db.session.rollback()
        print(f"Error updating settings: {e}")
        return jsonify({"success": False, "message": str(e)}), 500


@admin_bp.route("/api/dashboard-stats", methods=["GET"])
def dashboard_stats():
    """Get dashboard statistics for overview."""
    try:
        _ensure_student_academic_columns()
        # Count teachers
        total_teachers = Teacher.query.count()
        
        # Count students
        total_students = Student.query.filter_by(is_archived=False).count()
        
        # Count registered faces from face database (like face_list page)
        total_faces = 0
        # Use the root directory's face_database.pkl (same level as SmartC folder)
        face_db_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), 'face_database.pkl')
        
        print(f"[DEBUG] Looking for face database at: {face_db_path}")
        print(f"[DEBUG] File exists: {os.path.exists(face_db_path)}")
        
        if os.path.exists(face_db_path):
            try:
                with open(face_db_path, 'rb') as f:
                    face_database = pickle.load(f)
                    # Count total persons across all sections
                    for section_name, section_data in face_database.get('sections', {}).items():
                        total_faces += len(section_data)
                    print(f"[DEBUG] Total faces counted from face database: {total_faces}")
            except Exception as e:
                print(f"Error loading face database: {e}")
                # Fallback to counting from database records
                teachers_with_faces = Teacher.query.filter(Teacher.photo.isnot(None)).count()
                students_with_faces = Student.query.filter(
                    Student.image.isnot(None),
                    Student.is_archived.is_(False)
                ).count()
                total_faces = teachers_with_faces + students_with_faces
        else:
            # Fallback if face database doesn't exist
            teachers_with_faces = Teacher.query.filter(Teacher.photo.isnot(None)).count()
            students_with_faces = Student.query.filter(
                Student.image.isnot(None),
                Student.is_archived.is_(False)
            ).count()
            total_faces = teachers_with_faces + students_with_faces
        
        # Count unique classes from teachers
        unique_classes = set()
        teachers = Teacher.query.all()
        for teacher in teachers:
            if teacher.assigned_classes:
                try:
                    classes = json.loads(teacher.assigned_classes) if isinstance(teacher.assigned_classes, str) else teacher.assigned_classes
                    if isinstance(classes, list):
                        for cls in classes:
                            if isinstance(cls, dict):
                                grade = cls.get('grade', '')
                                section = cls.get('section', '')
                                if grade and section:
                                    unique_classes.add(f"{grade}-{section}")
                except:
                    pass
        
        total_classes = len(unique_classes)
        
        return jsonify({
            "success": True,
            "total_teachers": total_teachers,
            "total_students": total_students,
            "total_faces": total_faces,
            "total_classes": total_classes
        })
    except Exception as e:
        print(f"Error getting dashboard stats: {e}")
        return jsonify({
            "success": False,
            "message": str(e),
            "total_teachers": 0,
            "total_students": 0,
            "total_faces": 0,
            "total_classes": 0
        }), 500
