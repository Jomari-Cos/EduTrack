document.addEventListener("DOMContentLoaded", () => {
    const liveBtn = document.getElementById("liveBtn");
    const liveBtnMobile = document.getElementById("liveBtn-mobile");
    const openLiveMonitoringBtn = document.getElementById("openLiveMonitoringBtn");

    if (liveBtn) {
        liveBtn.addEventListener("click", goToFaceRecognize);
    }
    if (liveBtnMobile) {
        liveBtnMobile.addEventListener("click", goToFaceRecognize);
    }
    if (openLiveMonitoringBtn) {
        openLiveMonitoringBtn.addEventListener("click", goToFaceRecognize);
    }
});

function goToFaceRecognize() {
    // Redirect to Flask route that renders face_recognize.html
    window.location.href = "/face_recognize";
}
