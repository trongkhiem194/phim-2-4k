/**
 * server.js - Web UI quản lý Auto Thuyết Minh
 * Giao diện web đẹp để tìm sub, dịch, tạo thuyết minh
 * 
 * Usage: node server.js
 * Mở: http://localhost:4000
 */
require("dotenv").config();
const http = require("http");
const fs = require("fs");
const path = require("path");
const { findSubs } = require("./sub_finder");
const { translateSRT } = require("./sub_translator");
const { createVoiceover } = require("./sub_voiceover");
const { mergeVideo } = require("./sub_merge");

const PORT = 4000;
const SUBS_DIR = path.join(__dirname, "subs");
const OUTPUT_DIR = path.join(__dirname, "output");

// Track active jobs
const jobs = new Map();
let jobIdCounter = 0;

// ===== Serve Static HTML =====
function serveUI(res) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(getHTML());
}

// ===== API Routes =====
async function handleAPI(req, res) {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    
    if (req.method === "POST" && url.pathname === "/api/start") {
        let body = "";
        req.on("data", d => body += d);
        req.on("end", () => {
            try {
                const data = JSON.parse(body);
                const jobId = ++jobIdCounter;
                const job = {
                    id: jobId,
                    status: "running",
                    step: "init",
                    logs: [],
                    query: data.query || "",
                    imdbId: data.imdbId || "",
                    voiceType: data.voiceType || "female",
                    videoPath: data.videoPath || "",
                    srtPath: data.srtPath || "",
                    results: {},
                    startTime: Date.now(),
                };
                jobs.set(jobId, job);
                
                // Run pipeline in background
                runPipeline(job).catch(err => {
                    job.status = "error";
                    job.logs.push(`❌ Error: ${err.message}`);
                });
                
                json(res, { jobId, message: "Pipeline started" });
            } catch (err) {
                json(res, { error: err.message }, 400);
            }
        });
        return;
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
        const jobId = parseInt(url.searchParams.get("id"));
        const job = jobs.get(jobId);
        if (!job) return json(res, { error: "Job not found" }, 404);
        json(res, job);
        return;
    }

    if (req.method === "GET" && url.pathname === "/api/jobs") {
        const all = Array.from(jobs.values()).reverse().slice(0, 20);
        json(res, all);
        return;
    }

    if (req.method === "GET" && url.pathname === "/api/files") {
        const subFiles = fs.existsSync(SUBS_DIR) ? fs.readdirSync(SUBS_DIR).filter(f => f.endsWith(".srt") || f.endsWith(".mp3")) : [];
        const outFiles = fs.existsSync(OUTPUT_DIR) ? fs.readdirSync(OUTPUT_DIR) : [];
        json(res, { subs: subFiles, outputs: outFiles });
        return;
    }

    json(res, { error: "Not found" }, 404);
}

function json(res, data, code = 200) {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
}

// ===== Pipeline Runner =====
async function runPipeline(job) {
    const log = (msg) => { job.logs.push(msg); console.log(`[Job ${job.id}] ${msg}`); };
    
    try {
        let viSubPath = null;
        let enSubPath = null;

        // Step 1: Find subs
        if (job.srtPath) {
            log(`📄 Dùng file SRT có sẵn: ${job.srtPath}`);
            enSubPath = job.srtPath;
        } else if (job.query || job.imdbId) {
            job.step = "finding";
            log("🔍 Tìm phụ đề...");
            const results = await findSubs(job.query || null, job.imdbId || null);
            if (results) {
                viSubPath = results.vi;
                enSubPath = results.en;
                log(`✅ Tìm thấy: VN=${viSubPath ? "có" : "không"}, EN=${enSubPath ? "có" : "không"}`);
            } else {
                log("❌ Không tìm thấy sub nào");
                job.status = "error";
                return;
            }
        }

        // Step 2: Translate
        if (!viSubPath && enSubPath) {
            job.step = "translating";
            log("🤖 Dịch sang tiếng Việt...");
            viSubPath = await translateSRT(enSubPath);
            log(`✅ Dịch xong: ${viSubPath}`);
        } else if (viSubPath) {
            log("✅ Đã có sub Việt, bỏ qua dịch");
        }

        job.results.viSub = viSubPath;
        job.results.enSub = enSubPath;

        // Step 3: TTS Voiceover
        if (viSubPath) {
            job.step = "voiceover";
            log("🗣️ Tạo audio thuyết minh...");
            const voiceoverPath = await createVoiceover(viSubPath, job.voiceType);
            if (voiceoverPath) {
                job.results.voiceover = voiceoverPath;
                log(`✅ Audio: ${voiceoverPath}`);
            } else {
                log("⚠️ Tạo audio thất bại, tiếp tục...");
            }
        }

        // Step 4: Merge video
        if (job.videoPath && job.results.voiceover) {
            job.step = "merging";
            log("🎬 Ghép thuyết minh vào video...");
            const output = mergeVideo(job.videoPath, job.results.voiceover, {
                subViPath: viSubPath,
                subEnPath: enSubPath,
            });
            if (output) {
                job.results.output = output;
                log(`✅ Video: ${output}`);
            }
        }

        job.step = "done";
        job.status = "done";
        job.endTime = Date.now();
        log("🎉 Hoàn thành!");
        
    } catch (err) {
        job.status = "error";
        log(`❌ Lỗi: ${err.message}`);
    }
}

