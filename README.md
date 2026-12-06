# ONLYOFFICE Docs for Dopame OS

把 ONLYOFFICE Docs（DocumentServer）10.0.0 搬到 Dopame OS 上的一个应用：文档列表、本机导入导出，以及文档、表格、演示文稿三个编辑器。编辑、保存、协同、导出用的都是 ONLYOFFICE 自己的引擎和文档服务；这个应用做的是让它们在一台电脑上、没有服务器软件的情况下跑起来。

**现在的状态（2026-12-07）**：五项核心功能都能用，都在本机的桌面开发会话里从界面一步一步操作验证过；导出 PDF 这一条还在 Linux 的 CI 上单独验证过（PDF 里的文字读得回来）。没有验证过的和已知的毛病写在文末，没有略去。

## Upstream

- URL：https://github.com/ONLYOFFICE/DocumentServer （发布件 `onlyoffice-documentserver_amd64.deb`，10.0.0）
- 版本：标签 `v10.0.0`，软件包版本 10.0.0-169；子模块的提交：server `f037d2c4`、web-apps `848568f7`、sdkjs `6423d2d9`、core `ed63e94d`（都记在 `vendor/onlyoffice/VERSION`）
- 许可证：GNU AGPL v3，带 Ascensio System SIA 的附加条款（`vendor/onlyoffice/LICENSE.txt`，根目录的 `LICENSE` 是同一份）；第三方声明在 `vendor/onlyoffice/3rd-Party.txt`。这个应用自己的代码（`src/`、`public/`、`web/`、`tools/`、`server.ts`）按同样的许可证发布。修改的内容和日期写在 `NOTICE` 里，也显示在应用里（见“许可证”）。

## Changes

目录和建议的不一样，先说这个：没有 `upstream/` 子模块。`vendor/` 里是**官方软件包里的文件**（编辑器、引擎、转换器、字体、文档服务的源码），由 `tools/vendor-onlyoffice.sh` 从解包的 deb 和上游 `server` 仓库确定性地裁剪出来，随仓库提交。原因：编辑器的引擎（sdkjs + core）在这次比赛里编译不出来，官方软件包就是上游发布的成品；对它的每处改动都是一行补丁，记在 `vendor/patches/` 里，在“从软件包取文件”这一步生效（不是在构建时）。没有改写上游的源码。

对上游文件的改动（前三项各是一行补丁）：

- `vendor/patches/0001-editor-page-boot-script.patch`：三个编辑器页面的 `<head>` 里多两行脚本——`/edit/compat.js` 和启动脚本 `/edit/boot.js`，外加一段在启动脚本运行前替它收好编辑器消息的代码。原因：这个运行时里 iframe 之间互相够不着，编辑器不能像官方那样装在集成脚本建的 iframe 里。
- `vendor/patches/0002-axios-from-the-application-dependencies.patch`：文档服务从应用的 `node_modules` 里加载 axios（软件包自带的 `node_modules` 不随应用发布）。
- `vendor/patches/0003-version-of-the-package.patch`：文档服务对外报告的版本号（源码里是占位的 4.1.2.37，改成 10.0.0.169）。
- `tools/shrink-sprites.ts`：高分屏用的图标雪碧图（20 张）按比例缩小到单边不超过 8192 像素。原因：运行时的图片解码器超过这个尺寸就解不出图，高分屏上工具栏图标全是空白。
- `tools/gen-fonts.sh`（在 Linux 的 CI 上跑）：用软件包自带的字体生成字体表，并用软件包的主题源文件生成演示文稿的主题（36 套）。其中转换器的二进制字体表 `font_selection.bin` 里的路径被原地改成相对转换器目录的路径。原因见下面 Services 里“字体”一条。

应用自己的代码（都是新写的，不属于上游）：

