// ====================================================
// ADMIN SYSTEM SETTINGS
// ====================================================

document.addEventListener("DOMContentLoaded", () => {
  console.log("✅ Admin Settings JS Loaded");

  // Elements
  const systemSettingsBtn = document.getElementById("system-settings-btn");
  const systemSettingsModal = document.getElementById("systemSettingsModal");
  const closeSettingsModal = document.getElementById("closeSettingsModal");
  const cancelSettingsBtn = document.getElementById("cancelSettingsBtn");
  const systemSettingsForm = document.getElementById("systemSettingsForm");
  const settingsNotification = document.getElementById("settingsNotification");
  
  // Form elements
  const schoolName = document.getElementById("schoolName");
  const schoolLogo = document.getElementById("schoolLogo");
  const schoolLogoFile = document.getElementById("schoolLogoFile");
  const logoImage = document.getElementById("logoImage");
  const logoPlaceholder = document.getElementById("logoPlaceholder");
  const schoolAddress = document.getElementById("schoolAddress");
  const schoolContact = document.getElementById("schoolContact");
  const schoolEmail = document.getElementById("schoolEmail");
  const academicYear = document.getElementById("academicYear");
  const currentTerm = document.getElementById("currentTerm");
  const defaultScoreWeight = document.getElementById("defaultScoreWeight");
  const defaultAttendanceWeight = document.getElementById("defaultAttendanceWeight");
  const scoreWeightDisplay = document.getElementById("scoreWeightDisplay");
  const attendanceWeightDisplay = document.getElementById("attendanceWeightDisplay");
  const defaultRecitationFormula = document.getElementById("defaultRecitationFormula");
  const defaultAttendanceFormula = document.getElementById("defaultAttendanceFormula");
  const adminFormulaValidation = document.getElementById("adminFormulaValidation");
  const testAdminFormulaBtn = document.getElementById("testAdminFormulaBtn");
  const adminRecitationTestOutput = document.getElementById("adminRecitationTestOutput");
  const adminAttendanceTestOutput = document.getElementById("adminAttendanceTestOutput");
  const adminFormulaTestMessage = document.getElementById("adminFormulaTestMessage");
  const adminProfileButtons = document.querySelectorAll(".admin-test-profile-btn");

  const adminTestRawAverage = document.getElementById("adminTestRawAverage");
  const adminTestTotalPoints = document.getElementById("adminTestTotalPoints");
  const adminTestScoreEntries = document.getElementById("adminTestScoreEntries");
  const adminTestSubjectCount = document.getElementById("adminTestSubjectCount");
  const adminTestAttendanceRate = document.getElementById("adminTestAttendanceRate");
  const adminTestPresentCount = document.getElementById("adminTestPresentCount");
  const adminTestLateCount = document.getElementById("adminTestLateCount");
  const adminTestAbsentCount = document.getElementById("adminTestAbsentCount");
  const adminTestTotalDays = document.getElementById("adminTestTotalDays");
  const allowTeacherOverride = document.getElementById("allowTeacherOverride");
  const minimumAttendance = document.getElementById("minimumAttendance");
  const passingGrade = document.getElementById("passingGrade");
  const honorRollGrade = document.getElementById("honorRollGrade");
  const gradeLevelsList = document.getElementById("gradeLevelsList");
  const addGradeBtn = document.getElementById("addGradeBtn");
  const sectionsList = document.getElementById("sectionsList");
  const subjectsList = document.getElementById("subjectsList");
  const campusName = document.getElementById("campusName");
  const loadRtuTemplateBtn = document.getElementById("loadRtuTemplateBtn");
  const loadExpandedRtuTemplateBtn = document.getElementById("loadExpandedRtuTemplateBtn");
  const exportHierarchyBtn = document.getElementById("exportHierarchyBtn");
  const importHierarchyBtn = document.getElementById("importHierarchyBtn");
  const importHierarchyFile = document.getElementById("importHierarchyFile");
  const migrateStudentAcademics = document.getElementById("migrateStudentAcademics");

  let currentSettings = null;
  const DEFAULT_COLLEGE_HIERARCHY = {
    campus_name: "Rizal Technological University - Pasig Campus",
    colleges: [
      {
        name: "College of Engineering",
        departments: [
          {
            name: "Civil Engineering",
            years: [
              {
                name: "1st Year",
                sections: ["A", "E", "P"],
                subjects: ["Engineering Mathematics 1", "NSTP 1", "Physics for Engineers"],
              },
            ],
          },
          {
            name: "Mechanical Engineering",
            years: [
              {
                name: "1st Year",
                sections: ["A", "E", "P"],
                subjects: ["Calculus 1", "Engineering Drawing", "Chemistry for Engineers"],
              },
            ],
          },
          {
            name: "Computer Engineering",
            years: [
              {
                name: "1st Year",
                sections: ["A", "E", "P"],
                subjects: ["Programming Fundamentals", "Discrete Mathematics", "NSTP 1"],
              },
            ],
          },
        ],
      },
      {
        name: "College of Accountancy",
        departments: [
          {
            name: "Accountancy",
            years: [
              {
                name: "1st Year",
                sections: ["A", "E", "P"],
                subjects: ["Fundamentals of Accounting", "Business Mathematics", "NSTP 1"],
              },
            ],
          },
        ],
      },
    ],
  };

  const EXPANDED_RTU_HIERARCHY = {
    campus_name: "Rizal Technological University - Pasig Campus",
    colleges: [
      {
        name: "College of Engineering",
        departments: [
          {
            name: "Civil Engineering",
            years: [
              { name: "1st Year", sections: ["A", "E", "P"], subjects: ["Engineering Mathematics 1", "NSTP 1", "Physics for Engineers"] },
              { name: "2nd Year", sections: ["A", "E", "P"], subjects: ["Engineering Mathematics 2", "Statics of Rigid Bodies", "CAD Fundamentals"] },
              { name: "3rd Year", sections: ["A", "E", "P"], subjects: ["Structural Theory", "Hydraulics", "Transportation Engineering"] },
              { name: "4th Year", sections: ["A", "E", "P"], subjects: ["Capstone Design", "Construction Management", "Engineering Ethics"] },
            ],
          },
          {
            name: "Mechanical Engineering",
            years: [
              { name: "1st Year", sections: ["A", "E", "P"], subjects: ["Calculus 1", "Engineering Drawing", "Chemistry for Engineers"] },
              { name: "2nd Year", sections: ["A", "E", "P"], subjects: ["Thermodynamics", "Mechanics of Materials", "Manufacturing Processes"] },
              { name: "3rd Year", sections: ["A", "E", "P"], subjects: ["Fluid Mechanics", "Machine Design", "Heat Transfer"] },
              { name: "4th Year", sections: ["A", "E", "P"], subjects: ["Plant Design", "Mechatronics", "Capstone Project"] },
            ],
          },
          {
            name: "Computer Engineering",
            years: [
              { name: "1st Year", sections: ["A", "E", "P"], subjects: ["Programming Fundamentals", "Discrete Mathematics", "NSTP 1"] },
              { name: "2nd Year", sections: ["A", "E", "P"], subjects: ["Data Structures", "Digital Logic Design", "Object-Oriented Programming"] },
              { name: "3rd Year", sections: ["A", "E", "P"], subjects: ["Microprocessors", "Embedded Systems", "Operating Systems"] },
              { name: "4th Year", sections: ["A", "E", "P"], subjects: ["Computer Networks", "Computer Architecture", "Capstone Design"] },
            ],
          },
        ],
      },
      {
        name: "College of Accountancy",
        departments: [
          {
            name: "Accountancy",
            years: [
              { name: "1st Year", sections: ["A", "E", "P"], subjects: ["Fundamentals of Accounting", "Business Mathematics", "NSTP 1"] },
              { name: "2nd Year", sections: ["A", "E", "P"], subjects: ["Intermediate Accounting 1", "Taxation 1", "Business Law"] },
              { name: "3rd Year", sections: ["A", "E", "P"], subjects: ["Cost Accounting", "Auditing Theory", "Taxation 2"] },
              { name: "4th Year", sections: ["A", "E", "P"], subjects: ["Auditing Practice", "Strategic Management", "Capstone Research"] },
            ],
          },
        ],
      },
      {
        name: "College of Business and Entrepreneurship",
        departments: [
          {
            name: "Business Administration",
            years: [
              { name: "1st Year", sections: ["A", "E", "P"], subjects: ["Principles of Management", "Microeconomics", "Business Communication"] },
              { name: "2nd Year", sections: ["A", "E", "P"], subjects: ["Marketing Management", "Operations Management", "Business Statistics"] },
              { name: "3rd Year", sections: ["A", "E", "P"], subjects: ["Human Resource Management", "Financial Management", "Research Methods"] },
              { name: "4th Year", sections: ["A", "E", "P"], subjects: ["Strategic Management", "Business Ethics", "Practicum"] },
            ],
          },
        ],
      },
      {
        name: "College of Information and Computing Sciences",
        departments: [
          {
            name: "Information Technology",
            years: [
              { name: "1st Year", sections: ["A", "E", "P"], subjects: ["Programming 1", "Discrete Mathematics", "NSTP 1"] },
              { name: "2nd Year", sections: ["A", "E", "P"], subjects: ["Data Structures", "Web Development", "Database Systems"] },
              { name: "3rd Year", sections: ["A", "E", "P"], subjects: ["Software Engineering", "Networking", "Information Assurance"] },
              { name: "4th Year", sections: ["A", "E", "P"], subjects: ["Capstone Project", "Systems Integration", "IT Project Management"] },
            ],
          },
        ],
      },
    ],
  };

  // Open settings modal
  systemSettingsBtn?.addEventListener("click", () => {
    openSettingsModal();
  });

  // Close settings modal
  closeSettingsModal?.addEventListener("click", closeSettings);
  cancelSettingsBtn?.addEventListener("click", closeSettings);

  // Sync sliders
  defaultScoreWeight?.addEventListener("input", (e) => {
    const value = parseInt(e.target.value);
    scoreWeightDisplay.textContent = `${value}%`;
    defaultAttendanceWeight.value = 100 - value;
    attendanceWeightDisplay.textContent = `${100 - value}%`;
  });

  defaultAttendanceWeight?.addEventListener("input", (e) => {
    const value = parseInt(e.target.value);
    attendanceWeightDisplay.textContent = `${value}%`;
    defaultScoreWeight.value = 100 - value;
    scoreWeightDisplay.textContent = `${100 - value}%`;
  });

  // Add grade level button
  addGradeBtn?.addEventListener("click", () => {
    ensureCollegeHierarchy();
    const collegeName = prompt("Enter college name (e.g., College of Engineering):");
    if (!collegeName) return;

    const trimmedCollege = collegeName.trim();
    if (!trimmedCollege) {
      showNotification("⚠️ College name cannot be empty", "error");
      return;
    }

    const exists = currentSettings.college_hierarchy.colleges.some(
      (college) => String(college.name || "").toLowerCase() === trimmedCollege.toLowerCase()
    );
    if (exists) {
      showNotification("⚠️ College already exists", "error");
      return;
    }

    currentSettings.college_hierarchy.colleges.push({
      name: trimmedCollege,
      departments: [],
    });

    renderGradeLevels();
    renderSections();
    renderSubjects();
    showNotification(`✅ College \"${trimmedCollege}\" added successfully`, "success");
  });

  campusName?.addEventListener("input", () => {
    ensureCollegeHierarchy();
    currentSettings.college_hierarchy.campus_name = String(campusName.value || "").trim() || DEFAULT_COLLEGE_HIERARCHY.campus_name;
  });

  loadRtuTemplateBtn?.addEventListener("click", () => {
    if (!confirm("Replace current hierarchy with the RTU Pasig starter template?")) return;
    applyHierarchyTemplate(DEFAULT_COLLEGE_HIERARCHY);
    showNotification("✅ RTU Pasig starter template loaded", "success");
  });

  loadExpandedRtuTemplateBtn?.addEventListener("click", () => {
    if (!confirm("Replace current hierarchy with the expanded RTU Pasig template?")) return;
    applyHierarchyTemplate(EXPANDED_RTU_HIERARCHY);
    showNotification("✅ Expanded RTU template loaded", "success");
  });

  exportHierarchyBtn?.addEventListener("click", exportHierarchyJson);
  importHierarchyBtn?.addEventListener("click", () => importHierarchyFile?.click());
  importHierarchyFile?.addEventListener("change", importHierarchyJson);

  testAdminFormulaBtn?.addEventListener("click", runAdminFormulaTest);

  adminProfileButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const profile = btn.dataset.profile;
      applyAdminTestProfile(profile);
      adminProfileButtons.forEach((b) => b.classList.remove("border-indigo-500", "bg-indigo-50", "text-indigo-700"));
      btn.classList.add("border-indigo-500", "bg-indigo-50", "text-indigo-700");
      runAdminFormulaTest();
    });
  });

  // Handle logo file selection
  schoolLogoFile?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      // Validate file size (2MB max)
      if (file.size > 2 * 1024 * 1024) {
        showNotification("⚠️ Logo file size must be less than 2MB", "error");
        schoolLogoFile.value = "";
        return;
      }
      
      // Validate file type
      if (!file.type.startsWith("image/")) {
        showNotification("⚠️ Please select a valid image file", "error");
        schoolLogoFile.value = "";
        return;
      }
      
      // Preview the image
      const reader = new FileReader();
      reader.onload = (e) => {
        logoImage.src = e.target.result;
        logoImage.classList.remove("hidden");
        logoPlaceholder.classList.add("hidden");
      };
      reader.readAsDataURL(file);
    }
  });

  // Submit form
  systemSettingsForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    saveSettings();
  });

  // ====================================================
  // FUNCTIONS
  // ====================================================

  function openSettingsModal() {
    systemSettingsModal.classList.remove("hidden");
    systemSettingsModal.classList.add("flex");
    loadSettings();
  }

  function closeSettings() {
    systemSettingsModal.classList.remove("flex");
    systemSettingsModal.classList.add("hidden");
  }

  async function loadSettings() {
    try {
      const response = await fetch("/admin/api/settings");
      const data = await response.json();

      if (data.success) {
        currentSettings = data.settings;
        populateForm(currentSettings);
      } else {
        showNotification("Error loading settings: " + data.message, "error");
      }
    } catch (error) {
      console.error("Error loading settings:", error);
      showNotification("Failed to load settings", "error");
    }
  }

  function populateForm(settings) {
    // School Information
    schoolName.value = settings.school_name || "";
    schoolLogo.value = settings.school_logo || "";
    
    // Display current logo if exists
    if (settings.school_logo) {
      logoImage.src = `/static/uploads/${settings.school_logo}`;
      logoImage.classList.remove("hidden");
      logoPlaceholder.classList.add("hidden");
    } else {
      logoImage.classList.add("hidden");
      logoPlaceholder.classList.remove("hidden");
    }
    
    schoolAddress.value = settings.school_address || "";
    schoolContact.value = settings.school_contact || "";
    schoolEmail.value = settings.school_email || "";

    // Academic Year
    academicYear.value = settings.academic_year || "";
    currentTerm.value = settings.current_term || "";

    // Default Weights
    const scorePercent = Math.round(settings.default_score_weight * 100);
    const attendancePercent = Math.round(settings.default_attendance_weight * 100);
    defaultScoreWeight.value = scorePercent;
    defaultAttendanceWeight.value = attendancePercent;
    scoreWeightDisplay.textContent = `${scorePercent}%`;
    attendanceWeightDisplay.textContent = `${attendancePercent}%`;
    allowTeacherOverride.checked = settings.allow_teacher_override;
    defaultRecitationFormula.value = settings.default_recitation_formula || "raw_average";
    defaultAttendanceFormula.value = settings.default_attendance_formula || "(present_count + 0.5 * late_count) / max(total_days, 1) * 100";

    // System Preferences
    minimumAttendance.value = settings.minimum_attendance_percentage || 75;
    passingGrade.value = settings.passing_grade || 60;
    honorRollGrade.value = settings.honor_roll_grade || 90;

    // College Configuration
    ensureCollegeHierarchy();
    if (campusName) {
      campusName.value = currentSettings.college_hierarchy.campus_name || DEFAULT_COLLEGE_HIERARCHY.campus_name;
    }
    renderGradeLevels();
    renderSections();
    renderSubjects();

    runAdminFormulaTest();
  }

  function ensureCollegeHierarchy() {
    if (!currentSettings) return;
    const incoming = currentSettings.college_hierarchy;
    if (!incoming || !Array.isArray(incoming.colleges)) {
      currentSettings.college_hierarchy = JSON.parse(JSON.stringify(DEFAULT_COLLEGE_HIERARCHY));
      return;
    }

    currentSettings.college_hierarchy.campus_name =
      String(incoming.campus_name || DEFAULT_COLLEGE_HIERARCHY.campus_name).trim() ||
      DEFAULT_COLLEGE_HIERARCHY.campus_name;

    currentSettings.college_hierarchy.colleges = incoming.colleges
      .filter((college) => college && typeof college === "object")
      .map((college) => {
        const name = String(college.name || "").trim();
        const departments = Array.isArray(college.departments) ? college.departments : [];
        return {
          name,
          departments: departments
            .filter((dept) => dept && typeof dept === "object")
            .map((dept) => {
              const deptName = String(dept.name || "").trim();
              const years = Array.isArray(dept.years) ? dept.years : [];
              return {
                name: deptName,
                years: years
                  .filter((year) => year && typeof year === "object")
                  .map((year) => ({
                    name: String(year.name || "").trim(),
                    sections: Array.isArray(year.sections)
                      ? [...new Set(year.sections.map((s) => String(s || "").trim()).filter(Boolean))]
                      : [],
                    subjects: Array.isArray(year.subjects)
                      ? [...new Set(year.subjects.map((s) => String(s || "").trim()).filter(Boolean))]
                      : [],
                  }))
                  .filter((year) => year.name),
              };
            })
            .filter((dept) => dept.name),
        };
      })
      .filter((college) => college.name);

    if (campusName) {
      campusName.value = currentSettings.college_hierarchy.campus_name || DEFAULT_COLLEGE_HIERARCHY.campus_name;
    }
  }

  function applyHierarchyTemplate(templateData) {
    ensureCollegeHierarchy();
    currentSettings.college_hierarchy = JSON.parse(JSON.stringify(templateData));
    if (campusName) {
      campusName.value = currentSettings.college_hierarchy.campus_name || DEFAULT_COLLEGE_HIERARCHY.campus_name;
    }
    renderGradeLevels();
    renderSections();
    renderSubjects();
  }

  function exportHierarchyJson() {
    try {
      ensureCollegeHierarchy();
      const payload = JSON.stringify(currentSettings.college_hierarchy, null, 2);
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const timestamp = new Date().toISOString().slice(0, 10);
      const a = document.createElement("a");
      a.href = url;
      a.download = `rtu-campus-hierarchy-${timestamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showNotification("✅ Hierarchy exported", "success");
    } catch (error) {
      showNotification(`❌ Export failed: ${error.message}`, "error");
    }
  }

  async function importHierarchyJson(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.colleges)) {
        throw new Error("JSON must contain a colleges array");
      }
      applyHierarchyTemplate(parsed);
      showNotification("✅ Hierarchy imported", "success");
    } catch (error) {
      showNotification(`❌ Import failed: ${error.message}`, "error");
    } finally {
      if (importHierarchyFile) importHierarchyFile.value = "";
    }
  }

  function renderGradeLevels() {
    if (!currentSettings) return;
    ensureCollegeHierarchy();

    gradeLevelsList.innerHTML = "";
    const colleges = currentSettings.college_hierarchy.colleges || [];
    colleges.forEach((college, collegeIndex) => {
      const div = document.createElement("div");
      div.className = "flex items-center gap-2";
      div.innerHTML = `
        <span class="px-3 py-1 bg-blue-100 text-blue-700 rounded">${college.name}</span>
        <button type="button" class="text-green-600 hover:text-green-700 text-xs border border-green-300 rounded px-2 py-1" onclick="addDepartment(${collegeIndex})">+ Department</button>
        <button type="button" class="text-red-500 hover:text-red-700" onclick="removeCollege(${collegeIndex})">
          <span class="material-symbols-outlined text-sm">delete</span>
        </button>
      `;
      gradeLevelsList.appendChild(div);
    });

    if (colleges.length === 0) {
      gradeLevelsList.innerHTML = '<p class="text-sm text-gray-500">No colleges yet. Add your first college.</p>';
    }
  }

  function renderSections() {
    if (!currentSettings) return;
    ensureCollegeHierarchy();

    sectionsList.innerHTML = "";
    const colleges = currentSettings.college_hierarchy.colleges || [];
    colleges.forEach((college, collegeIndex) => {
      const collegeCard = document.createElement("div");
      collegeCard.className = "border rounded-lg p-3 bg-gray-50";

      const deptBlocks = (college.departments || [])
        .map((dept, deptIndex) => {
          const yearBlocks = (dept.years || [])
            .map((year, yearIndex) => {
              const sectionTags = (year.sections || [])
                .map(
                  (section, sectionIndex) =>
                    `<span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-xs flex items-center gap-1">${section}<button type="button" class="text-red-500" onclick="removeSection(${collegeIndex}, ${deptIndex}, ${yearIndex}, ${sectionIndex})">×</button></span>`
                )
                .join("");
              return `
                <div class="border rounded p-2 bg-white">
                  <div class="flex items-center justify-between gap-2 mb-2">
                    <span class="font-medium text-sm">${year.name}</span>
                    <div class="flex items-center gap-2">
                      <button type="button" class="text-xs text-blue-600 border border-blue-300 rounded px-2 py-1" onclick="addSection(${collegeIndex}, ${deptIndex}, ${yearIndex})">+ Section</button>
                      <button type="button" class="text-xs text-red-600" onclick="removeYear(${collegeIndex}, ${deptIndex}, ${yearIndex})">Remove Year</button>
                    </div>
                  </div>
                  <div class="flex flex-wrap gap-2">${sectionTags || '<span class="text-xs text-gray-500">No sections yet</span>'}</div>
                </div>
              `;
            })
            .join("");

          return `
            <div class="border rounded p-3 bg-white mb-3">
              <div class="flex items-center justify-between gap-2 mb-2">
                <span class="font-medium text-sm">${dept.name}</span>
                <div class="flex items-center gap-2">
                  <button type="button" class="text-xs text-indigo-600 border border-indigo-300 rounded px-2 py-1" onclick="addYear(${collegeIndex}, ${deptIndex})">+ Year</button>
                  <button type="button" class="text-xs text-red-600" onclick="removeDepartment(${collegeIndex}, ${deptIndex})">Remove Department</button>
                </div>
              </div>
              <div class="space-y-2">${yearBlocks || '<p class="text-xs text-gray-500">No year levels yet</p>'}</div>
            </div>
          `;
        })
        .join("");

      collegeCard.innerHTML = `
        <div class="font-semibold mb-3 text-gray-800">${college.name}</div>
        ${deptBlocks || '<p class="text-sm text-gray-500">No departments yet. Use + Department in the Colleges section.</p>'}
      `;
      sectionsList.appendChild(collegeCard);
    });

    if (colleges.length === 0) {
      sectionsList.innerHTML = '<p class="text-sm text-gray-500">Add at least one college first.</p>';
    }
  }

  function renderSubjects() {
    if (!currentSettings) return;
    ensureCollegeHierarchy();

    subjectsList.innerHTML = "";
    const colleges = currentSettings.college_hierarchy.colleges || [];
    colleges.forEach((college, collegeIndex) => {
      (college.departments || []).forEach((dept, deptIndex) => {
        (dept.years || []).forEach((year, yearIndex) => {
          const card = document.createElement("div");
          card.className = "border rounded-lg p-3";
          const subjects = year.subjects || [];
          card.innerHTML = `
            <div class="font-medium mb-2">${college.name} • ${dept.name} • ${year.name}</div>
            <div class="flex flex-wrap gap-2 mb-2">
              ${subjects
                .map(
                  (subject, subjectIndex) =>
                    `<span class="px-2 py-1 bg-green-100 text-green-700 rounded text-sm flex items-center gap-1">${subject}<button type="button" class="text-red-500 hover:text-red-700" onclick="removeSubject(${collegeIndex}, ${deptIndex}, ${yearIndex}, ${subjectIndex})">×</button></span>`
                )
                .join("") || '<span class="text-xs text-gray-500">No subjects yet</span>'}
            </div>
            <button type="button" class="text-sm text-green-500 hover:text-green-700" onclick="addSubject(${collegeIndex}, ${deptIndex}, ${yearIndex})">
              + Add Subject
            </button>
          `;
          subjectsList.appendChild(card);
        });
      });
    });

    if (!subjectsList.innerHTML.trim()) {
      subjectsList.innerHTML = '<p class="text-sm text-gray-500">Add departments and year levels before adding subjects.</p>';
    }
  }

  async function saveSettings() {
    try {
      // Validate inputs before saving
      const minAttendance = parseFloat(minimumAttendance.value);
      const passing = parseFloat(passingGrade.value);
      const honor = parseFloat(honorRollGrade.value);
      
      // Validation checks
      if (minAttendance < 0 || minAttendance > 100) {
        showNotification("⚠️ Minimum attendance must be between 0-100%", "error");
        minimumAttendance.focus();
        return;
      }
      
      if (passing < 0 || passing > 100) {
        showNotification("⚠️ Passing grade must be between 0-100", "error");
        passingGrade.focus();
        return;
      }
      
      if (honor < 0 || honor > 100) {
        showNotification("⚠️ Honor roll grade must be between 0-100", "error");
        honorRollGrade.focus();
        return;
      }
      
      if (honor < passing) {
        showNotification("⚠️ Honor roll grade should be higher than passing grade", "error");
        honorRollGrade.focus();
        return;
      }
      
      if (!schoolName.value.trim()) {
        showNotification("⚠️ School name is required", "error");
        schoolName.focus();
        return;
      }
      
      if (!academicYear.value.trim()) {
        showNotification("⚠️ Academic year is required", "error");
        academicYear.focus();
        return;
      }
      
      ensureCollegeHierarchy();
      if (!currentSettings.college_hierarchy.colleges.length) {
        showNotification("⚠️ At least one college is required", "error");
        return;
      }

      if (!defaultRecitationFormula.value.trim() || !defaultAttendanceFormula.value.trim()) {
        showFormulaValidation("⚠️ Recitation and attendance formulas are required.", "error");
        return;
      }

      showFormulaValidation("", "clear");

      // Handle logo upload if a new file was selected
      let logoFilename = schoolLogo.value;
      if (schoolLogoFile.files.length > 0) {
        const formData = new FormData();
        formData.append("logo", schoolLogoFile.files[0]);
        
        const uploadResponse = await fetch("/admin/api/upload-logo", {
          method: "POST",
          body: formData,
        });
        
        const uploadResult = await uploadResponse.json();
        if (uploadResult.success) {
          logoFilename = uploadResult.filename;
          showNotification("✅ Logo uploaded successfully", "success");
        } else {
          showNotification("⚠️ Logo upload failed: " + uploadResult.message, "error");
          // Continue anyway with other settings
        }
      }

      const settingsData = {
        school_name: schoolName.value,
        school_logo: logoFilename,
        school_address: schoolAddress.value,
        school_contact: schoolContact.value,
        school_email: schoolEmail.value,
        academic_year: academicYear.value,
        current_term: currentTerm.value,
        campus_name: (campusName?.value || currentSettings.college_hierarchy.campus_name || DEFAULT_COLLEGE_HIERARCHY.campus_name).trim(),
        college_hierarchy: currentSettings.college_hierarchy,
        default_score_weight: parseFloat(defaultScoreWeight.value) / 100,
        default_attendance_weight: parseFloat(defaultAttendanceWeight.value) / 100,
        default_recitation_formula: defaultRecitationFormula.value.trim(),
        default_attendance_formula: defaultAttendanceFormula.value.trim(),
        migrate_student_academics: Boolean(migrateStudentAcademics?.checked),
        allow_teacher_override: allowTeacherOverride.checked,
        minimum_attendance_percentage: minAttendance,
        passing_grade: passing,
        honor_roll_grade: honor,
      };

      const response = await fetch("/admin/api/settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(settingsData),
      });

      const data = await response.json();

      if (data.success) {
        if (data.migration) {
          const m = data.migration;
          showNotification(
            `✅ Settings saved. Migrated ${m.updated_students || 0} student record(s): ` +
            `college ${m.college_renames || 0}, department ${m.department_renames || 0}, ` +
            `year ${m.year_renames || 0}, section ${m.section_renames || 0}.`,
            "success"
          );
        } else {
          showNotification("✅ Settings saved successfully! Refreshing...", "success");
        }
        setTimeout(() => {
          closeSettings();
          // Reload to apply new settings
          window.location.reload();
        }, 1500);
      } else {
        showNotification("❌ Error: " + data.message, "error");
      }
    } catch (error) {
      console.error("Error saving settings:", error);
      showNotification("❌ Failed to save settings", "error");
    }
  }

  function showNotification(message, type) {
    settingsNotification.textContent = message;
    settingsNotification.className = `mb-4 p-3 rounded-lg ${
      type === "success"
        ? "bg-green-100 text-green-700 border border-green-200"
        : "bg-red-100 text-red-700 border border-red-200"
    }`;
    settingsNotification.classList.remove("hidden");

    setTimeout(() => {
      settingsNotification.classList.add("hidden");
    }, 5000);
  }

  function parseNum(el, fallback = 0) {
    const v = Number(el?.value);
    return Number.isFinite(v) ? v : fallback;
  }

  function safeEvalFormula(expression, variables) {
    const expr = String(expression || "").trim();
    if (!expr) throw new Error("Formula cannot be empty");
    if (/[^0-9a-zA-Z_+\-*/().,%\s]/.test(expr)) {
      throw new Error("Formula contains invalid characters");
    }

    const allowedNames = new Set([...Object.keys(variables), "min", "max", "round", "abs"]);
    const ids = expr.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    for (const id of ids) {
      if (!allowedNames.has(id)) {
        throw new Error(`Unknown variable/function: ${id}`);
      }
    }

    const fn = new Function(...Object.keys(variables), "min", "max", "round", "abs", `return (${expr});`);
    const result = fn(...Object.values(variables), Math.min, Math.max, Math.round, Math.abs);
    if (!Number.isFinite(result)) {
      throw new Error("Formula result is invalid");
    }
    return Math.max(0, Math.min(100, Number(result)));
  }

  function runAdminFormulaTest() {
    const recitationVars = {
      raw_average: parseNum(adminTestRawAverage, 85),
      total_points: parseNum(adminTestTotalPoints, 340),
      score_entries: parseNum(adminTestScoreEntries, 4),
      subject_count: parseNum(adminTestSubjectCount, 4),
    };

    const attendanceVars = {
      attendance_rate: parseNum(adminTestAttendanceRate, 90),
      present_count: parseNum(adminTestPresentCount, 18),
      late_count: parseNum(adminTestLateCount, 2),
      absent_count: parseNum(adminTestAbsentCount, 1),
      total_days: parseNum(adminTestTotalDays, 21),
    };

    try {
      const recResult = safeEvalFormula(defaultRecitationFormula.value, recitationVars);
      const attResult = safeEvalFormula(defaultAttendanceFormula.value, attendanceVars);

      if (adminRecitationTestOutput) adminRecitationTestOutput.textContent = `${recResult.toFixed(2)}%`;
      if (adminAttendanceTestOutput) adminAttendanceTestOutput.textContent = `${attResult.toFixed(2)}%`;
      if (adminFormulaTestMessage) {
        adminFormulaTestMessage.className = "text-xs text-green-600 mt-2";
        adminFormulaTestMessage.textContent = "Preview successful. These are sample outputs only.";
      }
    } catch (error) {
      if (adminRecitationTestOutput) adminRecitationTestOutput.textContent = "-";
      if (adminAttendanceTestOutput) adminAttendanceTestOutput.textContent = "-";
      if (adminFormulaTestMessage) {
        adminFormulaTestMessage.className = "text-xs text-red-600 mt-2";
        adminFormulaTestMessage.textContent = `Formula test failed: ${error.message}`;
      }
    }
  }

  function applyAdminTestProfile(profile) {
    const profiles = {
      high: {
        raw_average: 95,
        total_points: 475,
        score_entries: 5,
        subject_count: 5,
        attendance_rate: 98,
        present_count: 24,
        late_count: 1,
        absent_count: 0,
        total_days: 25,
      },
      average: {
        raw_average: 82,
        total_points: 328,
        score_entries: 4,
        subject_count: 4,
        attendance_rate: 87,
        present_count: 20,
        late_count: 2,
        absent_count: 1,
        total_days: 23,
      },
      risk: {
        raw_average: 68,
        total_points: 204,
        score_entries: 3,
        subject_count: 3,
        attendance_rate: 72,
        present_count: 14,
        late_count: 4,
        absent_count: 5,
        total_days: 23,
      },
    };

    const p = profiles[profile];
    if (!p) return;

    if (adminTestRawAverage) adminTestRawAverage.value = p.raw_average;
    if (adminTestTotalPoints) adminTestTotalPoints.value = p.total_points;
    if (adminTestScoreEntries) adminTestScoreEntries.value = p.score_entries;
    if (adminTestSubjectCount) adminTestSubjectCount.value = p.subject_count;
    if (adminTestAttendanceRate) adminTestAttendanceRate.value = p.attendance_rate;
    if (adminTestPresentCount) adminTestPresentCount.value = p.present_count;
    if (adminTestLateCount) adminTestLateCount.value = p.late_count;
    if (adminTestAbsentCount) adminTestAbsentCount.value = p.absent_count;
    if (adminTestTotalDays) adminTestTotalDays.value = p.total_days;
  }

  function showFormulaValidation(message, type) {
    if (!adminFormulaValidation) return;

    if (type === "clear") {
      adminFormulaValidation.classList.add("hidden");
      adminFormulaValidation.textContent = "";
      return;
    }

    adminFormulaValidation.classList.remove("hidden");
    adminFormulaValidation.className = `text-sm rounded-lg px-3 py-2 ${
      type === "error"
        ? "bg-red-100 text-red-700 border border-red-200"
        : "bg-green-100 text-green-700 border border-green-200"
    }`;
    adminFormulaValidation.textContent = message;
  }

  // ====================================================
  // GLOBAL FUNCTIONS (called from inline onclick)
  // ====================================================

  window.removeCollege = (collegeIndex) => {
    ensureCollegeHierarchy();
    const college = currentSettings.college_hierarchy.colleges[collegeIndex];
    if (!college) return;
    if (confirm(`Remove ${college.name} and all departments, years, sections, and subjects?`)) {
      currentSettings.college_hierarchy.colleges.splice(collegeIndex, 1);
      renderGradeLevels();
      renderSections();
      renderSubjects();
    }
  };

  window.addDepartment = (collegeIndex) => {
    ensureCollegeHierarchy();
    const college = currentSettings.college_hierarchy.colleges[collegeIndex];
    if (!college) return;
    const deptName = prompt(`Add department for ${college.name}:`);
    if (!deptName) return;
    const trimmed = deptName.trim();
    if (!trimmed) {
      showNotification("⚠️ Department name cannot be empty", "error");
      return;
    }
    const exists = (college.departments || []).some(
      (dept) => String(dept.name || "").toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      showNotification("⚠️ Department already exists in this college", "error");
      return;
    }
    college.departments.push({ name: trimmed, years: [] });
    renderSections();
    renderSubjects();
    showNotification(`✅ Department \"${trimmed}\" added`, "success");
  };

  window.removeDepartment = (collegeIndex, deptIndex) => {
    ensureCollegeHierarchy();
    const college = currentSettings.college_hierarchy.colleges[collegeIndex];
    if (!college || !college.departments?.[deptIndex]) return;
    const department = college.departments[deptIndex];
    if (confirm(`Remove department ${department.name} and all its year data?`)) {
      college.departments.splice(deptIndex, 1);
      renderSections();
      renderSubjects();
    }
  };

  window.addYear = (collegeIndex, deptIndex) => {
    ensureCollegeHierarchy();
    const department = currentSettings.college_hierarchy.colleges[collegeIndex]?.departments?.[deptIndex];
    if (!department) return;
    const yearName = prompt(`Add year level for ${department.name} (e.g., 1st Year):`);
    if (!yearName) return;
    const trimmed = yearName.trim();
    if (!trimmed) {
      showNotification("⚠️ Year level cannot be empty", "error");
      return;
    }
    const exists = (department.years || []).some(
      (year) => String(year.name || "").toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      showNotification("⚠️ Year level already exists in this department", "error");
      return;
    }
    department.years.push({ name: trimmed, sections: ["A", "E", "P"], subjects: [] });
    renderSections();
    renderSubjects();
    showNotification(`✅ Year level \"${trimmed}\" added with default sections A, E, P`, "success");
  };

  window.removeYear = (collegeIndex, deptIndex, yearIndex) => {
    ensureCollegeHierarchy();
    const department = currentSettings.college_hierarchy.colleges[collegeIndex]?.departments?.[deptIndex];
    if (!department || !department.years?.[yearIndex]) return;
    const year = department.years[yearIndex];
    if (confirm(`Remove ${year.name} and all its sections/subjects?`)) {
      department.years.splice(yearIndex, 1);
      renderSections();
      renderSubjects();
    }
  };

  window.addSection = (collegeIndex, deptIndex, yearIndex) => {
    ensureCollegeHierarchy();
    const year = currentSettings.college_hierarchy.colleges[collegeIndex]?.departments?.[deptIndex]?.years?.[yearIndex];
    if (!year) return;
    const sectionName = prompt(`Add section for ${year.name} (recommended initials: A, E, P):`);
    if (!sectionName) return;
    const trimmed = sectionName.trim();
    if (!trimmed) {
      showNotification("⚠️ Section name cannot be empty", "error");
      return;
    }
    if (trimmed.toUpperCase() === "B") {
      showNotification("⚠️ Use section initials A, E, or P instead of B.", "error");
      return;
    }
    const exists = (year.sections || []).some((section) => section.toLowerCase() === trimmed.toLowerCase());
    if (exists) {
      showNotification("⚠️ Section already exists for this year", "error");
      return;
    }
    year.sections.push(trimmed);
    renderSections();
    showNotification(`✅ Section \"${trimmed}\" added`, "success");
  };

  window.removeSection = (collegeIndex, deptIndex, yearIndex, sectionIndex) => {
    ensureCollegeHierarchy();
    const year = currentSettings.college_hierarchy.colleges[collegeIndex]?.departments?.[deptIndex]?.years?.[yearIndex];
    if (!year || !Array.isArray(year.sections) || year.sections[sectionIndex] === undefined) return;
    const removed = year.sections[sectionIndex];
    year.sections.splice(sectionIndex, 1);
    renderSections();
    showNotification(`✅ Section \"${removed}\" removed`, "success");
  };

  window.addSubject = (collegeIndex, deptIndex, yearIndex) => {
    ensureCollegeHierarchy();
    const year = currentSettings.college_hierarchy.colleges[collegeIndex]?.departments?.[deptIndex]?.years?.[yearIndex];
    if (!year) return;
    const subjectName = prompt(`Add subject for ${year.name}:`);
    if (!subjectName) return;
    const trimmed = subjectName.trim();
    if (!trimmed) {
      showNotification("⚠️ Subject name cannot be empty", "error");
      return;
    }
    const exists = (year.subjects || []).some((subject) => subject.toLowerCase() === trimmed.toLowerCase());
    if (exists) {
      showNotification("⚠️ Subject already exists for this year", "error");
      return;
    }
    year.subjects.push(trimmed);
    renderSubjects();
    showNotification(`✅ Subject \"${trimmed}\" added`, "success");
  };

  window.removeSubject = (collegeIndex, deptIndex, yearIndex, subjectIndex) => {
    ensureCollegeHierarchy();
    const year = currentSettings.college_hierarchy.colleges[collegeIndex]?.departments?.[deptIndex]?.years?.[yearIndex];
    if (!year || !Array.isArray(year.subjects) || year.subjects[subjectIndex] === undefined) return;
    const removed = year.subjects[subjectIndex];
    year.subjects.splice(subjectIndex, 1);
    renderSubjects();
    showNotification(`✅ Subject \"${removed}\" removed`, "success");
  };
});