// ===== HTML UI =====
function getHTML() {
    return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Phim 2 4K - Auto Thuyết Minh</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body {
    font-family: 'Inter', sans-serif;
    background: #0a0a1a;
    color: #e0e0e0;
    min-height: 100vh;
}
.header {
    background: linear-gradient(135deg, #1a1a3e 0%, #0d0d2b 50%, #1a0a2e 100%);
    border-bottom: 1px solid rgba(255,255,255,0.06);
    padding: 20px 32px;
    display: flex;
    align-items: center;
    gap: 16px;
}
.header h1 {
    font-size: 22px;
    font-weight: 700;
    background: linear-gradient(135deg, #ff6b6b, #ffa07a, #ffd700);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
}
.header .badge {
    font-size: 11px;
    background: rgba(255,107,107,0.15);
    color: #ff6b6b;
    padding: 4px 10px;
    border-radius: 12px;
    font-weight: 600;
}
.container {
    max-width: 1100px;
    margin: 0 auto;
    padding: 32px 24px;
}
.card {
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.06);
    border-radius: 16px;
    padding: 28px;
    margin-bottom: 24px;
    backdrop-filter: blur(20px);
    transition: border-color 0.3s;
}
.card:hover { border-color: rgba(255,255,255,0.12); }
.card h2 {
    font-size: 16px;
    font-weight: 600;
    margin-bottom: 20px;
    display: flex;
    align-items: center;
    gap: 8px;
}
.form-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    margin-bottom: 16px;
}
.form-group { margin-bottom: 16px; }
.form-group label {
    display: block;
    font-size: 13px;
    font-weight: 500;
    color: #888;
    margin-bottom: 6px;
}
input, select {
    width: 100%;
    padding: 12px 16px;
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 10px;
    color: #e0e0e0;
    font-size: 14px;
    font-family: 'Inter', sans-serif;
    transition: border-color 0.3s, box-shadow 0.3s;
    outline: none;
}
input:focus, select:focus {
    border-color: #ff6b6b;
    box-shadow: 0 0 0 3px rgba(255,107,107,0.1);
}
input::placeholder { color: #555; }
.btn {
    padding: 12px 28px;
    border: none;
    border-radius: 10px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    font-family: 'Inter', sans-serif;
    transition: all 0.3s;
    display: inline-flex;
    align-items: center;
    gap: 8px;
}
.btn-primary {
    background: linear-gradient(135deg, #ff6b6b, #ee5a24);
    color: white;
    box-shadow: 0 4px 15px rgba(255,107,107,0.3);
}
.btn-primary:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 20px rgba(255,107,107,0.4);
}
.btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
    transform: none;
}
.btn-secondary {
    background: rgba(255,255,255,0.06);
    color: #aaa;
    border: 1px solid rgba(255,255,255,0.1);
}
.btn-secondary:hover { background: rgba(255,255,255,0.1); color: #fff; }

/* Pipeline Steps */
.steps {
    display: flex;
    gap: 0;
    margin-bottom: 24px;
    position: relative;
}
.step {
    flex: 1;
    text-align: center;
    padding: 12px 8px;
    position: relative;
    font-size: 12px;
    color: #555;
    transition: color 0.3s;
}
.step.active { color: #ff6b6b; }
.step.done { color: #4ecdc4; }
.step .icon { font-size: 20px; margin-bottom: 4px; }
.step .label { font-weight: 500; }
.step-line {
    position: absolute;
    top: 22px;
    left: 50%;
    right: -50%;
    height: 2px;
    background: rgba(255,255,255,0.06);
    z-index: -1;
}
.step.done .step-line { background: #4ecdc4; }
.step.active .step-line { background: linear-gradient(90deg, #4ecdc4, #ff6b6b); }

/* Logs */
.logs {
    background: rgba(0,0,0,0.3);
    border: 1px solid rgba(255,255,255,0.06);
    border-radius: 10px;
    padding: 16px;
    max-height: 300px;
    overflow-y: auto;
    font-family: 'Consolas', 'Monaco', monospace;
    font-size: 13px;
    line-height: 1.6;
}
.logs::-webkit-scrollbar { width: 6px; }
.logs::-webkit-scrollbar-track { background: transparent; }
.logs::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 3px; }
.log-line { padding: 2px 0; }
.log-line.error { color: #ff6b6b; }
.log-line.success { color: #4ecdc4; }

/* Files */
.file-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 12px;
}
.file-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    background: rgba(255,255,255,0.02);
    border: 1px solid rgba(255,255,255,0.05);
    border-radius: 8px;
    font-size: 13px;
    transition: background 0.2s;
}
.file-item:hover { background: rgba(255,255,255,0.05); }
.file-icon { font-size: 18px; }
.file-name { font-weight: 500; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Responsive */
@media (max-width: 768px) {
    .form-row { grid-template-columns: 1fr; }
    .steps { flex-wrap: wrap; }
    .container { padding: 16px; }
}

.spinner {
    display: inline-block;
    width: 16px;
    height: 16px;
    border: 2px solid rgba(255,255,255,0.2);
    border-top-color: #ff6b6b;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.result-card {
    background: rgba(78,205,196,0.05);
    border: 1px solid rgba(78,205,196,0.2);
    border-radius: 10px;
    padding: 16px;
    margin-top: 16px;
}
.result-card h3 { font-size: 14px; color: #4ecdc4; margin-bottom: 12px; }
.result-item { font-size: 13px; padding: 4px 0; color: #aaa; }
.result-item span { color: #e0e0e0; font-weight: 500; }
</style>
</head>
<body>

<div class="header">
    <h1>🎬 Phim 2 4K</h1>
    <span class="badge">Auto Thuyết Minh</span>
</div>

<div class="container">
    <!-- Pipeline Steps -->
    <div class="steps" id="steps">
        <div class="step" data-step="finding">
            <div class="icon">🔍</div>
            <div class="label">Tìm Sub</div>
            <div class="step-line"></div>
        </div>
        <div class="step" data-step="translating">
            <div class="icon">🤖</div>
            <div class="label">Dịch VN</div>
            <div class="step-line"></div>
        </div>
        <div class="step" data-step="voiceover">
            <div class="icon">🗣️</div>
            <div class="label">TTS Voice</div>
            <div class="step-line"></div>
        </div>
        <div class="step" data-step="merging">
            <div class="icon">🎬</div>
            <div class="label">Ghép Video</div>
        </div>
    </div>

    <!-- Input Form -->
    <div class="card">
        <h2>📋 Cấu hình Pipeline</h2>
        <div class="form-row">
            <div class="form-group">
                <label>Tên phim (+ năm)</label>
                <input type="text" id="query" placeholder="VD: Inception 2010, Parasite 2019...">
            </div>
            <div class="form-group">
                <label>IMDB ID (tuỳ chọn)</label>
                <input type="text" id="imdbId" placeholder="VD: tt1375666">
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label>File SRT có sẵn (bỏ qua tìm)</label>
                <input type="text" id="srtPath" placeholder="VD: subs/movie.en.srt">
            </div>
            <div class="form-group">
                <label>Video input (tuỳ chọn, để ghép)</label>
                <input type="text" id="videoPath" placeholder="VD: D:\\Movies\\inception.mp4">
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label>Giọng thuyết minh</label>
                <select id="voiceType">
                    <option value="female">🎙️ Nữ - HoaiMyNeural</option>
                    <option value="male">🎙️ Nam - NamMinhNeural</option>
                </select>
            </div>
            <div class="form-group" style="display:flex;align-items:flex-end;">
                <button class="btn btn-primary" id="btnStart" onclick="startPipeline()">
                    ▶️ Bắt Đầu Pipeline
                </button>
            </div>
        </div>
    </div>

    <!-- Logs -->
    <div class="card" id="logCard" style="display:none;">
        <h2>📜 Nhật ký xử lý <span class="spinner" id="logSpinner"></span></h2>
        <div class="logs" id="logs"></div>
        <div id="resultArea"></div>
    </div>

    <!-- Files -->
    <div class="card">
        <h2>📁 File đã tạo</h2>
        <div id="fileList" class="file-list"></div>
    </div>
</div>

<script>
let currentJobId = null;
let pollInterval = null;

async function startPipeline() {
    const query = document.getElementById('query').value.trim();
    const imdbId = document.getElementById('imdbId').value.trim();
    const srtPath = document.getElementById('srtPath').value.trim();
    const videoPath = document.getElementById('videoPath').value.trim();
    const voiceType = document.getElementById('voiceType').value;

    if (!query && !imdbId && !srtPath) {
        alert('Nhập tên phim hoặc IMDB ID hoặc đường dẫn SRT!');
        return;
    }

    document.getElementById('btnStart').disabled = true;
    document.getElementById('logCard').style.display = 'block';
    document.getElementById('logs').innerHTML = '<div class="log-line">⏳ Khởi tạo pipeline...</div>';
    document.getElementById('resultArea').innerHTML = '';
    document.getElementById('logSpinner').style.display = 'inline-block';
    resetSteps();

    try {
        const res = await fetch('/api/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, imdbId, srtPath, videoPath, voiceType }),
        });
        const data = await res.json();
        currentJobId = data.jobId;
        pollInterval = setInterval(pollStatus, 1500);
    } catch (err) {
        document.getElementById('logs').innerHTML += '<div class="log-line error">❌ Không kết nối được server</div>';
        document.getElementById('btnStart').disabled = false;
    }
}

async function pollStatus() {
    if (!currentJobId) return;
    try {
        const res = await fetch('/api/status?id=' + currentJobId);
        const job = await res.json();
        
        // Update logs
        const logsDiv = document.getElementById('logs');
        logsDiv.innerHTML = job.logs.map(l => {
            let cls = '';
            if (l.includes('✅') || l.includes('🎉')) cls = 'success';
            if (l.includes('❌')) cls = 'error';
            return '<div class="log-line ' + cls + '">' + l + '</div>';
        }).join('');
        logsDiv.scrollTop = logsDiv.scrollHeight;
        
        // Update steps
        updateSteps(job.step, job.status);
        
        // Check if done
        if (job.status === 'done' || job.status === 'error') {
            clearInterval(pollInterval);
            document.getElementById('btnStart').disabled = false;
            document.getElementById('logSpinner').style.display = 'none';
            
            if (job.status === 'done' && job.results) {
                showResults(job.results);
            }
            loadFiles();
        }
    } catch {}
}

function resetSteps() {
    document.querySelectorAll('.step').forEach(s => { s.className = 'step'; });
}

function updateSteps(currentStep, status) {
    const order = ['finding', 'translating', 'voiceover', 'merging', 'done'];
    const idx = order.indexOf(currentStep);
    document.querySelectorAll('.step').forEach((s, i) => {
        if (i < idx) s.className = 'step done';
        else if (i === idx && status !== 'done') s.className = 'step active';
        else if (status === 'done') s.className = 'step done';
        else s.className = 'step';
    });
}

function showResults(results) {
    let html = '<div class="result-card"><h3>✅ Kết quả</h3>';
    if (results.viSub) html += '<div class="result-item">📺 Sub VN: <span>' + results.viSub + '</span></div>';
    if (results.enSub) html += '<div class="result-item">📺 Sub EN: <span>' + results.enSub + '</span></div>';
    if (results.voiceover) html += '<div class="result-item">🗣️ Audio: <span>' + results.voiceover + '</span></div>';
    if (results.output) html += '<div class="result-item">🎬 Video: <span>' + results.output + '</span></div>';
    html += '</div>';
    document.getElementById('resultArea').innerHTML = html;
}

async function loadFiles() {
    try {
        const res = await fetch('/api/files');
        const data = await res.json();
        const fileList = document.getElementById('fileList');
        let html = '';
        
        for (const f of data.subs) {
            const icon = f.endsWith('.mp3') ? '🎵' : '📄';
            const tag = f.includes('.vi.') ? '🇻🇳' : f.includes('.en.') ? '🇬🇧' : '📝';
            html += '<div class="file-item"><span class="file-icon">' + icon + '</span><span class="file-name">' + tag + ' ' + f + '</span></div>';
        }
        for (const f of data.outputs) {
            html += '<div class="file-item"><span class="file-icon">🎬</span><span class="file-name">' + f + '</span></div>';
        }
        
        fileList.innerHTML = html || '<div style="color:#555;font-size:13px;">Chưa có file nào</div>';
    } catch {}
}

// Load files on page load
loadFiles();
</script>
</body>
</html>`;
}

// ===== Server =====
const server = http.createServer((req, res) => {
    // CORS
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") { res.writeHead(200); res.end(); return; }

    if (req.url === "/" || req.url === "/index.html") {
        return serveUI(res);
    }
    if (req.url.startsWith("/api/")) {
        return handleAPI(req, res);
    }
    res.writeHead(404);
    res.end("Not Found");
});

server.listen(PORT, () => {
    console.log(`\n🎬 Phim 2 4K - Auto Thuyết Minh`);
    console.log(`   Web UI: http://localhost:${PORT}`);
    console.log(`   Ctrl+C to stop\n`);
});