- `public/edit/boot.js`：编辑器窗口的启动脚本，扮演官方集成脚本（DocsAPI）的角色——把文档交给编辑器、应答编辑器的事件。另外：离开窗口前先保存；全屏接口的替身（放映要用）；把编辑器的“下载为”接到系统的保存对话框；让“关于”框里出现修改声明。
- `public/edit/compat.js`：让 `element.attributes['name']` 可用（运行时的 NamedNodeMap 只认 `getNamedItem`，而编辑器里有近三百处这样写）。
- `src/backend/`：文档服务在后端进程里启动、把“取文档”和“报告保存”两次回调改成进程内直接读写文档库（`docservice.ts`）；文档库（`store.ts`，每个文档一个文件夹）；编辑会话的 key（`sessions.ts`）；从文件里抽文字给总管用（`ooxml.ts`）；`/api` 下的接口（`shell-routes.ts`），包括问系统语言的 `/api/locale`——运行时给页面报告的语言一律是 `en`，后端自己去问系统，编辑器于是按系统语言显示界面（只取软件包自带翻译的语言）。
- `public/shell.js`、`web/`：文档列表页。`public/actions.js`：总管的动作。
- `acde.config.jsonc`：每个文档一个窗口（`multiple`）、200 MB 的堆不够引擎用（`heapMb: 2048`）、后端的生存期是整个应用。

## Services

随应用发布、不需要现场安装任何东西：

- **ONLYOFFICE 文档服务**（DocService，上游 server `f037d2c4`，版本 10.0.0.169）：在后端进程里运行（`server.ts` → `src/backend/index.ts` → `docservice.ts`），不是单独的进程。它在 `127.0.0.1:3000` 上监听，这个端口由运行时转成应用的私有套接字（`acde.config.jsonc` 的 `backend.port`），页面同源访问。队列、数据库、存储都是进程内或应用数据目录里的文件（`storage-fs`），不需要 Redis、RabbitMQ、PostgreSQL；JWT 不开（一台电脑一个人用）。应用的 `/api` 接口挂在同一个 Express 应用上。
- **ONLYOFFICE 文件转换器**（`x2t` 10.0.0.169，Linux x86_64，`vendor/onlyoffice/server/FileConverter/bin/`）：由文档服务作为子进程启动，工作目录是它自己的目录。打开 doc/pptx/odt 这类文件、保存文档、转成 PDF 都靠它。它按**相对自己目录的路径**（`../../../core-fonts/<家族>/<文件>`）找字体，所以字体表也是在同样的目录布局下生成的。
- **字体**：软件包自带的 12 个家族、89 个文件（Liberation、Carlito、Caladea、DejaVu、Open Sans、FreeFont、Ubuntu、文泉驿正黑、Droid Sans Fallback、AR PL UKai 等）。字体表由 `tools/gen-fonts.sh` 在 Linux 上生成并提交（工作流 “Editor fonts”），构建时不用生成。**踩过的坑**：转换器的 `font_selection.bin` 是二进制缓存，里面写的是“生成字体表那台机器上字体所在的路径”；之前这张表写的是 CI 机器的临时目录，PDF 写入时一个字体文件都找不到，导出的 PDF 只有线条没有文字。现在的做法是把字体放进一个路径长度恰好等于 `../../../core-fonts`（19 个字符）的临时目录再生成，然后把二进制表里的路径**等长原地替换**掉；`tools/test-x2t.sh` 会拒绝任何带绝对路径的表，并用 pdftotext 把 PDF 的文字读回来核对（英文、数字、中文各一行）。演示文稿的主题（`sdkjs/slide/themes`，36 套）是同一次生成的：软件包自带的转换器用它自己的字体表打不开主题源文件，要用上面这棵目录布局里的转换器才行。
- 编辑器的页面和引擎（`web-apps`、`sdkjs`）：由后端作为静态文件提供，和官方安装一样。

现场安装的东西：没有。文档保存在应用的数据目录（`ACDE_APP_DATA/documents/<id>/original.<ext>` 加 `meta.json`），安装目录从不写入。

本机开发（macOS）需要额外放一个转换器：Linux 的 `x2t` 在 Mac 上跑不了，开发时用 ONLYOFFICE 桌面版里同版本的转换器，放在 `~/.onlyoffice-dopame-dev/macos-converter`（见 `src/backend/docservice.ts` 的 `findConverter`）。这只影响开发机，不影响发布的包。

