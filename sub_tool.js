/**
 * sub_tool.js - Pipeline All-in-One: Tìm sub → Dịch → Thuyết minh → Ghép video
 * 
 * Usage:
 *   node sub_tool.js "Inception 2010"                          # Chỉ tìm + dịch sub
 *   node sub_tool.js "Inception 2010" --video input.mp4        # Full pipeline + ghép video
 *   node sub_tool.js --imdb tt1375666 --video input.mp4        # Tìm theo IMDB ID
 *   node sub_tool.js --srt subs/movie.en.srt                   # Chỉ dịch file SRT có sẵn
 *   node sub_tool.js --srt subs/movie.en.srt --video input.mp4 # Dịch + thuyết minh + ghép
 */
require("dotenv").config();
const path = require("path");
const fs = require("fs");
const { findSubs } = require("./sub_finder");
const { translateSRT } = require("./sub_translator");
const { createVoiceover } = require("./sub_voiceover");
const { mergeVideo } = require("./sub_merge");

async function runPipeline(options) {
    const { query, imdbId, srtPath, videoPath, voiceType = "female" } = options;
    
    console.log("═══════════════════════════════════════════");
    console.log("  🎬 PHIM 2 4K - Auto Thuyết Minh Pipeline");
    console.log("═══════════════════════════════════════════\n");

    let viSubPath = null;
    let enSubPath = null;

    // ===== STEP 1: Tìm hoặc dùng sub có sẵn =====
    if (srtPath) {
        // User cung cấp file SRT trực tiếp
        console.log(`📄 Dùng file SRT có sẵn: ${srtPath}`);
        if (!fs.existsSync(srtPath)) {
            console.error(`❌ File không tồn tại: ${srtPath}`);
            return;
        }
        enSubPath = srtPath;
    } else if (query || imdbId) {
        // Tìm sub từ OpenSubtitles
        console.log("━━━ BƯỚC 1: Tìm phụ đề ━━━");
        const results = await findSubs(query, imdbId);
        if (!results) {
            console.error("❌ Không tìm được sub nào. Dừng pipeline.");
            return;
        }
        viSubPath = results.vi;
        enSubPath = results.en;
    } else {
        console.error("❌ Cần chỉ định tên phim hoặc file SRT!");
        return;
    }

    // ===== STEP 2: Dịch sub sang tiếng Việt (nếu chưa có sub VN) =====
    if (!viSubPath && enSubPath) {
        console.log("\n━━━ BƯỚC 2: Dịch sang tiếng Việt ━━━");
        viSubPath = await translateSRT(enSubPath);
    } else if (viSubPath) {
        console.log("\n✅ Đã có sub Việt, bỏ qua bước dịch!");
    }

    if (!viSubPath) {
        console.error("❌ Không có sub tiếng Việt để tạo thuyết minh!");
        return;
    }

    // ===== STEP 3: Tạo audio thuyết minh =====
    console.log("\n━━━ BƯỚC 3: Tạo audio thuyết minh ━━━");
    const voiceoverPath = await createVoiceover(viSubPath, voiceType);
    
    if (!voiceoverPath) {
        console.error("❌ Tạo audio thuyết minh thất bại!");
        return;
    }

    // ===== STEP 4: Ghép vào video (nếu có) =====
    if (videoPath) {
        console.log("\n━━━ BƯỚC 4: Ghép thuyết minh vào video ━━━");
        const outputPath = mergeVideo(videoPath, voiceoverPath, {
            subViPath: viSubPath,
            subEnPath: enSubPath,
        });
        
        if (outputPath) {
            console.log("\n═══════════════════════════════════════════");
            console.log("  ✅ HOÀN THÀNH!");
            console.log("═══════════════════════════════════════════");
            console.log(`  📁 Video: ${outputPath}`);
            console.log(`  📺 Sub VN: ${viSubPath}`);
            if (enSubPath) console.log(`  📺 Sub EN: ${enSubPath}`);
            console.log(`  🗣️ Audio: Thuyết minh VN`);
        }
    } else {
        console.log("\n═══════════════════════════════════════════");
        console.log("  ✅ HOÀN THÀNH (không ghép video)!");
        console.log("═══════════════════════════════════════════");
        console.log(`  📺 Sub VN: ${viSubPath}`);
        if (enSubPath) console.log(`  📺 Sub EN: ${enSubPath}`);
        console.log(`  🗣️ Audio: ${voiceoverPath}`);
        console.log(`\n💡 Để ghép vào video, chạy:`);
        console.log(`   node sub_merge.js <video.mp4> ${voiceoverPath} --sub-vi ${viSubPath}${enSubPath ? ` --sub-en ${enSubPath}` : ""}`);
    }
}

// ===== CLI =====
if (require.main === module) {
    const args = process.argv.slice(2);
    
    if (args.length === 0) {
        console.log(`
╔═══════════════════════════════════════════════╗
║  🎬 PHIM 2 4K - Auto Thuyết Minh Tool        ║
╠═══════════════════════════════════════════════╣
║  Tìm sub → Dịch VN → TTS Voiceover → Ghép   ║
╚═══════════════════════════════════════════════╝

Usage:
  node sub_tool.js "Tên Phim Năm"                    Tìm + dịch sub
  node sub_tool.js "Inception 2010" --video input.mp4 Full pipeline
  node sub_tool.js --imdb tt1375666                   Tìm theo IMDB ID
  node sub_tool.js --srt movie.en.srt                 Dịch file có sẵn
  node sub_tool.js --srt movie.en.srt --video in.mp4  Dịch + ghép video

Options:
  --video <file>   Video input để ghép thuyết minh
  --imdb <id>      Tìm theo IMDB ID
  --srt <file>     Dùng file SRT có sẵn (bỏ qua bước tìm)
  --voice male     Giọng nam (mặc định: nữ)
`);
        process.exit(0);
    }

    const getArg = (flag) => {
        const idx = args.indexOf(flag);
        return idx >= 0 ? args[idx + 1] : null;
    };

    const options = {
        videoPath: getArg("--video"),
        imdbId: getArg("--imdb"),
        srtPath: getArg("--srt"),
        voiceType: getArg("--voice") || "female",
    };

    // Query = everything that's not a flag
    const flags = ["--video", "--imdb", "--srt", "--voice"];
    const queryParts = args.filter((a, i) => {
        if (a.startsWith("--")) return false;
        if (i > 0 && flags.includes(args[i - 1])) return false;
        return true;
    });
    if (queryParts.length > 0) options.query = queryParts.join(" ");

    runPipeline(options).catch(err => {
        console.error("❌ Pipeline error:", err.message);
        process.exit(1);
    });
}
