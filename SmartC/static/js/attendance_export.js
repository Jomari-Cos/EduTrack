// attendance_export.js
// Handles exporting and emailing today's attendance with spinner UI

async function exportAttendance() {
    const btn = document.getElementById('exportAttendanceBtn');
    const spinner = document.getElementById('exportAttendanceSpinner');
    const modalBody = document.querySelector('#attendanceSummaryModal .modal-body');
    const tableDiv = modalBody ? modalBody.querySelector('.table-responsive') : null;
    if (tableDiv) tableDiv.style.display = 'none';
    if (spinner) spinner.style.display = '';
    if (btn) btn.disabled = true;

    // Build CSV from table
    const rows = [];
    const table = document.querySelector('#attendanceSummaryModal table tbody');
    const csvEscape = (value) => {
        const text = String(value ?? "").replace(/"/g, '""');
        return `"${text}"`;
    };
    if (table) {
        table.querySelectorAll('tr').forEach(row => {
            const cells = row.querySelectorAll('td');
            if (cells.length >= 8) {
                const rowData = [
                    cells[0].textContent.trim(),
                    cells[1].textContent.trim(),
                    cells[2].querySelector('.badge')?.textContent?.trim() || cells[2].textContent.trim(),
                    cells[3].textContent.trim(),
                    cells[4].textContent.trim(),
                    cells[5].textContent.trim(),
                    cells[6].querySelector('.badge')?.textContent?.trim() || cells[6].textContent.trim(),
                    cells[7].querySelector('.badge')?.textContent?.trim() || cells[7].textContent.trim(),
                ];
                rows.push(rowData.map(csvEscape).join(','));
            }
        });
    }
    let resultMsg = '';
    if (rows.length > 0) {
        const csvContent = ["No.,Name,Student ID,College,Department,Level,Section,Status", ...rows].join("\n");
        try {
            const response = await fetch('/send-score-attendance-csv', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    csv_content: csvContent,
                    filename: `attendance_${new Date().toISOString().split('T')[0]}.csv`
                })
            });
            const result = await response.json();
            resultMsg = result.message || (result.success ? 'Attendance CSV sent to your email!' : 'Failed to send attendance email.');
            if (result.success) {
                showNotification(resultMsg, 'success');
            } else {
                showNotification(resultMsg, 'error');
            }
        } catch (error) {
            showNotification('Error sending attendance email.', 'error');
        }
    } else {
        showNotification('No attendance data to export.', 'error');
    }
    // Hide spinner, show table
    if (spinner) spinner.style.display = 'none';
    if (btn) btn.disabled = false;
    if (tableDiv) tableDiv.style.display = '';
}

// Helper: showNotification(message, type) must be defined globally or imported.
