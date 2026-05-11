/**
 * sub_translator.js - Dịch phụ đề sang tiếng Việt bằng Gemini AI
 * Dịch kiểu thuyết minh (tự nhiên, mạch lạc)
 * 
 * Usage:
 *   node sub_translator.js subs/inception.en.srt
 *   node sub_translator.js subs/movie.en.srt --model gemini-2.0-flash
 */
require("dotenv").config();
const { GoogleGenerativeAI } = require("@google/generative-ai");
const fs = require("fs");
const path = require("path");

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const BATCH_SIZE = 40;       // Số dòng sub mỗi batch
const CONTEXT_LINES = 5;     // Số dòng trước gửi kèm làm context
const DELAY_MS = 2500;       // Delay giữa các batch (tránh rate limit)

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
        const text = lines.slice(2).join("\n");
        if (text.trim()) {
            subs.push({ id, timecode, text: text.trim() });
        }
    }
    return subs;
}

function buildSRT(subs) {
    return subs.map(s => `${s.id}\n${s.timecode}\n${s.text}\n`).join("\n");
}

// ===== GEMINI TRANSLATION =====
async function translateBatch(model, texts, contextTexts = []) {
    const contextBlock = contextTexts.length > 0
        ? `\n[CONTEXT - các dòng trước để hiểu ngữ cảnh, KHÔNG dịch phần này]:\n${contextTexts.join("\n")}\n`
        : "";

    const prompt = `Bạn là chuyên gia dịch phụ đề phim sang tiếng Việt kiểu THUYẾT MINH.

Quy tắc:
- Dịch tự nhiên, mạch lạc như người Việt nói
- Không dịch word-by-word, phải ý dịch 
- Giữ nguyên tên riêng (tên người, địa danh)
- Mỗi dòng output tương ứng 1 dòng input, cách nhau bằng |||
- CHỈ trả về bản dịch, không thêm gì khác
${contextBlock}
[CẦN DỊCH - mỗi dòng cách nhau bằng |||]:
${texts.join(" ||| ")}`;

    try {
        const result = await model.generateContent(prompt);
        const response = result.response.text().trim();
        const translated = response.split("|||").map(s => s.trim());
        
        // Validate: phải cùng số dòng
        if (translated.length !== texts.length) {
            console.warn(`   ⚠️ Batch size mismatch: ${texts.length} → ${translated.length}, dùng fallback`);
            // Pad or trim
            while (translated.length < texts.length) translated.push(texts[translated.length]);
            if (translated.length > texts.length) translated.length = texts.length;
        }
        return translated;
    } catch (err) {
        console.error(`   ❌ Gemini error: ${err.message}`);
        return texts; // Return original on error
    }
}

// ===== MAIN =====
async function translateSRT(inputPath, modelName = "gemini-2.0-flash") {
    if (!GEMINI_KEY) {
        console.error("❌ Chưa có GEMINI_API_KEY trong .env!");
        console.log("   Lấy tại: https://aistudio.google.com/");
        process.exit(1);
    }

    if (!fs.existsSync(inputPath)) {
        console.error(`❌ File không tồn tại: ${inputPath}`);
        process.exit(1);
    }

    console.log(`\n🤖 Dịch phụ đề sang tiếng Việt (thuyết minh)`);
    console.log(`   Model: ${modelName}`);
    console.log(`   Input: ${inputPath}`);

    const raw = fs.readFileSync(inputPath, "utf8");
    const subs = parseSRT(raw);
    console.log(`   Tổng: ${subs.length} dòng sub\n`);

    const genAI = new GoogleGenerativeAI(GEMINI_KEY);
    const model = genAI.getGenerativeModel({ model: modelName });

    const totalBatches = Math.ceil(subs.length / BATCH_SIZE);
    
    for (let i = 0; i < subs.length; i += BATCH_SIZE) {
        const batchNum = Math.floor(i / BATCH_SIZE) + 1;
        const batch = subs.slice(i, i + BATCH_SIZE);
        const texts = batch.map(s => s.text);
        
        // Context: 5 dòng đã dịch trước đó
        const contextStart = Math.max(0, i - CONTEXT_LINES);
        const contextTexts = subs.slice(contextStart, i).map(s => s.text);

        process.stdout.write(`   [${batchNum}/${totalBatches}] Dịch dòng ${i + 1}-${i + batch.length}...`);
        
        const translated = await translateBatch(model, texts, contextTexts);
        
        // Apply translated text back
        for (let j = 0; j < batch.length; j++) {
            subs[i + j].text = translated[j] || batch[j].text;
        }
        
        console.log(" ✅");
        
        // Rate limit delay
        if (i + BATCH_SIZE < subs.length) {
            await new Promise(r => setTimeout(r, DELAY_MS));
        }
    }

    // Save output
    const outPath = inputPath.replace(/\.en\.srt$/i, ".vi.srt").replace(/\.srt$/i, ".vi.srt");
    const finalPath = outPath.endsWith(".vi.vi.srt") ? outPath.replace(".vi.vi.srt", ".vi.srt") : outPath;
    
    fs.writeFileSync(finalPath, buildSRT(subs), "utf8");
    console.log(`\n✅ Dịch xong! Output: ${finalPath}`);
    console.log(`   ${subs.length} dòng đã dịch sang tiếng Việt`);
    
    return finalPath;
}

// ===== CLI =====
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length === 0) {
        console.log("Usage: node sub_translator.js <file.srt> [--model gemini-2.0-flash]");
        process.exit(0);
    }
    
    const inputPath = args[0];
    let modelName = "gemini-2.0-flash";
    const modelIdx = args.indexOf("--model");
    if (modelIdx >= 0 && args[modelIdx + 1]) modelName = args[modelIdx + 1];

    translateSRT(inputPath, modelName).catch(err => {
        console.error("❌ Error:", err.message);
        process.exit(1);
    });
}

module.exports = { translateSRT, parseSRT, buildSRT };
