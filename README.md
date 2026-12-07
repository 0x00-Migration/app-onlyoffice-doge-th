# ONLYOFFICE Docs for Dopame OS

把 ONLYOFFICE Docs（DocumentServer）10.0.0 搬到 Dopame OS 上的一个应用：文档列表、本机导入导出，以及文档、表格、演示文稿三个编辑器。编辑、保存、协同、导出用的都是 ONLYOFFICE 自己的引擎和文档服务；这个应用做的是让它们在一台电脑上、没有服务器软件的情况下跑起来。

**现在的状态（2026-12-07）**：五项核心功能都能用，都有 `acdev test` 的真实界面回归（真实键鼠、文件选择器、保存后解包/读回）；导出 PDF 的文字读回也在 Linux 的 CI 上单独验证过。输入、命中、保存竞态和列表页细节也各有回归测试。没有验证过的和已知的毛病写在文末，没有略去。

## Upstream

- URL：https://github.com/ONLYOFFICE/DocumentServer （发布件 `onlyoffice-documentserver_amd64.deb`，10.0.0）
- 版本：标签 `v10.0.0`，软件包版本 10.0.0-169；子模块的提交：server `f037d2c4`、web-apps `848568f7`、sdkjs `6423d2d9`、core `ed63e94d`（都记在 `vendor/onlyoffice/VERSION`）
- 许可证：GNU AGPL v3，带 Ascensio System SIA 的附加条款（`vendor/onlyoffice/LICENSE.txt`，根目录的 `LICENSE` 是同一份）；第三方声明在 `vendor/onlyoffice/3rd-Party.txt`。这个应用自己的代码（`src/`、`public/`、`web/`、`tools/`、`server.ts`）按同样的许可证发布。修改的内容和日期写在 `NOTICE` 里，也显示在应用里（见“许可证”）。

## Changes

目录和建议的不一样，先说这个：没有 `upstream/` 子模块。`vendor/` 里是**官方软件包里的文件**（编辑器、引擎、转换器、字体、文档服务的源码），由 `tools/vendor-onlyoffice.sh` 从解包的 deb 和上游 `server` 仓库确定性地裁剪出来，随仓库提交。原因：编辑器的引擎（sdkjs + core）在这次比赛里编译不出来，官方软件包就是上游发布的成品；对它的每处改动都有对应的独立补丁，记在 `vendor/patches/` 里，在“从软件包取文件”这一步生效（不是在构建时）。没有改写上游的源码。

对上游文件的改动：

- `vendor/patches/0001-editor-page-boot-script.patch`：三个编辑器页面的 `<head>` 里加启动/兼容脚本和 `/edit/compat.css`，外加一段在启动脚本运行前替它收好编辑器消息的代码。原因：这个运行时里 iframe 之间互相够不着，编辑器不能像官方那样装在集成脚本建的 iframe 里。
- `vendor/patches/0002-axios-from-the-application-dependencies.patch`：文档服务从应用的 `node_modules` 里加载 axios（软件包自带的 `node_modules` 不随应用发布）。
- `vendor/patches/0003-version-of-the-package.patch`：文档服务对外报告的版本号（源码里是占位的 4.1.2.37，改成 10.0.0.169）。
- `vendor/patches/0004-cell-editor-non-bmp-characters.patch`：表格单元格插入文本时把码点交给 `String.fromCodePoint`，不再用 `String.fromCharCode`。否则 😀 这类非 BMP 字符会被写成 U+F600 之类的错误字符；已有输入回归和保存后的 XML 核对。
- `tools/shrink-sprites.ts`：高分屏用的图标雪碧图（20 张）按比例缩小到单边不超过 8192 像素。原因：运行时的图片解码器超过这个尺寸就解不出图，高分屏上工具栏图标全是空白。
- `tools/gen-fonts.sh`（在 Linux 的 CI 上跑）：用软件包自带的字体生成字体表，并用软件包的主题源文件生成演示文稿的主题（36 套）。其中转换器的二进制字体表 `font_selection.bin` 里的路径被原地改成相对转换器目录的路径。原因见下面 Services 里“字体”一条。

