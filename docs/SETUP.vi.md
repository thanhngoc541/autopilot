# Hướng dẫn cài đặt Project Autopilot

Autopilot cho Claude làm lần lượt các việc trong danh sách của project khi bạn vắng mặt: mỗi phiên làm một việc, chạy lệnh kiểm tra của project, commit, rồi sang việc tiếp theo. Hết hạn mức thì nó chờ rồi làm tiếp. Việc nào cần bạn quyết thì nó ghi lại và chuyển sang việc khác.

Có hai cách chạy:

- **Runner:** chạy nền trên máy bạn, dùng lệnh `claude` đã đăng nhập.
- **Claude Duet:** app agent của Anthropic làm thêm một worker trên máy ảo riêng, nên việc vẫn chạy khi máy bạn tắt.

## 1. Chuẩn bị

- Claude Code (tab Code của app Claude desktop, hoặc `claude` trong terminal), đã đăng nhập.
- git.
- Node 18 trở lên. macOS: `brew install node`. Windows: `winget install OpenJS.NodeJS.LTS`.

## 2. Cài plugin

Gõ lần lượt trong Claude Code:

```
/plugin marketplace add thanhngoc541/autopilot
/plugin install autopilot@autopilot
```

Mở phiên mới (hoặc `/reload-plugins`), mở project của bạn rồi chạy `/autopilot:setup`.

## 3. `/autopilot:setup` làm gì

**Bước 1: checklist.** Kiểm tra Node, lệnh `claude`, git, và project có thay đổi chưa commit không. Thiếu gì thì có hướng dẫn sửa.

**Bước 2: đọc project** và đề xuất: danh sách việc nằm ở đâu, lệnh nào chứng minh một việc đã xong (test, lint, type check), lệnh cài dependency.

**Bước 3: bạn chọn:**

| Lựa chọn | Mặc định | Ghi chú |
|---|---|---|
| Nguồn việc | các dòng `- [ ]` trong `ROADMAP.md` | hoặc một mục trong file, một lệnh riêng, hoặc GitHub issues có label |
| Lệnh kiểm tra | chưa có | rất nên đặt: autopilot chạy lại sau mỗi việc, fail thì trả việc về |
| Git | commit trên nhánh hiện tại, không push | nên dùng nhánh riêng nếu nhánh chính tự deploy |
| Quyền | `acceptEdits` kèm danh sách lệnh được phép | setup tự thử xem tài khoản có dùng được `auto` không, có thì khuyên dùng `auto`; `bypassPermissions` chỉ dùng trong container bỏ đi |
| Review | tắt | một phiên mới, độc lập đọc lại từng việc đã xong trước khi tính là xong; tốn thêm một phiên mỗi việc |
| Routines | chưa có | lệnh của project chạy xen giữa các việc: health check, làm mới dữ liệu |
| Giới hạn | 20 phiên mỗi lần chạy, 3 lần thử mỗi việc, 90 phút mỗi phiên | lần đầu nên đặt 5 phiên |
| Cấm | chưa có | những thứ phiên không được đụng: billing, migration, config production |

**Bước 4: chạy thử.** Plugin cho xem việc nào sẵn sàng và đúng lời dặn mà phiên đầu tiên sẽ nhận, rồi chạy một việc ngay trước mắt bạn. Chỉ nên bật chạy nền sau khi một việc đã xong trọn vẹn.

Mọi thứ lưu trong project, ở thư mục `.autopilot/`.

## 4. Viết việc cho autopilot

Mỗi việc là một dòng checkbox:

```markdown
## Tasks for autopilot
- [ ] F-12 Thêm xuất CSV cho trang đơn hàng (sonnet)
  Nút cạnh "Lọc", xuất các dòng đang hiển thị.
  Làm theo mẫu xuất khách hàng (src/customers/export.ts).
  Xong khi: `pnpm test orders` qua, có test mới cho phần xuất.
- [ ] Chốt các gói giá mới (human)
- [ ] F-13 Kiểm tra giao diện trên iPhone thật (local)
```

- `(opus)` `(sonnet)` `(haiku)` `(fable)`: chọn model cho việc đó.
- `(human)`: để người làm, autopilot bỏ qua.
- `(local)`: cần máy của bạn, worker Duet bỏ qua.
- `(review)` / `(noreview)`: bật hoặc tắt review độc lập cho riêng việc đó.