## Checking the core features

验证环境：macOS 上 acdev 1.2.3 的桌面开发会话（设备像素比 2），2026-12-07；Linux 一侧由 CI（ubuntu-24.04）验证 `acdev check --platform linux`、`acdev build` 和转换器（转成 PDF 后文字读得回来）。编辑器的界面按系统语言显示（本机是中文界面），下面用到编辑器菜单的地方写的是中文名。

1. **新建文档**：列表页点“新建文档” → 这一行点“打开” → 在新窗口里输入文字，把一段设为“标题 1”，把几个字加粗，“插入 → 图片”选一张本机图片，再插入 3×3 的表格 → Ctrl+S（也会自动保存）→ 关窗口 → 列表里再点“打开”。应该看到：文字、标题样式、粗体、图片、表格都在，位置和格式不变。（已验证，并解开保存的 docx 核对过 XML。）
2. **表格公式**：“新建表格” → 打开 → A1 到 A3 输入 12、25、37，A4 输入 `=SUM(A1:A3)`，A5 输入 `=AVERAGE(A1:A3)` → 保存、关窗、重开。应该看到 74 和 24.66667；保存的 xlsx 里是公式和算好的值。（已验证。）
3. **演示文稿**：“新建演示文稿” → 打开 → 第一页写标题和副标题，新建一页写一段文字，再新建一页插入一张本机图片 → 保存、关窗、重开 → 点工具栏左上角的“从头开始放映”。应该看到三页依次整窗显示，方向键翻页，Esc 退出后窗口恢复原来大小。（已验证。）
4. **从本机导入、编辑、下载为**：列表页点“从本机导入”，选一个 docx 和一个 xlsx（也支持 doc、rtf、odt、txt、xls、ods、csv、ppt、odp 等，会转成 OOXML）→ 各自在新窗口打开，改一点内容 → “文件 → 下载为”，依次点 DOCX/XLSX 和 PDF（表格的 PDF 会先出现“PDF 设置”，点“保存并下载”）→ 在系统的保存对话框里选位置。应该看到三个文件都落盘；docx/xlsx 在别的软件里打开内容和编辑器一致，PDF 的文字都在。（已验证：docx 用 python-docx 和 macOS 的 textutil 核对过，xlsx 解开核对过单元格、公式和值，PDF 用 pdftotext 读回文字，中文也在。）
5. **两个窗口协同**：在列表里对同一个文档点两次“打开”，得到两个窗口。应该看到：一个窗口里打的字几秒内出现在另一个窗口里，另一个窗口顶上显示“编辑者 NN”这样的协同者。（已验证。）

另外验证过的：关闭文档后立刻重开、或刷新编辑器窗口，不会再报 “Version changed”（会等上一个会话写完盘）；总管的五个动作都能调（见 Manager AI）。

## New features

原版 DocumentServer 是给服务器用的，这些是它没有、这里为“一台电脑”加的：

- **文档列表和本机导入导出**：应用的第一个窗口是文档列表——新建三类文档、从本机导入、重命名、删除、原样导出到本机、搜索。检查：列表页各按钮点一遍。
- **从文件管理器直接打开**：系统把 docx/xlsx/pptx 交给这个应用时（`mimeTypes` + `open-file` 请求），它导入并打开。
- **总管的五个动作**（`acde.config.jsonc` 里声明，`public/actions.js` 实现）：列文档、新建文档（可以顺手打开）、打开文档、读出文档的文字、转成别的格式并存到本机。
- **读文档文字**：`read-document` 把 docx 按段落、pptx 按页、xlsx 按工作表的单元格（带公式的写出公式）读成纯文本，供总管回答“这个文档里写了什么”。
- **界面跟随系统语言**：后端问系统它的语言（macOS 读用户的语言设置，Linux 读环境变量），编辑器就按它显示界面；系统语言没有翻译时退回英文。检查：中文系统上打开任何文档，菜单是“文件、开始、插入……”。
- **许可证入口**：文档列表页脚和编辑器的“关于”框里有一段修改声明，“许可证全文”能展开完整许可证（后端的 `/license.txt`）。这是上游许可证附加条款的要求。

