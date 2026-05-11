#!/usr/bin/env node
/**
 * backup.js - Backup & Restore VPS phim-2-4k
 * 
 * Usage:
 *   node backup.js deploy          # Deploy code lên VPS
 *   node backup.js backup          # Tải config từ VPS về local
 *   node backup.js restore         # Khôi phục code + config lên VPS
 *   node backup.js status          # Kiểm tra trạng thái VPS
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const VPS_HOST = "139.180.152.210";
const VPS_USER = "root";
const REMOTE_DIR = "/var/www/phim-2-4k";
const LOCAL_DIR = __dirname;

const FILES_TO_SYNC = [
    "package.json",
    ".env",
    "server.js",
    "sub_finder.js",
    "sub_translator.js",
    "sub_voiceover.js",
    "sub_merge.js",
    "sub_tool.js",
    "uploader.js",
    "backup.js",
    ".gitignore",
];

function sshCmd(cmd) {
    const pyCode = `
import paramiko,sys
ssh=paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('${VPS_HOST}',username='${VPS_USER}',password=')6kY{Gf+_K!?4v+q')
i,o,e=ssh.exec_command("""${cmd}""")
sys.stdout.buffer.write(o.read())
sys.stderr.buffer.write(e.read())
ssh.close()
`;
    try {
        return execSync(`python -c "${pyCode.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`, {
            stdio: "pipe", encoding: "utf8", timeout: 30000
        });
    } catch (err) {
        return err.stdout || "";
    }
}

function deploy() {
    console.log("🚀 Deploying lên VPS...\n");

    const pyCode = `
import paramiko,os
ssh=paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('${VPS_HOST}',username='${VPS_USER}',password=')6kY{Gf+_K!?4v+q')
sftp=ssh.open_sftp()
files=${JSON.stringify(FILES_TO_SYNC)}
for f in files:
    local=os.path.join(r'${LOCAL_DIR.replace(/\\/g, "\\\\")}', f)
    remote='${REMOTE_DIR}/' + f
    try:
        sftp.put(local, remote)
        print(f'  ✅ {f}')
    except Exception as e:
        print(f'  ❌ {f}: {e}')
sftp.close()
i,o,e=ssh.exec_command('cd ${REMOTE_DIR} && npm install --production 2>&1 | tail -1 && pm2 restart phim-2-4k 2>&1 | grep phim-2-4k')
print(o.read().decode('utf-8','replace'))
ssh.close()
`;
    try {
        const out = execSync(`python -c "${pyCode.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`, {
            stdio: "pipe", encoding: "utf8", timeout: 60000
        });
        console.log(out);
        console.log("✅ Deploy hoàn tất!");
    } catch (err) {
        console.log(err.stdout || "");
        console.error("❌ Deploy error");
    }
}

function backup() {
    console.log("💾 Backup từ VPS về local...\n");
    const backupDir = path.join(LOCAL_DIR, `backup_${new Date().toISOString().slice(0, 10)}`);
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    const pyCode = `
import paramiko,os
ssh=paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('${VPS_HOST}',username='${VPS_USER}',password=')6kY{Gf+_K!?4v+q')
sftp=ssh.open_sftp()
files=${JSON.stringify(FILES_TO_SYNC)}
for f in files:
    remote='${REMOTE_DIR}/' + f
    local=os.path.join(r'${backupDir.replace(/\\/g, "\\\\")}', f)
    try:
        sftp.get(remote, local)
        print(f'  ✅ {f}')
    except Exception as e:
        print(f'  ⚠️ {f}: {e}')
sftp.close()
ssh.close()
`;
    try {
        const out = execSync(`python -c "${pyCode.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`, {
            stdio: "pipe", encoding: "utf8", timeout: 30000
        });
        console.log(out);
        console.log(`\n✅ Backup saved: ${backupDir}`);
    } catch (err) {
        console.error("❌ Backup error");
    }
}

function restore() {
    console.log("♻️ Khôi phục từ local lên VPS...\n");
    deploy(); // Same as deploy
}

function status() {
    console.log("📊 Kiểm tra VPS...\n");
    const pyCode = `
import paramiko
ssh=paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('${VPS_HOST}',username='${VPS_USER}',password=')6kY{Gf+_K!?4v+q')
cmds=['pm2 list','df -h / | tail -1','free -h | grep Mem']
for c in cmds:
    i,o,e=ssh.exec_command(c)
    print(o.read().decode('utf-8','replace'))
ssh.close()
`;
    try {
        const out = execSync(`python -c "${pyCode.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`, {
            stdio: "pipe", encoding: "utf8", timeout: 15000
        });
        console.log(out);
    } catch (err) {
        console.error("❌ Không kết nối được VPS");
    }
}

// CLI
const cmd = process.argv[2];
switch (cmd) {
    case "deploy": deploy(); break;
    case "backup": backup(); break;
    case "restore": restore(); break;
    case "status": status(); break;
    default:
        console.log(`
╔══════════════════════════════════════╗
║  🛡️ Phim 2 4K - Backup & Deploy    ║
╠══════════════════════════════════════╣
║  node backup.js deploy   → VPS      ║
║  node backup.js backup   ← VPS      ║
║  node backup.js restore  → VPS      ║
║  node backup.js status   📊 Check   ║
╚══════════════════════════════════════╝
`);
}