应用自己的代码（都是新写的，不属于上游）：

- `public/edit/boot.js`：编辑器窗口的启动脚本，扮演官方集成脚本（DocsAPI）的角色——把文档交给编辑器、应答编辑器的事件。另外：列表/总管导出和关闭窗口前，让每个打开的编辑器先提交修改，再等文档服务同一代保存报告真正落盘（不是只看 modified 标志，也不拿另一个窗口的报告充数）；全屏接口的替身（放映要用）；把编辑器的“下载为”接到系统的保存对话框；让“关于”框里出现修改声明。
- `public/edit/compat.js`：让 `element.attributes['name']` 可用（运行时的 NamedNodeMap 只认 `getNamedItem`，而编辑器里有近三百处这样写）。
- `public/edit/compat.css`：修命中，不改变控件的功能。定位伪元素不做命中目标；带内边距的对话框底栏/工具栏分组改用等价外边距或块级布局；设置页的复选框和“应用”按钮也按这个规律修正；三个演示图库用显式的同等居中位置代替会偏移命中的负自动边距；非 flex 工具组保留内容宽度，过长翻译通过横向滚动到达而不是彼此覆盖。`boot.js` 在文档就绪后检查实际被遮住的按钮，用上游的 `compactwidth` 从右侧收起标题，不在启动主路径提前依赖工具栏。
- `src/backend/`：文档服务在后端进程里启动、把“取文档”和“报告保存”两次回调改成进程内直接读写文档库（`docservice.ts`）；文档库（`store.ts`，每个文档一个文件夹，按文档串行写、唯一临时文件、自动避开重名）；编辑会话的 key、打开状态和保存序号（`sessions.ts`）；从文件里抽文字给总管用（`ooxml.ts`）；`/api` 下的接口（`shell-routes.ts`），包括问系统语言的 `/api/locale`——运行时给页面报告的语言一律是 `en`，后端自己去问系统，编辑器于是按系统语言显示界面（只取软件包自带翻译的语言）。
- `public/shell.js`、`web/`：文档列表页。`public/actions.js`：总管的动作。
- `acde.config.jsonc`：每个文档一个窗口（`multiple`）、200 MB 的堆不够引擎用（`heapMb: 2048`）、后端的生存期是整个应用。

## Services

随应用发布、不需要现场安装任何东西：

- **ONLYOFFICE 文档服务**（DocService，上游 server `f037d2c4`，版本 10.0.0.169）：在后端进程里运行（`server.ts` → `src/backend/index.ts` → `docservice.ts`），不是单独的进程。应用会显式等内嵌转换 worker 初始化完成再让编辑器打开文档，避免上游“先监听、后注册 worker”的启动竞态把早期打开任务丢进没有订阅者的内存队列。它在 `127.0.0.1:3000` 上监听，这个端口由运行时转成应用的私有套接字（`acde.config.jsonc` 的 `backend.port`），页面同源访问。队列、数据库、存储都是进程内或应用数据目录里的文件（`storage-fs`），不需要 Redis、RabbitMQ、PostgreSQL；JWT 不开（一台电脑一个人用）。应用的 `/api` 接口挂在同一个 Express 应用上。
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

**自动回归（本机已跑）**：

```sh
# 桌面会话：五项核心功能、输入、列表页、打开中导出、原生关闭和三个编辑器的界面命中检查
acdev test --desktop e2e/desk --workers 1 --timeout 300000 \
  e2e/close-window.e2e.ts e2e/close-unsaved.e2e.ts e2e/core-coedit.e2e.ts e2e/core-document.e2e.ts e2e/core-import.e2e.ts \
  e2e/core-presentation.e2e.ts e2e/core-spreadsheet.e2e.ts e2e/export-open.e2e.ts \
  e2e/input.e2e.ts e2e/list.e2e.ts e2e/manager.e2e.ts e2e/ui.e2e.ts
# 启动消息丢失恢复、窄窗口/长文件名：单应用会话
acdev test e2e/responsive.e2e.ts e2e/startup-retry.e2e.ts --workers 1 --timeout 240000
# 文档库的并发、删除和名称规则
bun test tools/store-race.test.ts
```

