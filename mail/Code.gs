// SMART CLASS AI: gửi email bằng chính Gmail của bạn. Cách cài: xem HUONG_DAN_THONG_BAO.md
// Triển khai: Ứng dụng web, Thực thi với tư cách "Tôi", Người có quyền truy cập "Bất kỳ ai". Khóa bí mật chặn người lạ.

// Chạy hàm này MỘT LẦN: cấp quyền gửi thư, tạo khóa và in khóa ra Nhật ký thực thi.
function caiDat() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('MAIL_SECRET');
  if (!k) { k = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); p.setProperty('MAIL_SECRET', k); }
  Logger.log('MAIL_SECRET = ' + k);
  Logger.log('Hôm nay còn gửi được ' + MailApp.getRemainingDailyQuota() + ' email');
}
function tra_(v) { return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON); }
function giong_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32 || a.length !== b.length) return false;
  var n = 0; for (var i = 0; i < a.length; i++) n |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return n === 0;
}
function doPost(e) {
  var v; try { v = JSON.parse(e.postData.contents); } catch (_) { return tra_({ok: false, error: 'invalid_json'}); }
  if (!v || !giong_(PropertiesService.getScriptProperties().getProperty('MAIL_SECRET'), v.secret)) return tra_({ok: false, error: 'unauthorized'});
  if (v.action === 'ping') return tra_({ok: true});
  if (typeof v.to !== 'string' || v.to.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(v.to) || typeof v.subject !== 'string' || !v.subject || v.subject.length > 150 || /[\r\n]/.test(v.subject) || typeof v.body !== 'string' || !v.body || v.body.length > 5000) return tra_({ok: false, error: 'invalid_fields'});
  if (MailApp.getRemainingDailyQuota() < 1) return tra_({ok: false, error: 'daily_limit'});
  try { MailApp.sendEmail({to: v.to, subject: v.subject, body: v.body, name: 'Smart Class AI'}); return tra_({ok: true}); }
  catch (_) { return tra_({ok: false, error: 'send_failed'}); }
}
