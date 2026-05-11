/**
 * sub_finder.js - Tìm và download phụ đề từ OpenSubtitles
 * Ưu tiên: Sub Việt → fallback Sub Anh
 * 
 * Usage:
 *   node sub_finder.js "Inception 2010"
 *   node sub_finder.js --imdb tt1375666
 */
require("dotenv").config();
const fetch = require("node-fetch");
const fs = require("fs");
const path = require("path");

const API_BASE = "https://api.opensubtitles.com/api/v1";
const API_KEY = process.env.OPENSUBTITLES_API_KEY;
const USERNAME = process.env.OPENSUBTITLES_USERNAME;
const PASSWORD = process.env.OPENSUBTITLES_PASSWORD;

const SUBS_DIR = path.join(__dirname, "subs");
if (!fs.existsSync(SUBS_DIR)) fs.mkdirSync(SUBS_DIR, { recursive: true });

const HEADERS = {
    "Api-Key": API_KEY,
    "Content-Type": "application/json",
    "User-Agent": "Phim2-4K v1.0",
};

// ===== AUTH =====
let authToken = null;
async function login() {
    if (authToken) return authToken;
    console.log("🔑 Đăng nhập OpenSubtitles...");
    const res = await fetch(`${API_BASE}/login`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
    });
    const data = await res.json();
    if (data.token) {
        authToken = data.token;
        console.log("✅ Đăng nhập thành công!");
        return authToken;
    }
    throw new Error("Login failed: " + JSON.stringify(data));
}

// ===== SEARCH =====
async function searchSubs(query, imdbId, lang = "vi") {
    const params = new URLSearchParams();
    if (imdbId) params.set("imdb_id", imdbId.replace("tt", ""));
    else params.set("query", query);
    params.set("languages", lang);
    params.set("order_by", "download_count");
    params.set("order_direction", "desc");

    const url = `${API_BASE}/subtitles?${params}`;
    console.log(`🔍 Tìm sub ${lang.toUpperCase()}: ${query || imdbId}...`);
    
    const res = await fetch(url, { headers: HEADERS });
    const data = await res.json();
    
    if (!data.data || data.data.length === 0) {
        return null;
    }
    
    console.log(`   Tìm thấy ${data.data.length} kết quả (${lang.toUpperCase()})`);
    return data.data;
}

// ===== DOWNLOAD =====
async function downloadSub(fileId, outputName) {
    const token = await login();
    
    console.log(`📥 Downloading sub...`);
    const res = await fetch(`${API_BASE}/download`, {
        method: "POST",
        headers: { ...HEADERS, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ file_id: fileId }),
    });
    const data = await res.json();
    
    if (!data.link) {
        throw new Error("Download failed: " + JSON.stringify(data));
    }
    
    // Download the actual file
    const fileRes = await fetch(data.link);
    const text = await fileRes.text();
    
    const outPath = path.join(SUBS_DIR, outputName);
    fs.writeFileSync(outPath, text, "utf8");
    console.log(`✅ Saved: ${outPath}`);
    return outPath;
}

// ===== MAIN =====
async function findSubs(query, imdbId) {
    if (!API_KEY) {
        console.error("❌ Chưa có OPENSUBTITLES_API_KEY trong .env!");
        console.log("   Đăng ký tại: https://www.opensubtitles.com/");
        process.exit(1);
    }

    const slug = (query || imdbId).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "");
    const results = { vi: null, en: null };

    // 1. Ưu tiên tìm sub Việt
    const viSubs = await searchSubs(query, imdbId, "vi");
    if (viSubs && viSubs.length > 0) {
        const best = viSubs[0];
        const fileId = best.attributes.files[0]?.file_id;
        if (fileId) {
            results.vi = await downloadSub(fileId, `${slug}.vi.srt`);
            console.log(`🇻🇳 Sub Việt: ${best.attributes.release || "N/A"} (${best.attributes.download_count} downloads)`);
        }
    } else {
        console.log("⚠️  Không tìm thấy sub Việt, sẽ dịch từ sub Anh");
    }

    // 2. Luôn tìm sub Anh (dùng làm sub 2 + backup để dịch)
    const enSubs = await searchSubs(query, imdbId, "en");
    if (enSubs && enSubs.length > 0) {
        const best = enSubs[0];
        const fileId = best.attributes.files[0]?.file_id;
        if (fileId) {
            results.en = await downloadSub(fileId, `${slug}.en.srt`);
            console.log(`🇬🇧 Sub Eng: ${best.attributes.release || "N/A"} (${best.attributes.download_count} downloads)`);
        }
    }

    if (!results.vi && !results.en) {
        console.log("❌ Không tìm thấy sub nào!");
        return null;
    }

    console.log("\n📋 Kết quả:");
    if (results.vi) console.log(`   Sub VN: ${results.vi}`);
    if (results.en) console.log(`   Sub EN: ${results.en}`);
    if (!results.vi && results.en) {
        console.log(`\n💡 Tip: Chạy "node sub_translator.js subs/${slug}.en.srt" để dịch sang tiếng Việt`);
    }

    return results;
}

// ===== CLI =====
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length === 0) {
        console.log("Usage:");
        console.log('  node sub_finder.js "Inception 2010"');
        console.log("  node sub_finder.js --imdb tt1375666");
        process.exit(0);
    }

    let query = null, imdbId = null;
    if (args[0] === "--imdb") {
        imdbId = args[1];
    } else {
        query = args.join(" ");
    }

    findSubs(query, imdbId).catch(err => {
        console.error("❌ Error:", err.message);
        process.exit(1);
    });
}

module.exports = { findSubs, searchSubs, downloadSub };