Dùng `/autopilot:add-task` để plugin viết việc giúp bạn: một kết quả, đủ bối cảnh, có tiêu chí "xong khi".

## 5. Dùng hằng ngày

| Lệnh | Tác dụng |
|---|---|
| `/autopilot:start` | Chạy nền (`--max 5`, `--task F-12`, `--once`) |
| `/autopilot:stop` | Dừng; `/autopilot:stop wake` để thôi chờ và thử lại ngay |
| `/autopilot:status` | Đang làm gì, việc tiếp theo, vì sao dừng |
| `/autopilot:needs` | Những gì đang chờ bạn quyết; trả lời để gỡ việc bị kẹt |
| `/autopilot:report` | Đã xong gì, lỗi gì và vì sao, nên cải thiện gì |
| `/autopilot:work` | Phiên hiện tại tự làm các việc tiếp theo (chế độ Duet) |
| `/autopilot:customize` | Đổi bất kỳ thiết lập nào bằng lời |
| `/autopilot:help` | Tổng quan và gợi ý bước tiếp theo |

Autopilot tự dừng khi hết việc, đạt số phiên tối đa, một việc thử 3 lần không xong (HOLD), hoặc bạn dừng. Dừng lúc nào cũng an toàn: trạng thái nằm trong danh sách việc và git.

## 6. Review và routines

**Review.** Điểm yếu của mọi lần chạy không người trông là phiên tự chấm bài của chính nó. Khi bật review (`/autopilot:customize review mọi việc`, hoặc chỉ các việc gắn `(review)`), sau khi một việc báo xong và qua lệnh kiểm tra, một phiên mới chưa từng thấy việc đó sẽ đọc diff:

- Đồng ý: việc được tính là xong.
- Yêu cầu sửa: việc được mở lại, phiên sau nhận các điểm cần sửa (đánh số, có file và dòng), phần đã làm vẫn giữ nguyên.
- Sau 2 vòng vẫn còn yêu cầu sửa: việc được chấp nhận và bạn nhận một ghi chú để tự xem. Autopilot không lặp mãi.

Phiên review chỉ đọc và báo cáo, không sửa file. Nên dùng model mạnh cho review (`review.model`) vì phiên review ngắn.

**Routines.** Lệnh của chính project, chạy xen giữa các việc theo chu kỳ, không qua model nên không tốn hạn mức:

```json
"routines": [{ "name": "health", "command": "npm run health-check", "every_hours": 6, "on_fail": "need" }]
```

Routine fail với `on_fail: need` sẽ hiện trong `/autopilot:needs`. Routines chỉ chạy khi runner đang làm việc, không có đồng hồ riêng.

Cả review và routines chỉ chạy trong runner trên máy bạn; việc do Duet làm xong không được review.

## 7. Claude Duet