需要在本机审计英文编辑器时，在上述任一 `acdev test` 命令前加 `E2E_EDITOR_LANG=en`；共享驱动会在页面第一次请求语言时返回英文，不靠中途刷新改变布局。菜单定位同时接受中英文。

这些测试会真的点工具栏、菜单和对话框，真的从本机选图/导入/导出；保存后解开 docx/xlsx/pptx 核对结构，PDF 用 pdftotext 读回文字。关闭编辑器既走“文件 → 关闭文件”，也通过测试桌面的正式 `windows.close(id)` 走系统标题栏 X 的 `beforeclose` 路径；另有打开中导出、双窗口未保存修改、总管动作导出、关闭同时导出、未保存直接关闭、Manager 的 list/read 调用，以及故意丢弃首次 `openDocument` 后的恢复断言。命中审计只检查可用控件，明确跳过 disabled，不把禁用按钮当成应当可点的目标。

## New features

原版 DocumentServer 是给服务器用的，这些是它没有、这里为“一台电脑”加的：

- **文档列表和本机导入导出**：应用的第一个窗口是文档列表——新建三类文档、从本机导入、重命名、删除、原样导出到本机、搜索。打开中的文档也能直接从列表导出：所有编辑窗口先提交当前修改，应用等到对应的保存文件落盘后再读，不会悄悄导出旧版本；总管的转换导出同样先走这条路径。检查：列表页各按钮点一遍，编辑后不点保存直接导出，文件里应有新内容。
- **列表页的使用细节**：新建/导入自动避开重名（第二个是“新文档 2.docx”）；非法或撞名的重命名会留在对话框里给出原因；正在编辑的文档不能直接删除；搜索无匹配有明确提示并播报数量；操作完成后键盘焦点回到相应的行；长文件名会断行，小窗口里表格在内容区横向滚动；多选导入会汇总哪些文件失败。
- **从文件管理器直接打开**：系统把 docx/xlsx/pptx 交给这个应用时（`mimeTypes` + `open-file` 请求），它导入并打开。
- **总管的五个动作**（`acde.config.jsonc` 里声明，`public/actions.js` 实现）：列文档、新建文档（可以顺手打开）、打开文档、读出文档的文字、转成别的格式并存到本机。
- **读文档文字**：`read-document` 把 docx 按段落、pptx 按页、xlsx 按工作表的单元格（带公式的写出公式）读成纯文本，供总管回答“这个文档里写了什么”。
- **界面跟随系统语言**：后端问系统它的语言（macOS 读用户的语言设置，Linux 读环境变量），编辑器就按它显示界面；系统语言没有翻译时退回英文。检查：中文系统上打开任何文档，菜单是“文件、开始、插入……”。
- **许可证入口**：文档列表页脚和编辑器的“关于”框里有一段修改声明，“许可证全文”能展开完整许可证（后端的 `/license.txt`）。这是上游许可证附加条款的要求。

## Manager AI