## Manager AI

- **可操作（Operable）**：文档列表页是原生的 HTML 控件，语义都在标记里（`web/index.html`、`public/shell.js`）：`<nav aria-label="新建和导入">` 里的按钮“新建文档”“新建表格”“新建演示文稿”“从本机导入”；搜索框 `aria-label="搜索文档"`；每行的按钮都带文档名——`aria-label="打开 三页演示.pptx"`、`重命名 …`、`导出到本机 …`、`删除 …`；状态用 `role="status" aria-live="polite"` 播报（“共 N 个文档”“已导出 …”）；重命名和删除是带 `aria-labelledby` 的 `<dialog>`；表格有 `<caption class="visually-hidden">`。编辑器窗口里是 ONLYOFFICE 自己的工具栏（按钮带 `data-tip`，例如“从头开始放映 (Ctrl+F5)”），没有为它改语义。
- **可调用（Callable）**：五个动作，接口等 acdev 的通知下来再对齐；现在就能调试：

  ```sh
  acdev action onlyoffice list-documents '{"kind":"pptx"}'
  acdev action onlyoffice create-document '{"kind":"docx","title":"会议纪要","open":true}'
  acdev action onlyoffice open-document '{"title":"三页演示"}'
  acdev action onlyoffice read-document '{"title":"三页演示"}'
  acdev action onlyoffice export-document '{"title":"会议纪要","format":"pdf"}'
  ```

  文档可以用 `id` 或 `title` 指出（不带扩展名也行；重名会报 `ambiguous` 并列出候选的 id）。`export-document` 会在屏幕上弹系统的保存对话框，由人选位置；用户放弃时 `file` 为 `null`。

## AI tools

- ZCode 的智能体（模型是智谱的 GLM）写了这个应用的几乎全部代码，并在开发会话里用 `acdev eval / input / shot / action` 从界面一步步验证；一个子智能体审计过参赛流程，指出过缺 README、缺 LICENSE 这两处。
- 上游 ONLYOFFICE 的源码没有用 AI 改写；对它的三处改动都是一行的补丁。

## 没有验证过的，和已知的毛病

- **没有在真的 Linux 桌面（Dopame OS）上跑过。** 我只有 macOS 的开发会话和 Linux 的 CI：CI 证明了包能检查、能构建、转换器在 Linux 上转出的 PDF 文字读得回来；装上以后窗口、字体渲染、文件对话框在 Linux 桌面上的表现，我没有亲手看过。
- **演示编辑器插图后窗口可能不再重绘。** 在一次开了很久、我做过大量重负载实验的开发会话里，演示编辑器插入图片后窗口停在“保存中…”那一帧，出现了三次（页面本身是好的，内容也都存了盘）。在干净的会话里按同样步骤（新建页、连打长文本、插图、保存）没有再现。如果遇到：关掉窗口再从列表打开，不会丢东西。
- **直接刷新编辑器页面**（不是用窗口的返回或关闭）时，最后大约 2 秒内打的字可能没存上。用窗口的关闭、返回都会先保存。
- **打印按钮关掉了**（它要在一个 iframe 里打开 PDF，这个运行时不给）。“下载为 → PDF”得到的是同一个文件。
- **Linux 桌面上的界面语言**取决于那台机器的环境变量（`LANG`、`LC_MESSAGES`）；环境变量是 `C.UTF-8` 这类不带语言的时候，编辑器是英文界面。
- **macOS 上开发时**，转换器是桌面版里拷出来的那一个，它从自己的目录读字体表；要让 PDF 有文字，`lab` 里那份目录要放仓库里的 `font_selection.bin`，并在它往上三级的地方有 `core-fonts`（我用了一个符号链接）。这不影响发布的 Linux 包。
- 编辑器里依赖服务器的功能没有：版本历史、文档比较、邮件合并发送、插件的在线部分、表单提交。
- 只按 1280×860 的窗口和默认 100% 缩放验证过；很大的文档、复杂表格的性能没有测过。
