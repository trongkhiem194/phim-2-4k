/**
 * sub_merge.js - Ghép audio thuyết minh + dual sub vào video
 * Giảm volume gốc, thêm voiceover + sub VN + sub EN
 * 
 * Usage:
 *   node sub_merge.js video.mp4 subs/movie.voiceover.mp3
 *   node sub_merge.js video.mp4 subs/movie.voiceover.mp3 --sub-vi subs/movie.vi.srt --sub-en subs/movie.en.srt
 */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const OUTPUT_DIR = path.join(__dirname, "output");
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function mergeVideo(videoPath, voiceoverPath, options = {}) {
    const {
        subViPath = null,
        subEnPath = null,
        originalVolume = 0.15,   // 15% volume gốc
        voiceoverVolume = 1.0,   // 100% thuyết minh
        outputName = null,
    } = options;

    // Validate inputs
    if (!fs.existsSync(videoPath)) {
        console.error(`❌ Video không tồn tại: ${videoPath}`);
        process.exit(1);
    }
    if (!fs.existsSync(voiceoverPath)) {
        console.error(`❌ Audio thuyết minh không tồn tại: ${voiceoverPath}`);
        process.exit(1);
    }

    // Check ffmpeg
    try { execSync("ffmpeg -version", { stdio: "ignore" }); }
    catch { console.error("❌ Cần cài FFmpeg!"); process.exit(1); }

    const slug = outputName || path.basename(videoPath, path.extname(videoPath));
    const outPath = path.join(OUTPUT_DIR, `${slug}_thuyet_minh.mp4`);

    console.log(`\n🎬 Ghép thuyết minh vào video`);
    console.log(`   Video: ${videoPath}`);
    console.log(`   Voiceover: ${voiceoverPath}`);
    console.log(`   Volume gốc: ${originalVolume * 100}%`);
    console.log(`   Volume thuyết minh: ${voiceoverVolume * 100}%`);
    if (subViPath) console.log(`   Sub VN: ${subViPath}`);
    if (subEnPath) console.log(`   Sub EN: ${subEnPath}`);

    // Build FFmpeg command
    let inputs = `ffmpeg -y -i "${videoPath}" -i "${voiceoverPath}"`;
    let inputIdx = 2;
    let subMaps = "";

    // Add subtitle files as inputs
    if (subViPath && fs.existsSync(subViPath)) {
        inputs += ` -i "${subViPath}"`;
        subMaps += ` -map ${inputIdx}:s`;
        inputIdx++;
    }
    if (subEnPath && fs.existsSync(subEnPath)) {
        inputs += ` -i "${subEnPath}"`;
        subMaps += ` -map ${inputIdx}:s`;
        inputIdx++;
    }

    // Audio filter: mix original (lowered) + voiceover
    const audioFilter = `[0:a]volume=${originalVolume}[a0]; [1:a]volume=${voiceoverVolume}[a1]; [a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]`;

    // Build full command
    let cmd = `${inputs} -filter_complex "${audioFilter}" -map 0:v -map "[aout]"${subMaps}`;
    
    // Video codec: copy (no re-encode for speed) or re-encode if adding subs
    if (subViPath || subEnPath) {
        // MKV container supports multiple subtitle tracks
        const outMkv = outPath.replace(".mp4", ".mkv");
        cmd += ` -c:v copy -c:a aac -b:a 192k -c:s srt`;
        
        // Metadata for subtitle tracks
        let subIdx = 0;
        if (subViPath && fs.existsSync(subViPath)) {
            cmd += ` -metadata:s:s:${subIdx} language=vie -metadata:s:s:${subIdx} title="Tiếng Việt"`;
            subIdx++;
        }
        if (subEnPath && fs.existsSync(subEnPath)) {
            cmd += ` -metadata:s:s:${subIdx} language=eng -metadata:s:s:${subIdx} title="English"`;
            subIdx++;
        }
        
        cmd += ` "${outMkv}"`;
        
        console.log(`\n🔧 Đang ghép (MKV container cho dual sub)...`);
        try {
            execSync(cmd, { stdio: "pipe", maxBuffer: 100 * 1024 * 1024 });
            console.log(`\n✅ Output: ${outMkv}`);
            console.log(`   📺 Sub 1: Tiếng Việt (default)`);
            console.log(`   📺 Sub 2: English`);
            console.log(`   🗣️ Audio: Thuyết minh VN + tiếng gốc nhẹ`);
            return outMkv;
        } catch (err) {
            console.error("❌ FFmpeg error:", err.stderr?.toString()?.substring(0, 800));
            return null;
        }
    } else {
        // MP4 without subs
        cmd += ` -c:v copy -c:a aac -b:a 192k "${outPath}"`;
        
        console.log(`\n🔧 Đang ghép...`);
        try {
            execSync(cmd, { stdio: "pipe", maxBuffer: 100 * 1024 * 1024 });
            console.log(`\n✅ Output: ${outPath}`);
            console.log(`   🗣️ Audio: Thuyết minh VN + tiếng gốc nhẹ`);
            return outPath;
        } catch (err) {
            console.error("❌ FFmpeg error:", err.stderr?.toString()?.substring(0, 800));
            return null;
        }
    }
}

// ===== CLI =====
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length < 2) {
        console.log("Usage: node sub_merge.js <video> <voiceover.mp3> [options]");
        console.log("Options:");
        console.log("  --sub-vi <file.vi.srt>   Sub tiếng Việt");
        console.log("  --sub-en <file.en.srt>   Sub tiếng Anh");
        console.log("  --vol-orig <0.15>        Volume gốc (0-1)");
        console.log("  --vol-voice <1.0>        Volume thuyết minh (0-1)");
        process.exit(0);
    }

    const videoPath = args[0];
    const voiceoverPath = args[1];
    
    const getArg = (flag) => {
        const idx = args.indexOf(flag);
        return idx >= 0 ? args[idx + 1] : null;
    };

    mergeVideo(videoPath, voiceoverPath, {
        subViPath: getArg("--sub-vi"),
        subEnPath: getArg("--sub-en"),
        originalVolume: parseFloat(getArg("--vol-orig") || "0.15"),
        voiceoverVolume: parseFloat(getArg("--vol-voice") || "1.0"),
    });
}

module.exports = { mergeVideo };
