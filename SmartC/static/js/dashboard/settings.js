// ====================================================
// SETTINGS MODAL FUNCTIONALITY - SEPARATE FORMULAS
// ====================================================

(function() {
    'use strict';

    const DEFAULT_RECITATION_FORMULA = 'raw_average';
    const DEFAULT_ATTENDANCE_FORMULA = '(present_count + 0.5 * late_count) / max(total_days, 1) * 100';

    const settingsModal = document.getElementById('settingsModal');
    const settingsBtn = document.getElementById('settings-btn');
    const closeSettingsModal = document.getElementById('closeSettingsModal');
    const cancelSettingsBtn = document.getElementById('cancelSettingsBtn');
    const saveSettingsBtn = document.getElementById('saveSettingsBtn');
    const resetSettingsBtn = document.getElementById('resetSettingsBtn');

    const recitationFormulaInput = document.getElementById('recitationFormulaInput');
    const attendanceFormulaInput = document.getElementById('attendanceFormulaInput');
    const currentRecitationFormula = document.getElementById('currentRecitationFormula');
    const currentAttendanceFormula = document.getElementById('currentAttendanceFormula');
    const validationMessage = document.getElementById('validationMessage');
    const presetButtons = document.querySelectorAll('.formula-preset-btn');

    const testFormulaBtn = document.getElementById('testFormulaBtn');
    const testProfileButtons = document.querySelectorAll('.test-profile-btn');
    const customProfileName = document.getElementById('customProfileName');
    const saveCustomProfileBtn = document.getElementById('saveCustomProfileBtn');
    const customProfilesList = document.getElementById('customProfilesList');
    const recitationTestOutput = document.getElementById('recitationTestOutput');
    const attendanceTestOutput = document.getElementById('attendanceTestOutput');
    const formulaTestMessage = document.getElementById('formulaTestMessage');

    const testRawAverage = document.getElementById('testRawAverage');
    const testTotalPoints = document.getElementById('testTotalPoints');
    const testScoreEntries = document.getElementById('testScoreEntries');
    const testSubjectCount = document.getElementById('testSubjectCount');

    const testAttendanceRate = document.getElementById('testAttendanceRate');
    const testPresentCount = document.getElementById('testPresentCount');
    const testLateCount = document.getElementById('testLateCount');
    const testAbsentCount = document.getElementById('testAbsentCount');
    const testTotalDays = document.getElementById('testTotalDays');

    const CUSTOM_PROFILE_STORAGE_KEY = 'teacherFormulaCustomProfiles.v1';

    let originalSettings = {
        recitation_formula: DEFAULT_RECITATION_FORMULA,
        attendance_formula: DEFAULT_ATTENDANCE_FORMULA,
    };

    function showNotification(message, type = 'info') {
        const notification = document.createElement('div');
        notification.className = `fixed top-4 right-4 z-[60] px-6 py-4 rounded-lg shadow-lg transition-all duration-300 transform translate-x-0 ${
            type === 'success' ? 'bg-green-500' :
            type === 'error' ? 'bg-red-500' :
            'bg-blue-500'
        } text-white font-medium`;
        notification.textContent = message;
        document.body.appendChild(notification);

        setTimeout(() => {
            notification.style.transform = 'translateX(400px)';
            setTimeout(() => {
                if (notification.parentNode) {
                    document.body.removeChild(notification);
                }
            }, 300);
        }, 3000);
    }

    function updateFormulaPreview() {
        const recitation = (recitationFormulaInput?.value || '').trim();
        const attendance = (attendanceFormulaInput?.value || '').trim();

        if (currentRecitationFormula) {
            currentRecitationFormula.textContent = recitation || DEFAULT_RECITATION_FORMULA;
        }
        if (currentAttendanceFormula) {
            currentAttendanceFormula.textContent = attendance || DEFAULT_ATTENDANCE_FORMULA;
        }

        validateInputs();
    }

    function parseNumber(inputEl, fallback = 0) {
        const value = Number(inputEl?.value);
        return Number.isFinite(value) ? value : fallback;
    }

    function getCurrentTestInputs() {
        return {
            raw_average: parseNumber(testRawAverage, 85),
            total_points: parseNumber(testTotalPoints, 340),
            score_entries: parseNumber(testScoreEntries, 4),
            subject_count: parseNumber(testSubjectCount, 4),
            attendance_rate: parseNumber(testAttendanceRate, 90),
            present_count: parseNumber(testPresentCount, 18),
            late_count: parseNumber(testLateCount, 2),
            absent_count: parseNumber(testAbsentCount, 1),
            total_days: parseNumber(testTotalDays, 21),
        };
    }

    function applyInputSnapshot(values) {
        if (testRawAverage) testRawAverage.value = values.raw_average ?? 85;
        if (testTotalPoints) testTotalPoints.value = values.total_points ?? 340;
        if (testScoreEntries) testScoreEntries.value = values.score_entries ?? 4;
        if (testSubjectCount) testSubjectCount.value = values.subject_count ?? 4;
        if (testAttendanceRate) testAttendanceRate.value = values.attendance_rate ?? 90;
        if (testPresentCount) testPresentCount.value = values.present_count ?? 18;
        if (testLateCount) testLateCount.value = values.late_count ?? 2;
        if (testAbsentCount) testAbsentCount.value = values.absent_count ?? 1;
        if (testTotalDays) testTotalDays.value = values.total_days ?? 21;
    }

    function readCustomProfiles() {
        try {
            const raw = localStorage.getItem(CUSTOM_PROFILE_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    function writeCustomProfiles(profiles) {
        localStorage.setItem(CUSTOM_PROFILE_STORAGE_KEY, JSON.stringify(profiles));
    }

    function renderCustomProfiles() {
        if (!customProfilesList) {
            return;
        }

        const profiles = readCustomProfiles();
        if (!profiles.length) {
            customProfilesList.innerHTML = '<p class="text-xs text-gray-500">No custom scenarios saved yet.</p>';
            return;
        }

        customProfilesList.innerHTML = profiles.map((profile) => {
            const safeName = String(profile.name || 'Untitled').replace(/"/g, '&quot;');
            return `
                <div class="flex items-center justify-between gap-2 bg-white border rounded-lg px-2 py-2">
                    <span class="text-sm text-gray-700 truncate" title="${safeName}">${safeName}</span>
                    <div class="flex items-center gap-1">
                        <button type="button" class="apply-custom-profile px-2 py-1 text-xs rounded border hover:bg-gray-50" data-id="${profile.id}">Apply</button>
                        <button type="button" class="delete-custom-profile px-2 py-1 text-xs rounded border border-red-200 text-red-700 hover:bg-red-50" data-id="${profile.id}">Delete</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function saveCurrentAsCustomProfile() {
        const name = String(customProfileName?.value || '').trim();
        if (!name) {
            showNotification('Enter a scenario name before saving.', 'error');
            return;
        }

        const profiles = readCustomProfiles();
        const profile = {
            id: Date.now(),
            name,
            values: getCurrentTestInputs(),
        };

        profiles.unshift(profile);
        writeCustomProfiles(profiles.slice(0, 20));
        if (customProfileName) {
            customProfileName.value = '';
        }

        renderCustomProfiles();
        showNotification('Custom scenario saved.', 'success');
    }

    function applyCustomProfile(profileId) {
        const profiles = readCustomProfiles();
        const profile = profiles.find((p) => String(p.id) === String(profileId));
        if (!profile) {
            showNotification('Saved scenario not found.', 'error');
            return;
        }

        applyInputSnapshot(profile.values || {});
        if (formulaTestMessage) {
            formulaTestMessage.className = 'text-xs text-indigo-600 mt-2';
            formulaTestMessage.textContent = `Loaded custom scenario: ${profile.name}`;
        }
        runFormulaTest();
    }

    function deleteCustomProfile(profileId) {
        const profiles = readCustomProfiles();
        const nextProfiles = profiles.filter((p) => String(p.id) !== String(profileId));
        writeCustomProfiles(nextProfiles);
        renderCustomProfiles();
    }

    function safeEvaluateFormula(expression, variables) {
        const expr = String(expression || '').trim();
        if (!expr) {
            throw new Error('Formula cannot be empty');
        }

        if (/[^0-9a-zA-Z_+\-*/().,%\s]/.test(expr)) {
            throw new Error('Formula contains invalid characters');
        }

        const allowedNames = new Set([
            ...Object.keys(variables),
            'min',
            'max',
            'round',
            'abs'
        ]);

        const identifiers = expr.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
        for (const name of identifiers) {
            if (!allowedNames.has(name)) {
                throw new Error(`Unknown variable or function: ${name}`);
            }
        }

        const fn = new Function(
            ...Object.keys(variables),
            'min',
            'max',
            'round',
            'abs',
            `return (${expr});`
        );

        const result = fn(
            ...Object.values(variables),
            Math.min,
            Math.max,
            Math.round,
            Math.abs
        );

        if (!Number.isFinite(result)) {
            throw new Error('Formula result is not a valid number');
        }

        return Math.max(0, Math.min(100, Number(result)));
    }

    function runFormulaTest() {
        const inputs = getCurrentTestInputs();
        const recitationVars = {
            raw_average: inputs.raw_average,
            total_points: inputs.total_points,
            score_entries: inputs.score_entries,
            subject_count: inputs.subject_count,
        };

        const attendanceVars = {
            attendance_rate: inputs.attendance_rate,
            present_count: inputs.present_count,
            late_count: inputs.late_count,
            absent_count: inputs.absent_count,
            total_days: inputs.total_days,
        };

        const recitationFormula = recitationFormulaInput?.value || '';
        const attendanceFormula = attendanceFormulaInput?.value || '';

        try {
            const recitationResult = safeEvaluateFormula(recitationFormula, recitationVars);
            const attendanceResult = safeEvaluateFormula(attendanceFormula, attendanceVars);

            if (recitationTestOutput) {
                recitationTestOutput.textContent = `${recitationResult.toFixed(2)}%`;
            }
            if (attendanceTestOutput) {
                attendanceTestOutput.textContent = `${attendanceResult.toFixed(2)}%`;
            }
            if (formulaTestMessage) {
                formulaTestMessage.className = 'text-xs text-green-600 mt-2';
                formulaTestMessage.textContent = 'Preview successful. These are sample outputs only.';
            }
        } catch (error) {
            if (recitationTestOutput) {
                recitationTestOutput.textContent = '-';
            }
            if (attendanceTestOutput) {
                attendanceTestOutput.textContent = '-';
            }
            if (formulaTestMessage) {
                formulaTestMessage.className = 'text-xs text-red-600 mt-2';
                formulaTestMessage.textContent = `Formula test failed: ${error.message}`;
            }
        }
    }

    function applyTestProfile(profileKey) {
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
                label: 'High Performer profile loaded.'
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
                label: 'Average Student profile loaded.'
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
                label: 'At Risk profile loaded.'
            }
        };

        const profile = profiles[profileKey];
        if (!profile) {
            return;
        }

        applyInputSnapshot(profile);

        if (formulaTestMessage) {
            formulaTestMessage.className = 'text-xs text-indigo-600 mt-2';
            formulaTestMessage.textContent = profile.label;
        }

        runFormulaTest();
    }

    function validateInputs() {
        const recitation = (recitationFormulaInput?.value || '').trim();
        const attendance = (attendanceFormulaInput?.value || '').trim();
        let message = '';

        if (!recitation || !attendance) {
            message = 'Both recitation and attendance formulas are required.';
        } else if (recitation.length > 400 || attendance.length > 400) {
            message = 'Formula is too long. Keep each formula under 400 characters.';
        }

        if (!validationMessage || !saveSettingsBtn) {
            return !message;
        }

        if (message) {
            validationMessage.classList.remove('hidden');
            validationMessage.className = 'px-4 py-3 rounded-lg bg-yellow-50 border border-yellow-200';
            validationMessage.querySelector('p').textContent = `⚠️ ${message}`;
            saveSettingsBtn.disabled = true;
            saveSettingsBtn.classList.add('opacity-50', 'cursor-not-allowed');
            return false;
        }

        validationMessage.classList.add('hidden');
        saveSettingsBtn.disabled = false;
        saveSettingsBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        return true;
    }

    function updateUIFromSettings(settings) {
        if (recitationFormulaInput) {
            recitationFormulaInput.value = settings.recitation_formula || DEFAULT_RECITATION_FORMULA;
        }
        if (attendanceFormulaInput) {
            attendanceFormulaInput.value = settings.attendance_formula || DEFAULT_ATTENDANCE_FORMULA;
        }
        updateFormulaPreview();
    }

    async function loadSettings() {
        try {
            const response = await fetch('/api/teacher/settings');
            const data = await response.json();

            if (!data.success) {
                showNotification('Error loading settings: ' + data.message, 'error');
                return;
            }

            originalSettings = {
                recitation_formula: data.settings.recitation_formula || DEFAULT_RECITATION_FORMULA,
                attendance_formula: data.settings.attendance_formula || DEFAULT_ATTENDANCE_FORMULA,
            };
            updateUIFromSettings(originalSettings);
        } catch (error) {
            console.error('Error loading settings:', error);
            showNotification('Failed to load settings', 'error');
        }
    }

    function openModal() {
        loadSettings();
        settingsModal?.classList.remove('hidden');
        settingsModal?.classList.add('flex');
    }

    function closeModal() {
        settingsModal?.classList.add('hidden');
        settingsModal?.classList.remove('flex');
        updateUIFromSettings(originalSettings);
    }

    function resetToDefault() {
        if (recitationFormulaInput) {
            recitationFormulaInput.value = DEFAULT_RECITATION_FORMULA;
        }
        if (attendanceFormulaInput) {
            attendanceFormulaInput.value = DEFAULT_ATTENDANCE_FORMULA;
        }
        updateFormulaPreview();
    }

    async function saveSettings() {
        if (!validateInputs()) {
            return;
        }

        const payload = {
            recitation_formula: recitationFormulaInput.value.trim(),
            attendance_formula: attendanceFormulaInput.value.trim(),
        };

        try {
            const response = await fetch('/api/teacher/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await response.json();

            if (!data.success) {
                showNotification('Error: ' + data.message, 'error');
                return;
            }

            originalSettings = {
                recitation_formula: data.settings.recitation_formula,
                attendance_formula: data.settings.attendance_formula,
            };

            showNotification('Formula settings saved successfully!', 'success');
            closeModal();

            setTimeout(() => {
                window.location.reload();
            }, 1200);
        } catch (error) {
            console.error('Error saving settings:', error);
            showNotification('Failed to save settings', 'error');
        }
    }

    if (settingsBtn) settingsBtn.addEventListener('click', openModal);
    if (closeSettingsModal) closeSettingsModal.addEventListener('click', closeModal);
    if (cancelSettingsBtn) cancelSettingsBtn.addEventListener('click', closeModal);
    if (saveSettingsBtn) saveSettingsBtn.addEventListener('click', saveSettings);
    if (resetSettingsBtn) resetSettingsBtn.addEventListener('click', resetToDefault);
    if (testFormulaBtn) testFormulaBtn.addEventListener('click', runFormulaTest);
    if (saveCustomProfileBtn) {
        saveCustomProfileBtn.addEventListener('click', saveCurrentAsCustomProfile);
    }

    if (customProfilesList) {
        customProfilesList.addEventListener('click', (event) => {
            const target = event.target;
            if (!(target instanceof HTMLElement)) {
                return;
            }

            if (target.classList.contains('apply-custom-profile')) {
                applyCustomProfile(target.dataset.id);
            }
            if (target.classList.contains('delete-custom-profile')) {
                deleteCustomProfile(target.dataset.id);
            }
        });
    }
    testProfileButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            testProfileButtons.forEach((b) => b.classList.remove('border-indigo-500', 'bg-indigo-50', 'text-indigo-700'));
            btn.classList.add('border-indigo-500', 'bg-indigo-50', 'text-indigo-700');
            applyTestProfile(btn.dataset.profile);
        });
    });

    if (settingsModal) {
        settingsModal.addEventListener('click', (e) => {
            if (e.target === settingsModal) {
                closeModal();
            }
        });
    }

    if (recitationFormulaInput) {
        recitationFormulaInput.addEventListener('input', updateFormulaPreview);
    }
    if (attendanceFormulaInput) {
        attendanceFormulaInput.addEventListener('input', updateFormulaPreview);
    }

    [
        testRawAverage,
        testTotalPoints,
        testScoreEntries,
        testSubjectCount,
        testAttendanceRate,
        testPresentCount,
        testLateCount,
        testAbsentCount,
        testTotalDays,
    ].forEach((el) => {
        if (el) {
            el.addEventListener('input', () => {
                if (formulaTestMessage && !formulaTestMessage.textContent.includes('failed')) {
                    runFormulaTest();
                }
            });
        }
    });

    presetButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            if (recitationFormulaInput) {
                recitationFormulaInput.value = btn.dataset.recitation || DEFAULT_RECITATION_FORMULA;
            }
            if (attendanceFormulaInput) {
                attendanceFormulaInput.value = btn.dataset.attendance || DEFAULT_ATTENDANCE_FORMULA;
            }

            presetButtons.forEach((b) => b.classList.remove('border-blue-600', 'bg-blue-50'));
            btn.classList.add('border-blue-600', 'bg-blue-50');
            updateFormulaPreview();
        });
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            loadSettings();
            renderCustomProfiles();
        });
    } else {
        loadSettings();
        renderCustomProfiles();
    }
})();
