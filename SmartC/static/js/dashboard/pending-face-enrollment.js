document.addEventListener("DOMContentLoaded", () => {
  const tableBody = document.getElementById("pendingEnrollmentTableBody");
  const emptyState = document.getElementById("pendingEnrollmentEmpty");
  const errorState = document.getElementById("pendingEnrollmentError");
  const refreshBtn = document.getElementById("refreshPendingEnrollments");

  const termsModal = document.getElementById("teacherFaceTermsModal");
  const termsAcceptBtn = document.getElementById("teacherTermsAccept");
  const termsDeclineBtn = document.getElementById("teacherTermsDecline");

  let pendingStudentIdForEnrollment = null;

  if (!tableBody) {
    return;
  }

  function showError(message) {
    if (!errorState) {
      return;
    }
    errorState.textContent = message;
    errorState.classList.remove("hidden");
  }

  function hideError() {
    if (!errorState) {
      return;
    }
    errorState.classList.add("hidden");
    errorState.textContent = "";
  }

  function setLoadingRow() {
    tableBody.innerHTML = '<tr><td colspan="7" class="px-4 py-4 text-center text-gray-500">Loading pending students...</td></tr>';
  }

  function setEmptyState(show) {
    if (!emptyState) {
      return;
    }
    if (show) {
      emptyState.classList.remove("hidden");
    } else {
      emptyState.classList.add("hidden");
    }
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function renderRows(students) {
    tableBody.innerHTML = "";

    if (!Array.isArray(students) || students.length === 0) {
      tableBody.innerHTML = '<tr><td colspan="7" class="px-4 py-4 text-center text-gray-500">No pending students found for your assigned classes.</td></tr>';
      setEmptyState(true);
      return;
    }

    setEmptyState(false);

    students.forEach((student) => {
      const row = document.createElement("tr");
      row.innerHTML = `
        <td class="px-4 py-3">
          <div class="font-medium text-gray-900">${escapeHtml(student.name)}</div>
        </td>
        <td class="px-4 py-3 text-gray-700">${escapeHtml(student.student_id)}</td>
        <td class="px-4 py-3 text-gray-700">${escapeHtml(student.college || "College of Engineering")}</td>
        <td class="px-4 py-3 text-gray-700">${escapeHtml(student.department || "Computer Engineering")}</td>
        <td class="px-4 py-3 text-gray-700">${escapeHtml(student.grade_level)}</td>
        <td class="px-4 py-3 text-gray-700">${escapeHtml(student.section || student.strand || "-")}</td>
        <td class="px-4 py-3">
          <button
            class="enroll-face-btn px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 text-sm font-medium"
            data-student-id="${escapeHtml(student.student_id)}"
          >
            Enroll Face
          </button>
        </td>
      `;
      tableBody.appendChild(row);
    });

    const enrollButtons = tableBody.querySelectorAll(".enroll-face-btn");
    enrollButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        pendingStudentIdForEnrollment = btn.getAttribute("data-student-id");
        if (termsModal) {
          termsModal.classList.remove("hidden");
          termsModal.classList.add("flex");
        }
      });
    });
  }

  function closeTermsModal() {
    if (!termsModal) {
      return;
    }
    termsModal.classList.add("hidden");
    termsModal.classList.remove("flex");
  }

  async function loadPendingEnrollments() {
    hideError();
    setLoadingRow();

    try {
      const response = await fetch("/api/teacher/pending-face-enrollments", {
        method: "GET",
        headers: { "Content-Type": "application/json" }
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        renderRows([]);
        showError(data.message || "Failed to load pending students.");
        return;
      }

      renderRows(data.students || []);
    } catch (error) {
      renderRows([]);
      showError("Could not load pending students. Please try again.");
      console.error("Pending enrollment load error:", error);
    }
  }

  refreshBtn?.addEventListener("click", loadPendingEnrollments);
  document.getElementById("assignedClassSelect")?.addEventListener("change", loadPendingEnrollments);

  termsDeclineBtn?.addEventListener("click", () => {
    closeTermsModal();
    pendingStudentIdForEnrollment = null;
  });

  termsAcceptBtn?.addEventListener("click", () => {
    if (!pendingStudentIdForEnrollment) {
      closeTermsModal();
      return;
    }

    const studentId = encodeURIComponent(pendingStudentIdForEnrollment);
    window.location.href = `/teacher/enroll-face/${studentId}`;
  });

  termsModal?.addEventListener("click", (event) => {
    if (event.target === termsModal) {
      closeTermsModal();
      pendingStudentIdForEnrollment = null;
    }
  });

  loadPendingEnrollments();
});