[Claude Duet](https://claude.com/product/claude-duet) là app agent của Anthropic (iOS, Android, claude.ai), có máy ảo riêng và chạy tiếp khi bạn tắt app. Duet không mở được phiên `claude -p` (lệnh `claude` trong máy của nó chưa đăng nhập, và **không được đăng nhập hay dán token vào đó**), nên ở chế độ Duet, chính phiên Duet là worker và tự làm vòng lặp.

**Làm một lần trên máy bạn:**

1. Chạy `/autopilot:setup duet`. Plugin kiểm tra điều kiện, bật claim, chép script và guide vào `.autopilot/` rồi nhờ bạn commit và push. Duet chỉ thấy những gì có trong repo.
2. Điều kiện: repo nằm trên remote mà Duet với tới được, bật `git.push`, đã đặt `verify.command` và `setup_command`.
3. Gắn `(local)` cho các việc cần máy của bạn.

**Rồi trong app Claude Duet, gửi:**

```
Work as an autopilot worker on https://github.com/<owner>/<repo>.
Clone it, read .autopilot/DUET.md and follow it exactly: one task at a time,
claim before you start, run the check, commit, finish, push.
My worker nickname is duet-<tên>. Do at most 5 tasks, then stop and tell me
what you finished, with the commits, and what is waiting for my decision.
```

**Cần biết:**

- **Nhiều worker cùng lúc.** Khi bật claim, runner trên máy bạn và một hay nhiều Duet có thể làm chung một repo mà không giẫm chân nhau: mỗi claim là một ref nhỏ trên remote, worker thứ hai tạo trùng sẽ bị từ chối.
- **Hạn mức.** Duet dùng chung hạn mức với phần còn lại của gói Claude của bạn.
- **Quyền vào repo.** Trang giới thiệu Duet của Anthropic không nói rõ cách Duet kết nối repo private. Lần chạy Duet đầu tiên chính là phép thử: nếu clone hoặc push lỗi, hãy kết nối GitHub trong phần connected apps của Duet rồi thử lại.
- **Lịch lặp.** Duet có scheduled task: bạn có thể bảo nó lặp lại tin nhắn trên theo lịch, ví dụ mỗi sáng ngày làm việc, tối đa 3 việc.
- **Nơi dùng được.** Gói Pro, Max, Ultra, Team; chưa có ở EEA, Anh và Thụy Sĩ (tháng 12/2026).

Guide đầy đủ (tiếng Anh): [duet.md](../plugins/autopilot/references/duet.md)

## 8. Tùy chỉnh

Chạy `/autopilot:customize` rồi nói điều bạn muốn: "mặc định dùng sonnet", "push lên nhánh autopilot", "tối đa 10 phiên mỗi ngày", "không bao giờ đụng thư mục migrations", "review mọi việc bằng opus", "chạy health check mỗi 6 giờ", "báo tôi khi có việc cần quyết". Thiết lập nằm trong `.autopilot/config.json`; lời dặn dài cho các phiên nằm trong `.autopilot/instructions.md`.

Không tùy chỉnh được: mỗi phiên chỉ làm đúng việc của nó; không deploy, không đăng, không tiêu tiền, không đăng nhập tài khoản, không in secret; không force-push hay xóa nhánh; không báo xong khi chưa kiểm tra.

Autopilot dùng một tài khoản duy nhất (tài khoản lệnh `claude` đang đăng nhập) và chờ khi hết hạn mức. Nó không xoay vòng nhiều tài khoản để vượt hạn mức.

## Dùng với Codex, Gemini CLI, Antigravity, Grok Build

Các skill là Agent Skills chuẩn nên dùng được ngoài Claude Code. Chạy một lệnh:

```bash
npx github:thanhngoc541/autopilot
```

Lệnh này chép skill vào `~/.agents/skills` với tên bắt đầu bằng `autopilot-`. Thêm `--project` để cài vào repo hiện tại, `--target gemini` cho Antigravity CLI, `--uninstall` để gỡ. Gọi skill: Codex gõ `$autopilot-setup`; Grok Build gõ `/autopilot-setup`; Gemini CLI và Antigravity thì nói bằng lời.

- **Làm việc ngay trong phiên** (`autopilot-work`) chạy giống nhau trên mọi agent, không cần cấu hình.
- **Runner chạy nền** mặc định gọi Claude Code. Muốn nó gọi agent khác, đặt trong `.autopilot/config.json`: `"agent": { "type": "codex" }` (hoặc `gemini`, `antigravity`, `grok`, `custom`) và `"git": { "mode": "runner" }`. Với `runner`, autopilot tự commit từng việc sau khi lệnh kiểm tra qua, vì sandbox của các agent đó thường không cho phiên tự commit.
- **Các preset này là thử nghiệm.** Thông báo hết hạn mức của agent khác có thể không được nhận ra; khi đó việc vào HOLD thay vì chờ.

Mức độ kiểm tra: lệnh cài và runner có test tự động với agent giả trên Linux, macOS, Windows. Chưa chạy thật với Codex, Gemini, Antigravity hay Grok; lệnh lấy từ tài liệu của họ (tháng 12/2026).

Chi tiết (tiếng Anh): [other-agents.md](../plugins/autopilot/references/other-agents.md)

## Cập nhật / gỡ

```
/plugin marketplace update autopilot
/plugin uninstall autopilot@autopilot
```

Thư mục `.autopilot/` trong project vẫn được giữ lại khi gỡ plugin.