- **可操作（Operable）**：文档列表页是原生的 HTML 控件，语义都在标记里（`web/index.html`、`public/shell.js`）：`<nav aria-label="新建和导入">` 里的按钮“新建文档”“新建表格”“新建演示文稿”“从本机导入”；搜索框 `aria-label="搜索文档"`；每行的按钮都带文档名——`aria-label="打开 三页演示.pptx"`、`重命名 …`、`导出到本机 …`、`删除 …`；状态用 `role="status" aria-live="polite"` 播报（“共 N 个文档”“已导出 …”）；重命名和删除是带 `aria-labelledby` 的 `<dialog>`；表格有 `<caption class="visually-hidden">`。编辑器窗口里是 ONLYOFFICE 自己的工具栏（按钮带 `data-tip`，例如“从头开始放映 (Ctrl+F5)”），没有为它改语义。
- **可调用（Callable）**：五个动作，接口已按 acdev 1.2.3 的 `actions.handle` 实现，并有真实 `acde.action` 回归。可这样调试：

  ```sh
  acdev action onlyoffice list-documents '{"kind":"pptx"}'
  acdev action onlyoffice create-document '{"kind":"docx","title":"会议纪要","open":true}'
  acdev action onlyoffice open-document '{"title":"三页演示"}'
  acdev action onlyoffice read-document '{"title":"三页演示"}'
  acdev action onlyoffice export-document '{"title":"会议纪要","format":"pdf"}'
  ```

  文档可以用 `id` 或 `title` 指出（不带扩展名也行；完整文件名优先精确匹配，只有真正重名才报 `ambiguous` 并列出候选的 id）。`export-document` 会在屏幕上弹系统的保存对话框，由人选位置；用户放弃时 `file` 为 `null`。

## AI tools

- ZCode 的智能体（使用本机配置的模型）写了这个应用的几乎全部代码，并在开发会话里用 `acdev eval / input / shot / action` 从界面一步步验证；子智能体审计过参赛流程、审查过列表和后端可靠性，也协助实现过文档库的并发修复。
- 上游 ONLYOFFICE 的源码没有用 AI 改写；对引擎的改动只有 `vendor/patches/` 里记录的几处小补丁，应用自己的兼容样式单独放在 `public/edit/compat.css`。

## 没有验证过的，和已知的毛病

- **没有在真的 Linux 桌面（Dopame OS）上跑过。** 我只有 macOS 的开发会话和 Linux 的 CI：CI 证明了包能检查、能构建、转换器在 Linux 上转出的 PDF 文字读得回来；装上以后窗口、字体渲染、文件对话框在 Linux 桌面上的表现，我没有亲手看过。
- **演示编辑器插图后窗口可能不再重绘。** 在一次开了很久、我做过大量重负载实验的开发会话里，演示编辑器插入图片后窗口停在“保存中…”那一帧，出现了三次（页面本身是好的，内容也都存了盘）。在干净的会话里按同样步骤（新建页、连打长文本、插图、保存）没有再现。如果遇到：关掉窗口再从列表打开，不会丢东西。
- **直接刷新编辑器页面**（不是用窗口的返回或关闭）时，最后大约 2 秒内打的字可能没存上。用“文件 → 关闭文件”或返回时，会等文档服务的保存报告真正写入文档库再离开。
- **首次打开/转换仍有偶发超时风险。** 已在监听前启动转换 worker，并在未就绪时最多重发两次打开消息，但 Linux CI 仍出现过个别测试第二次才通过（明确标为 flaky），不能据此宣称启动永远稳定。遇到这种情况应关闭窗口后重试；CI 的第二次通过不会冒充首次稳定通过。
- **从文件管理器双击打开文档**没有经过独立的端到端验证；目前验证的是列表页“从本机导入”的路径。
- **打印按钮关掉了**（它要在一个 iframe 里打开 PDF，这个运行时不给）。“下载为 → PDF”得到的是同一个文件。
- **Linux 桌面上的界面语言**取决于那台机器的环境变量（`LANG`、`LC_MESSAGES`）；环境变量是 `C.UTF-8` 这类不带语言的时候，编辑器是英文界面。
- **macOS 上开发时**，转换器是桌面版里拷出来的那一个，它从自己的目录读字体表；要让 PDF 有文字，`lab` 里那份目录要放仓库里的 `font_selection.bin`，并在它往上三级的地方有 `core-fonts`（我用了一个符号链接）。这不影响发布的 Linux 包。
- 编辑器里依赖服务器的功能没有：版本历史、文档比较、邮件合并发送、插件的在线部分、表单提交。
- 编辑器主要按 1280×860 的窗口和默认 100% 缩放验证；列表页另有 640×560 窄窗口和长文件名回归。其他窗口尺寸、很大的文档、复杂表格的性能没有系统测过。
