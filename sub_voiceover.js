/**
 * sub_voiceover.js - Tạo audio thuyết minh từ file .vi.srt
 * 
 * Logic tham khảo từ minimax_auto_speed.py:
 *   - Overlay audio đúng vị trí timeline (không concat)
 *   - Speed adjustment: nếu TTS dài hơn sub → atempo (max 1.35x)
 *   - Smart Balance: WPM analysis
 * 
 * 3 TTS providers với auto fallback:
 *   1. Google Cloud TTS (WaveNet - free 1M chars/tháng)
 *   2. FPT.AI (giọng Việt tự nhiên - free 100K chars/tháng)
 *   3. Edge TTS (miễn phí không giới hạn - backup)
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const TEMP_DIR = path.join(__dirname, "subs", "_temp_audio");

// ===== PROVIDER CONFIG =====
const PROVIDERS = {
    google: {
        name: "Google Cloud TTS",
        voices: { female: "vi-VN-Wavenet-A", male: "vi-VN-Wavenet-B" },
        enabled: () => !!process.env.GEMINI_API_KEY,
    },
    fpt: {
        name: "FPT.AI",
        voices: { female: "banmai", male: "leminh" },
        enabled: () => !!process.env.FPT_AI_API_KEY,
    },
    edge: {
        name: "Edge TTS",
        voices: { female: "vi-VN-HoaiMyNeural", male: "vi-VN-NamMinhNeural" },
        enabled: () => true,
    },
};

// ===== SRT PARSER =====
function parseSRT(text) {
    const blocks = text.replace(/\r\n/g, "\n").trim().split(/\n\n+/);
    const subs = [];
    for (const block of blocks) {
        const lines = block.split("\n");
        if (lines.length < 3) continue;
        const id = parseInt(lines[0]);
        if (isNaN(id)) continue;
        const timecode = lines[1];
        const textContent = lines.slice(2).join(" ").trim();
        const match = timecode.match(/(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/);
        if (!match) continue;
        const startMs = (+match[1] * 3600 + +match[2] * 60 + +match[3]) * 1000 + +match[4];
        const endMs = (+match[5] * 3600 + +match[6] * 60 + +match[7]) * 1000 + +match[8];
        if (textContent && !textContent.startsWith("(") && !textContent.startsWith("*")) {
            subs.push({ id, text: textContent, startMs, endMs, durationMs: endMs - startMs });
        }
    }
    return subs;
}

// ===== TTS PROVIDERS =====
function ttsGoogle(text, outputPath, voice) {
    const txtFile = outputPath + ".txt";
    const pyFile = outputPath + ".py";
    fs.writeFileSync(txtFile, text, "utf8");
    const pyCode = `
import requests, base64, sys
text = open(r'${txtFile.replace(/\\/g, "\\\\")}', 'r', encoding='utf-8').read().strip()
data = {
    'input': {'text': text},
    'voice': {'languageCode': 'vi-VN', 'name': '${voice}'},
    'audioConfig': {'audioEncoding': 'MP3', 'speakingRate': 1.0}
}
r = requests.post(
    f'https://texttospeech.googleapis.com/v1/text:synthesize?key=${process.env.GEMINI_API_KEY}',
    json=data, timeout=15
)
if r.status_code == 200:
    audio = base64.b64decode(r.json()['audioContent'])
    with open(r'${outputPath.replace(/\\/g, "\\\\")}', 'wb') as f:
        f.write(audio)
else:
    sys.exit(1)
`;
    fs.writeFileSync(pyFile, pyCode, "utf8");
    try {
        execSync(`python "${pyFile}"`, { stdio: "pipe", timeout: 20000 });
        cleanup(txtFile, pyFile);
        return fs.existsSync(outputPath);
    } catch { cleanup(txtFile, pyFile); return false; }
}

function ttsFPT(text, outputPath, voice) {
    const txtFile = outputPath + ".txt";
    const pyFile = outputPath + ".py";
    fs.writeFileSync(txtFile, text, "utf8");
    const pyCode = `
import requests, time, sys
text = open(r'${txtFile.replace(/\\/g, "\\\\")}', 'r', encoding='utf-8').read().strip()
r = requests.post('https://api.fpt.ai/hmi/tts/v5',
    headers={'api_key': '${process.env.FPT_AI_API_KEY}', 'voice': '${voice}', 'speed': '0'},
    data=text.encode('utf-8'), timeout=15
)
if r.status_code == 200:
    j = r.json()
    url = j.get('async') or j.get('message', '')
    if url:
        time.sleep(2)
        ar = requests.get(url, timeout=15)
        if ar.status_code == 200:
            with open(r'${outputPath.replace(/\\/g, "\\\\")}', 'wb') as f:
                f.write(ar.content)
        else: sys.exit(1)
    else: sys.exit(1)
else: sys.exit(1)
`;
    fs.writeFileSync(pyFile, pyCode, "utf8");
    try {
        execSync(`python "${pyFile}"`, { stdio: "pipe", timeout: 30000 });
        cleanup(txtFile, pyFile);
        return fs.existsSync(outputPath);
    } catch { cleanup(txtFile, pyFile); return false; }
}

function ttsEdge(text, outputPath, voice) {
    const txtFile = outputPath + ".txt";
    const pyFile = outputPath + ".py";
    fs.writeFileSync(txtFile, text, "utf8");
    const pyCode = `
import asyncio, edge_tts
async def main():
    text = open(r'${txtFile.replace(/\\/g, "\\\\")}', 'r', encoding='utf-8').read().strip()
    tts = edge_tts.Communicate(text, '${voice}')
    await tts.save(r'${outputPath.replace(/\\/g, "\\\\")}')
asyncio.run(main())
`;
    fs.writeFileSync(pyFile, pyCode, "utf8");
    try {
        execSync(`python "${pyFile}"`, { stdio: "pipe", timeout: 30000 });
        cleanup(txtFile, pyFile);
        return fs.existsSync(outputPath);
    } catch { cleanup(txtFile, pyFile); return false; }
}

function cleanup(...files) {
    files.forEach(f => { try { fs.unlinkSync(f); } catch {} });
}

// ===== TTS with fallback =====
function generateTTS(text, outputPath, voiceType, preferredProvider) {
    const order = preferredProvider
        ? [preferredProvider, ...Object.keys(PROVIDERS).filter(p => p !== preferredProvider)]
        : ["google", "fpt", "edge"];
    
    const MAX_RETRIES = 3;
    
    for (const key of order) {
        const p = PROVIDERS[key];
        if (!p.enabled()) continue;
        const voice = p.voices[voiceType] || p.voices.female;
        
        // Retry 3 lần trước khi chuyển sang provider tiếp
        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            let ok = false;
            switch (key) {
                case "google": ok = ttsGoogle(text, outputPath, voice); break;
                case "fpt": ok = ttsFPT(text, outputPath, voice); break;
                case "edge": ok = ttsEdge(text, outputPath, voice); break;
            }
            if (ok) return key;
            
            if (attempt < MAX_RETRIES) {
                // Chờ 1s trước khi retry
                try { execSync(process.platform === "win32" ? "ping -n 2 127.0.0.1 > nul" : "sleep 1", { stdio: "ignore" }); } catch {}
            }
        }
    }
    return null;
}

// ===== Audio utilities =====
function getAudioDurationMs(filePath) {
    try {
        const out = execSync(`ffprobe -i "${filePath}" -show_entries format=duration -v quiet -of csv="p=0"`, { stdio: "pipe" });
        return parseFloat(out.toString().trim()) * 1000;
    } catch { return 0; }
}

/**
 * Speed adjustment: khớp audio vào thời gian sub
 * Tham khảo từ minimax_auto_speed.py line 539-545:
 *   - Nếu audio dài hơn sub → tăng tốc (max 1.35x)
 *   - Nếu audio ngắn hơn → giữ nguyên (sẽ có khoảng lặng tự nhiên)
 */
