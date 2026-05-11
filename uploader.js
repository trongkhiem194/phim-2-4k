require("dotenv").config();
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");
const input = require("input");
const fs = require("fs");
const path = require("path");

const apiId = parseInt(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
const stringSession = new StringSession(process.env.TELEGRAM_SESSION || "");

(async () => {
  console.log("Đang kết nối tới Telegram...");
  const client = new TelegramClient(stringSession, apiId, apiHash, {
    connectionRetries: 5,
  });

  await client.start({
    phoneNumber: async () => await input.text("Nhập số điện thoại (kèm mã vùng, vd +84...): "),
    password: async () => await input.text("Nhập mật khẩu xác minh 2 bước (nếu có): "),
    phoneCode: async () => await input.text("Nhập mã code Telegram gửi về: "),
    onError: (err) => console.log(err),
  });

  console.log("Kết nối thành công! Session của bạn:");
  console.log(client.session.save()); // Lưu lại session nếu là lần đăng nhập đầu
  console.log("-----------------------------------------");

  // Đường dẫn tới video mẫu
  const videoPath = path.join(__dirname, "test_video.mp4");
  
  if (!fs.existsSync(videoPath)) {
      console.log(`Chưa tìm thấy file ${videoPath}. Đang tạo file giả lập để test...`);
      fs.writeFileSync(videoPath, "Day la file video gia lap de test upload", "utf8");
  }

  console.log(`Đang upload file ${videoPath} lên Saved Messages (me)...`);
  
  try {
      const result = await client.sendFile("me", {
          file: videoPath,
          caption: "Test upload video từ Tool Phim 2 4K",
          forceDocument: false,
      });

      console.log("\n✅ UPLOAD THÀNH CÔNG!");
      console.log(`Message ID: ${result.id}`);
      
      // Chú ý: Telegram trả về Media object. 
      // Tùy theo loại file (Video/Document) mà ID của file sẽ khác nhau.
      // Để làm Proxy stream, ta sẽ cần chính xác Message ID và Chat ID.
      console.log("Lưu lại Message ID này để dùng cho Giai đoạn 2 (Trạm trung chuyển Stream).");

  } catch (err) {
      console.error("Lỗi khi upload:", err);
  }

  await client.disconnect();
})();