function adjustToFitDuration(inputPath, targetMs) {
    const actualMs = getAudioDurationMs(inputPath);
    if (actualMs <= 0 || targetMs <= 0) return;

    const ratio = actualMs / targetMs;

    // Chỉ tăng tốc nếu audio dài hơn sub (ratio > 1.1)
    // Giới hạn tối đa 1.35x (như code gốc minimax)
    if (ratio > 1.1) {
        const speed = Math.min(ratio, 1.35);
        const adjPath = inputPath + ".adj.mp3";
        try {
            execSync(`ffmpeg -y -i "${inputPath}" -filter:a "atempo=${speed.toFixed(3)}" -c:a libmp3lame -q:a 2 "${adjPath}"`, { stdio: "pipe" });
            if (fs.existsSync(adjPath)) {
                fs.unlinkSync(inputPath);
                fs.renameSync(adjPath, inputPath);
            }
        } catch {}
    }
}

// ===== MAIN: Overlay method (giống minimax_auto_speed.py) =====
async function createVoiceover(inputPath, voiceType = "female", preferredProvider = null) {
    if (!fs.existsSync(inputPath)) {
        console.error(`❌ File không tồn tại: ${inputPath}`);
        process.exit(1);
    }
    try { execSync("ffmpeg -version", { stdio: "ignore" }); }
    catch { console.error("❌ Cần cài FFmpeg!"); process.exit(1); }

    const enabledProviders = Object.entries(PROVIDERS).filter(([, p]) => p.enabled()).map(([, p]) => p.name);
    console.log(`\n🗣️ Tạo audio thuyết minh`);
    console.log(`   Providers: ${enabledProviders.join(" → ")}`);
    console.log(`   Voice: ${voiceType}`);
    console.log(`   Input: ${inputPath}`);

    const raw = fs.readFileSync(inputPath, "utf8");
    const subs = parseSRT(raw);
    console.log(`   Tổng: ${subs.length} câu thoại`);

    if (subs.length === 0) { console.error("❌ Không có câu thoại!"); return null; }

    // Tính tổng thời gian cần
    const totalDurationMs = subs[subs.length - 1].endMs + 2000;
    console.log(`   Timeline: ${(totalDurationMs / 1000 / 60).toFixed(1)} phút\n`);

    if (fs.existsSync(TEMP_DIR)) fs.rmSync(TEMP_DIR, { recursive: true });
    fs.mkdirSync(TEMP_DIR, { recursive: true });

    // ===== Step 1: Tạo base silence (toàn bộ timeline) =====
    console.log("🔇 Bước 1: Tạo base audio...");
    const basePath = path.join(TEMP_DIR, "base.wav");
    execSync(`ffmpeg -y -f lavfi -i anullsrc=r=24000:cl=mono -t ${totalDurationMs / 1000} -c:a pcm_s16le "${basePath}"`, { stdio: "pipe" });

    // ===== Step 2: TTS từng câu + speed fit =====
    console.log("📝 Bước 2: Tạo audio cho từng câu...\n");
    const clips = []; // {file, startMs, durationMs}
    const providerStats = {};
    let failCount = 0;

    for (let i = 0; i < subs.length; i++) {
        const sub = subs[i];
        const clipFile = path.join(TEMP_DIR, `clip_${String(i).padStart(5, "0")}.mp3`);
        const shortText = sub.text.length > 40 ? sub.text.substring(0, 40) + "..." : sub.text;
        const wpm = (sub.text.split(" ").length / (sub.durationMs / 1000)) * 60;

        process.stdout.write(`   [${i + 1}/${subs.length}] "${shortText}" `);

        const used = generateTTS(sub.text, clipFile, voiceType, preferredProvider);
        if (used) {
            // Speed fit: điều chỉnh audio khớp thời gian sub
            adjustToFitDuration(clipFile, sub.durationMs);

            const actualMs = getAudioDurationMs(clipFile);
            const icon = { google: "🌐", fpt: "🇻🇳", edge: "🔄" }[used];
            console.log(`${icon} ✅ (${(actualMs / 1000).toFixed(1)}s/${(sub.durationMs / 1000).toFixed(1)}s)`);

            clips.push({ file: clipFile, startMs: sub.startMs });
            providerStats[used] = (providerStats[used] || 0) + 1;
        } else {
            failCount++;
            console.log("❌");
        }
    }

    console.log(`\n   Thành công: ${clips.length}/${subs.length} (${failCount} lỗi)`);
    console.log(`   Providers: ${Object.entries(providerStats).map(([k, v]) => `${PROVIDERS[k].name}: ${v}`).join(", ")}`);

    if (clips.length === 0) { console.error("❌ Không tạo được audio!"); return null; }

    // ===== Step 3: Overlay tất cả clips lên base (giống minimax) =====
    console.log("\n🔧 Bước 3: Overlay audio lên timeline...");

    // Xây dựng filter complex: overlay từng clip đúng vị trí
    // Chia thành batches nhỏ để tránh command quá dài
    const BATCH_SIZE = 20;
    let currentBase = basePath;

    for (let b = 0; b < clips.length; b += BATCH_SIZE) {
        const batch = clips.slice(b, b + BATCH_SIZE);
        const batchOutput = path.join(TEMP_DIR, `overlay_${b}.wav`);

        // Build FFmpeg command: overlay nhiều file
        let inputs = `ffmpeg -y -i "${currentBase}"`;
        let filterParts = [];
        let lastLabel = "[0:a]";

        batch.forEach((clip, idx) => {
            inputs += ` -i "${clip.file}"`;
            const delayMs = clip.startMs;
            const inputIdx = idx + 1;
            const outLabel = idx === batch.length - 1 ? "[out]" : `[a${idx}]`;
            filterParts.push(`[${inputIdx}:a]adelay=${delayMs}|${delayMs}[d${idx}]`);
            filterParts.push(`${lastLabel}[d${idx}]amix=inputs=2:duration=first:normalize=0${outLabel}`);
            lastLabel = outLabel;
        });

        const filterComplex = filterParts.join(";");
        const cmd = `${inputs} -filter_complex "${filterComplex}" -map "[out]" -c:a pcm_s16le "${batchOutput}"`;

        try {
            execSync(cmd, { stdio: "pipe", maxBuffer: 50 * 1024 * 1024 });
            currentBase = batchOutput;
            process.stdout.write(`   Batch ${Math.floor(b / BATCH_SIZE) + 1}/${Math.ceil(clips.length / BATCH_SIZE)} ✅\n`);
        } catch (err) {
            console.error(`   Batch ${Math.floor(b / BATCH_SIZE) + 1} ❌`);
            // Fallback: simple method nếu complex filter fail
            break;
        }
    }

    // ===== Step 4: Export MP3 =====
    const outputFile = inputPath.replace(/\.srt$/i, ".voiceover.mp3");
    console.log("\n📦 Bước 4: Export MP3...");

    try {
        execSync(`ffmpeg -y -i "${currentBase}" -c:a libmp3lame -q:a 2 "${outputFile}"`, { stdio: "pipe" });
    } catch {
        console.error("❌ Export error");
        return null;
    }

    // Cleanup
    try { fs.rmSync(TEMP_DIR, { recursive: true }); } catch {}

    if (fs.existsSync(outputFile)) {
        const size = (fs.statSync(outputFile).size / 1024 / 1024).toFixed(1);
        console.log(`\n✅ Audio thuyết minh: ${outputFile} (${size} MB)`);
        return outputFile;
    }
    return null;
}

// ===== CLI =====
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length === 0) {
        console.log("Usage: node sub_voiceover.js <file.vi.srt> [--voice male|female] [--provider google|fpt|edge]");
        process.exit(0);
    }
    const getArg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
    createVoiceover(args[0], getArg("--voice") || "female", getArg("--provider")).catch(err => {
        console.error("❌ Error:", err.message);
        process.exit(1);
    });
}

module.exports = { createVoiceover };
