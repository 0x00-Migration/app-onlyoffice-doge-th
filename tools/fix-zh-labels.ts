// Labels of the package's Chinese translation that are wrong, left in traditional characters, or were
// never translated: the spreadsheet's Sort says 分类, the presentation's View tab was in English, the
// equation tooltips say 急性 for an acute accent, the export-video dialog was English altogether. They
// are corrected here by key, when the files are taken from the package (tools/vendor-onlyoffice.sh);
// the package's own files are not rewritten. The symbol-table dialog gets its Unicode range names from
// a JSON the package only ships for Russian and Traditional Chinese (resources/symboltable/); this tool
// writes the missing Simplified Chinese one for each editor, in the package's own single-line style.
//
// Usage: fix-zh-labels.ts <web-apps/apps directory> [--check]
//   Corrects the three editors' zh.json in place. They must be the package's or already corrected: a row
//   is applied only where the English is what the row translates and the Chinese is what the row says the
//   package has (or already what it says here). Anything else stops the run, so that this can never
//   overwrite a translation the package has changed since.
//   --check: changes nothing and fails if a row is not in place (the committed files are what this makes).
//
// A row is: the key, the English it translates, what the package says, and what it says here. Where the
// package has no translation, the third is the English; where the package has no such key at all (its
// translation sits under a class name no view carries, so it never shows), the third is empty and the key
// is appended to zh.json. A key is looked for in each editor that has it; a fifth, optional element
// restricts a row to the named editors, where the same key means different strings in different editors.
// Rows were checked against the package: they stop the run when upstream has changed its mind.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

type Row = [key: string, english: string, inPackage: string, here: string, editors?: string[]]

const ROWS: Row[] = [
  // The corrections of the first round (the package's own mistranslations and untranslated labels).
  ['SSE.Views.Toolbar.txtSort', 'Sort', '分类', '排序'],
  ['SSE.Views.DocumentHolder.txtSort', 'Sort', '分类', '排序'],
  ['SSE.Views.ProtectDialog.txtSort', 'Sort', '分类', '排序'],
  ['SSE.Views.SlicerSettingsAdvanced.textSort', 'Sort', '分类', '排序'],
  ['SSE.Views.SortDialog.txtTitle', 'Sort', '分类', '排序'],
  ['SSE.Views.SortFilterDialog.txtTitle', 'Sort', '分类', '排序'],
  ['SSE.Views.Statusbar.tipPrev', 'Scroll sheet list left', '向左滚动表单', '向左滚动工作表列表'],
  ['SSE.Views.DocumentHolder.txtHideRow', 'Hide row', 'Hide row', '隐藏行'],
  ['SSE.Views.DocumentHolder.txtHideRows', 'Hide rows', 'Hide rows', '隐藏行'],
  ['SSE.Views.DocumentHolder.txtHideAllRows', 'Hide all rows', 'Hide all rows', '隐藏所有行'],
  ['SSE.Views.DocumentHolder.txtHideColumn', 'Hide column', 'Hide column', '隐藏列'],
  ['SSE.Views.DocumentHolder.txtHideColumns', 'Hide columns', 'Hide columns', '隐藏列'],
  ['SSE.Views.DocumentHolder.txtHideAllColumns', 'Hide all columns', 'Hide all columns', '隐藏所有列'],
  ['SSE.Views.DocumentHolder.txtShowRow', 'Show row', 'Show row', '显示行'],
  ['SSE.Views.DocumentHolder.txtShowRows', 'Show rows {0}', 'Show rows {0}', '显示行 {0}'],
  ['SSE.Views.DocumentHolder.txtShowAllRows', 'Show all rows', 'Show all rows', '显示所有行'],
  ['SSE.Views.DocumentHolder.txtShowSelectedRows', 'Show selected rows', 'Show selected rows', '显示所选行'],
  ['SSE.Views.DocumentHolder.txtShowColumn', 'Show column', 'Show column', '显示列'],
  ['SSE.Views.DocumentHolder.txtShowColumns', 'Show columns {0}', 'Show columns {0}', '显示列 {0}'],
  ['SSE.Views.DocumentHolder.txtShowAllColumns', 'Show all columns', 'Show all columns', '显示所有列'],
  ['SSE.Views.DocumentHolder.txtShowSelectedColumns', 'Show selected columns', 'Show selected columns', '显示所选列'],
  ['SSE.Views.DocumentHolder.copyHyperlinkText', 'Copy Link', 'Copy Link', '复制链接'],
  ['SSE.Views.DocumentHolder.textConvertToShape', 'Convert to shape', 'Convert to shape', '转换为形状'],
  ['SSE.Views.ImageSettings.textConvertToShape', 'Convert to shape', 'Convert to shape', '转换为形状'],
  ['SSE.Views.ImageSettings.textRotate', 'Rotate', 'Rotate', '旋转'],
  ['SSE.Views.ShapeSettings.textRotate', 'Rotate', 'Rotate', '旋转'],
  ['SSE.Views.ChartTab.textDataTable', 'Data Table', 'Data Table', '数据表'],
  ['SSE.Views.ChartTab.textShowDataTable', 'Show Data Table', 'Show Data Table', '显示数据表'],
  ['SSE.Views.ChartTab.textShowLegendKeys', 'Show Legend Keys', 'Show Legend Keys', '显示图例项'],
  ['SSE.Views.FileMenuPanels.MainSettingsGeneral.textImageCopying', 'Enable image copying for cells', 'Enable image copying for cells', '允许复制单元格中的图片'],
  ['SSE.Views.FileMenuPanels.MainSettingsGeneral.txtCutCopyPaste', 'Cut, copy, and paste', 'Cut, copy, and paste', '剪切、复制和粘贴'],
  ['SSE.Views.FileMenuPanels.MainSettingsGeneral.strCellAutoComplete', 'Enable AutoComplete for cell values', 'Enable AutoComplete for cell values', '为单元格值启用自动完成'],
  ['SSE.Views.FormatRulesEditDlg.textAxisColor', 'Axis color', 'Axis color', '坐标轴颜色'],
  ['SSE.Views.FormatRulesEditDlg.textBorderColor', 'Border color', 'Border color', '边框颜色'],
  ['SSE.Views.FormatRulesEditDlg.textFillColor', 'Fill color', 'Fill color', '填充颜色'],
  ['SSE.Views.FormatRulesEditDlg.textPointColor', 'Color', 'Color', '颜色'],
  ['PE.Views.ViewTab.textOutlineView', 'Outline View', 'Outline View', '大纲视图'],
  ['PE.Views.ViewTab.textNotesPage', 'Notes Page', 'Notes Page', '备注页'],
  ['PE.Views.ViewTab.textReadingView', 'Reading View', 'Reading View', '阅读视图'],
  ['PE.Views.ViewTab.textHandoutMaster', 'Handout Master', 'Handout Master', '讲义母版'],
  ['PE.Views.ViewTab.textNotesMaster', 'Notes Master', 'Notes Master', '备注母版'],
  ['PE.Views.ViewTab.tipOutlineView', 'Outline view', 'Outline view', '大纲视图'],
  ['PE.Views.ViewTab.tipNotesPage', 'Notes page', 'Notes page', '备注页'],
  ['PE.Views.ViewTab.tipReadingView', 'Reading view', 'Reading view', '阅读视图'],
  ['PE.Views.ViewTab.tipHandoutMaster', 'Handout master', 'Handout master', '讲义母版'],
  ['PE.Views.ViewTab.tipNotesMaster', 'Notes master', 'Notes master', '备注母版'],
  ['PE.Views.Toolbar.textTabHandoutMaster', 'Handout Master', 'Handout Master', '讲义母版'],
  ['PE.Views.Toolbar.textTabNotesMaster', 'Notes Master', 'Notes Master', '备注母版'],
  ['PE.Views.HandoutMasterTab.capCloseMaster', 'Close Master', 'Close Master', '关闭母版'],
  ['PE.Views.HandoutMasterTab.capHandoutOrientation', 'Handout Orientation', 'Handout Orientation', '讲义方位'],
  ['PE.Views.HandoutMasterTab.capSlidesPerPage', 'Slides Per Page', 'Slides Per Page', '每页幻灯片数'],
  ['PE.Views.HandoutMasterTab.textDate', 'Date', 'Date', '日期'],
  ['PE.Views.HandoutMasterTab.textFewSlides', 'slides', 'slides', '张幻灯片'],
  ['PE.Views.HandoutMasterTab.textFooter', 'Footer', 'Footer', '页脚'],
  ['PE.Views.HandoutMasterTab.textHeader', 'Header', 'Header', '页眉'],
  ['PE.Views.HandoutMasterTab.textLandscape', 'Landscape', 'Landscape', '横向'],
  ['PE.Views.HandoutMasterTab.textManySlides', 'slides', 'slides', '张幻灯片'],
  ['PE.Views.HandoutMasterTab.textOneSlide', 'slide', 'slide', '张幻灯片'],
  ['PE.Views.HandoutMasterTab.textPageNumber', 'Page Number', 'Page Number', '页码'],
  ['PE.Views.HandoutMasterTab.textPortrait', 'Portrait', 'Portrait', '纵向'],
  ['PE.Views.HandoutMasterTab.textSlideStructure', 'Slide structure', 'Slide structure', '幻灯片结构'],
  ['PE.Views.HandoutMasterTab.tipCloseMaster', 'Close master', 'Close master', '关闭母版'],
  ['PE.Views.HandoutMasterTab.tipHandoutOrientation', 'Handout orientation', 'Handout orientation', '讲义方位'],
  ['PE.Views.HandoutMasterTab.tipSlidesPerPage', 'Slides per page', 'Slides per page', '每页幻灯片数'],
  ['PE.Views.NotesMasterTab.capCloseMaster', 'Close Master', 'Close Master', '关闭母版'],
  ['PE.Views.NotesMasterTab.capNotesPageOrientation', 'Notes Page Orientation', 'Notes Page Orientation', '备注页方位'],
  ['PE.Views.NotesMasterTab.textBody', 'Body', 'Body', '正文'],
  ['PE.Views.NotesMasterTab.textDate', 'Date', 'Date', '日期'],
  ['PE.Views.NotesMasterTab.textFooter', 'Footer', 'Footer', '页脚'],
  ['PE.Views.NotesMasterTab.textHeader', 'Header', 'Header', '页眉'],
  ['PE.Views.NotesMasterTab.textLandscape', 'Landscape', 'Landscape', '横向'],
  ['PE.Views.NotesMasterTab.textPageNumber', 'Page Number', 'Page Number', '页码'],
  ['PE.Views.NotesMasterTab.textPortrait', 'Portrait', 'Portrait', '纵向'],
  ['PE.Views.NotesMasterTab.textSlideImage', 'Slide Image', 'Slide Image', '幻灯片图像'],
  ['PE.Views.NotesMasterTab.tipCloseMaster', 'Close master', 'Close master', '关闭母版'],
  ['PE.Views.NotesMasterTab.tipNotesPageOrientation', 'Notes page orientation', 'Notes page orientation', '备注页方位'],
  ['PE.Controllers.Main.txtAddNotes', 'Click to add notes', '单击此处添加批注', '单击此处添加备注'],
  ['PE.Views.DocumentHolder.copyHyperlinkText', 'Copy link', 'Copy link', '复制链接'],
  ['PE.Views.DocumentHolder.textConvertToShape', 'Convert to shape', 'Convert to shape', '转换为形状'],
  ['PE.Views.ImageSettings.textConvertToShape', 'Convert to shape', 'Convert to shape', '转换为形状'],
  ['PE.Views.ImageSettings.textRotate', 'Rotate', 'Rotate', '旋转'],
  ['PE.Views.ShapeSettings.textRotate', 'Rotate', 'Rotate', '旋转'],
  ['DE.Views.DocumentHolder.copyHyperlinkText', 'Copy link', 'Copy link', '复制链接'],
  ['DE.Views.DocumentHolder.textConvertToShape', 'Convert to shape', 'Convert to shape', '转换为形状'],
  ['DE.Views.ImageSettings.textConvertToShape', 'Convert to shape', 'Convert to shape', '转换为形状'],
  ['DE.Views.ImageSettings.textRotate', 'Rotate', 'Rotate', '旋转'],
  ['DE.Views.ShapeSettings.textRotate', 'Rotate', 'Rotate', '旋转'],
  ['DE.Views.DocumentHolder.textHorizontalLineSettings', 'Horizontal line settings', 'Horizontal line settings', '横线设置'],
  ['DE.Views.HorizontalLineSettings.textTitle', 'Horizontal line settings', 'Horizontal line settings', '横线设置'],
  ['DE.Views.HorizontalLineSettings.textAlignment', 'Alignment', 'Alignment', '对齐方式'],
  ['DE.Views.HorizontalLineSettings.textAlignLeft', 'Left', 'Left', '左对齐'],
  ['DE.Views.HorizontalLineSettings.textAlignCenter', 'Center', 'Center', '居中'],
  ['DE.Views.HorizontalLineSettings.textAlignRight', 'Right', 'Right', '右对齐'],
  ['DE.Views.HorizontalLineSettings.textWidth', 'Width', 'Width', '宽度'],
  ['DE.Views.HorizontalLineSettings.textHeight', 'Height', 'Height', '高度'],
  ['DE.Views.HorizontalLineSettings.textColor', 'Color', 'Color', '颜色'],
  ['DE.Views.HorizontalLineSettings.textChkColor', 'Use solid color', 'Use solid color', '使用纯色'],
  ['DE.Views.HorizontalLineSettings.textSize', 'Size', 'Size', '大小'],
  ['DE.Views.FormSettings.textSpellcheck', 'Check spelling', 'Check spelling', '拼写检查'],
  ['DE.Views.TableSettings.textSplitRow', 'Allow row to break across pages', 'Allow row to break across pages', '允许跨页断行'],
  ['Common.Controllers.PasteOptions.txtDoNotUniteList', 'New list', 'New list', '新列表'],
  ['Common.Controllers.PasteOptions.txtUniteList', 'Continue list', 'Continue list', '继续列表'],
  ['DE.Views.DocumentHolder.txtDoNotUniteList', 'New list', 'New list', '新列表'],
  ['DE.Views.DocumentHolder.txtUniteList', 'Continue list', 'Continue list', '继续列表'],
  ['Common.Views.Header.textFollow', 'Follow', 'Follow', '跟随'],
  ['Common.Views.Header.textStopFollowing', 'Stop following', 'Stop following', '停止跟随'],
  ['Common.Views.Header.textGoToUserCursor', 'Go to user cursor', 'Go to user cursor', '转到该用户的光标'],
  ['Common.Views.RoleEditDlg.textColor', 'Color', 'Color', '颜色'],
  ['Common.Views.TextInputDialog.textReadMore', 'Read more', 'Read more', '阅读更多'],
  ['Common.Views.ChartTab.textDataTable', 'Data Table', 'Data Table', '数据表'],
  ['Common.Views.ChartTab.textShowDataTable', 'Show Data Table', 'Show Data Table', '显示数据表'],
  ['Common.Views.ChartTab.textShowLegendKeys', 'Show Legend Keys', 'Show Legend Keys', '显示图例项'],
  // traditional characters left in the simplified text of labels
  ["Common.Controllers.PasteOptions.txtPasteDestFormat", "Use destination theme", "使用目标主題", "使用目标主题", ['presentationeditor']],
  ["Common.Controllers.ReviewChanges.textWord", "Word level", "字級", "字级", ['documenteditor']],
  // shared data tables: traditional characters left in the simplified text
  ["Common.UI.Themes.txtThemeSystem", "Same as system", "和系統一致", "和系统一致", ['documenteditor', 'spreadsheeteditor']],
  ["Common.Utils.ThemeColor.txtDarkYellow", "Dark yellow", "深黃色", "深黄色", ['presentationeditor', 'spreadsheeteditor']],
  ["Common.Utils.ThemeColor.txtGreen", "Green", "綠色", "绿色", ['presentationeditor']],
  ["Common.Utils.ThemeColor.txtYellow", "Yellow", "黃色", "黄色", ['documenteditor', 'spreadsheeteditor']],
  // traditional characters left in the simplified text of labels
  ["Common.Views.Comments.textResolve", "Resolve", "解決", "解决", ['presentationeditor']],
  ["Common.Views.Comments.textResolved", "Resolved", "已解決", "已解决", ['documenteditor', 'presentationeditor']],
  ["Common.Views.Header.textDownload", "Download", "Download", "下载", ['presentationeditor', 'spreadsheeteditor']],
  ["Common.Views.Header.textZoom", "Zoom", "縮放", "缩放", ['documenteditor']],
  ["Common.Views.ReviewChanges.txtCommentResolve", "Resolve", "解決", "解决", ['presentationeditor']],
  ["Common.Views.ReviewPopover.textResolve", "Resolve", "解決", "解决", ['presentationeditor']],
  ["Common.Views.SignDialog.textValid", "Valid from %1 to %2", "從％1到％2有效", "有效期从%1到%2", ['documenteditor']],
  ["Common.Views.SymbolTableDialog.textEnSpace", "En space", "半形空格", "半角空格"],
  // shared data tables: traditional characters left in the simplified text
  ["Common.define.chartData.textPoint", "XY (Scatter)", "XY散佈圖", "XY（散点图）", ['documenteditor']],
  ["Common.define.effectData.textDecayingWave", "Decaying wave", "衰減波", "衰减波", ['presentationeditor']],
  ["Common.define.smartArt.textCircleArrowProcess", "Circle arrow process", "圆形箭頭流程", "圆形箭头流程", ['documenteditor']],
  ["Common.define.smartArt.textTabbedArc", "Tabbed Arc", "帶有制表符的弧形", "带有制表符的弧形", ['presentationeditor']],
  // traditional characters left in the simplified text of labels
  ["DE.Controllers.DocProtection.txtWasUnprotected", "Document has been unprotected.", "文件已解除保護。", "文件已解除保护。"],
  ["DE.Controllers.Main.errorInconsistentExtPdf", "An error has occurred while opening the file.<br>The file content corresponds to one of the following formats: pdf/djvu/xps/oxps, but the file has the inconsistent extension: %1.", "打开文件时出错<br>文件内容对应于以下格式之一：pdf/djvu/xps/oxfs，但文件的扩展名不一致：%1。", "打开文件时出错<br>文件内容对应于以下格式之一：pdf/djvu/xps/oxps，但文件的扩展名不一致：%1。"],
  ["DE.Controllers.Main.textBuyNow", "Visit website", "瀏覽網站", "浏览网站"],
  ["DE.Controllers.Main.textTryUndoRedo", "The Undo/Redo functions are disabled for the Fast co-editing mode.<br>Click the 'Strict mode' button to switch to the Strict co-editing mode to edit the file without other users interference and send your changes only after you save them. You can switch between the co-editing modes using the editor Advanced settings.", "对于快速的协同编辑模式，取消/重做功能是禁用的。< br >单击“严格模式”按钮切换到严格co-editing模式编辑该文件没有其他用户干扰和发送您的更改只后你拯救他们。您可以使用编辑器高级设置在编辑模式之间切换。", "“撤消/恢复”功能对于“快速协同编辑”模式是禁用的<br>单击“严格模式”按钮切换到严格协同编辑模式，在不受其他用户干扰的情况下编辑文件，并仅在保存更改后发送更改。您可以使用编辑器的高级设置在协同编辑模式之间切换。"],
  ["DE.Controllers.Main.txtShape_actionButtonBackPrevious", "Back or previous button", "返回或上一步按鈕", "返回或上一步按钮"],
  ["DE.Controllers.Main.txtShape_actionButtonInformation", "Information button", "信息按鈕", "信息按钮"],
  ["DE.Controllers.Statusbar.zoomText", "Zoom {0}%", "縮放{0}%", "缩放{0}%"],
  // the equation tooltips: wrong senses and traditional characters
  ["DE.Controllers.Toolbar.txtAccent_Accent", "Acute", "急性", "尖音符"],
  ["DE.Controllers.Toolbar.txtAccent_Check", "Check", "检查", "勾号"],
  ["DE.Controllers.Toolbar.txtAccent_CurveBracketBot", "Underbrace", "底括号", "下大括号"],
  ["DE.Controllers.Toolbar.txtAccent_CurveBracketTop", "Overbrace", "大括号", "上大括号"],
  ["DE.Controllers.Toolbar.txtAccent_Custom_3", "x XOR y with overbar", "x XOR y帶有上橫線", "x 异或 y 带有上横线"],
  ["DE.Controllers.Toolbar.txtAccent_Grave", "Grave", "严重", "抑音符"],
  // traditional characters left in the simplified text of labels
  ["DE.Controllers.Toolbar.txtBracket_Line", "Vertical bars", "豎線", "竖线"],
  // the equation tooltips: wrong senses and traditional characters
  ["DE.Controllers.Toolbar.txtFunction_1_Cot", "Inverse cotangent function", "反正切函數", "反正切函数"],
  ["DE.Controllers.Toolbar.txtFunction_1_Sech", "Hyperbolic inverse secant function", "双曲反割线函数", "双曲反正割函数"],
  ["DE.Controllers.Toolbar.txtFunction_Cot", "Cotangent function", "余切函數", "余切函数"],
  ["DE.Controllers.Toolbar.txtFunction_Coth", "Hyperbolic cotangent function", "双曲正交函数", "双曲余切函数"],
  ["DE.Controllers.Toolbar.txtIntegral_dtheta", "Differential theta", "差分θ", "微分θ"],
  ["DE.Controllers.Toolbar.txtIntegral_dx", "Differential x", "差分x", "微分x"],
  ["DE.Controllers.Toolbar.txtIntegral_dy", "Differential y", "差分y", "微分y"],
  ["DE.Controllers.Toolbar.txtLargeOperator_CoProd", "Co-product", "联产品", "余积"],
  ["DE.Controllers.Toolbar.txtLargeOperator_CoProd_CenterSub", "Co-product with lower limit", "具有下限的共同产品", "带下限的余积"],
  ["DE.Controllers.Toolbar.txtLargeOperator_CoProd_CenterSubSup", "Co-product with limits", "有限制的共同产品", "带上下限的余积"],
  ["DE.Controllers.Toolbar.txtLargeOperator_CoProd_Sub", "Co-product with subscript lower limit", "具有下标下限的共同产品", "带下标下限的余积"],
  ["DE.Controllers.Toolbar.txtLargeOperator_CoProd_SubSup", "Co-product with subscript/superscript limits", "具有下标/上标限制的共同产品", "带下标/上标极限的余积"],
  ["DE.Controllers.Toolbar.txtLargeOperator_Custom_1", "Summation over k of n choose k", "k等于从0到n的提取n个的总和", "n取k（k从0到n）的求和"],
  ["DE.Controllers.Toolbar.txtLargeOperator_Custom_3", "Summation example using two indices", "总和示例使用两个索引", "使用两个下标的求和示例"],
  ["DE.Controllers.Toolbar.txtLargeOperator_Sum", "Summation", "合计", "求和"],
  ["DE.Controllers.Toolbar.txtLimitLog_Custom_1", "Limit example", "限制范例", "极限示例"],
  ["DE.Controllers.Toolbar.txtLimitLog_Custom_2", "Maximum example", "最大范例", "最大值示例"],
  ["DE.Controllers.Toolbar.txtLimitLog_Lim", "Limit", "限制", "极限"],
  ["DE.Controllers.Toolbar.txtLimitLog_Min", "Minimum", "最低限度", "最小值"],
  ["DE.Controllers.Toolbar.txtMatrix_Dots_Vertical", "Vertical dots", "垂直點", "垂直点"],
  ["DE.Controllers.Toolbar.txtMatrix_Flat_Round", "Sparse matrix in parentheses", "括号中的稀疏矩阵", "圆括号中的稀疏矩阵"],
  ["DE.Controllers.Toolbar.txtMatrix_Flat_Square", "Sparse matrix in brackets", "括号中的稀疏矩阵", "方括号中的稀疏矩阵"],
  ["DE.Controllers.Toolbar.txtOperator_Custom_1", "Yields", "產生", "产生"],
  ["DE.Controllers.Toolbar.txtOperator_Custom_2", "Delta yields", "Delta 收益", "Delta 产生"],
  ["DE.Controllers.Toolbar.txtOperator_UnitOfMeasure", "Measured by", "测量者", "计量单位"],
  ["DE.Controllers.Toolbar.txtScriptCustom_2", "e to the minus i omega t", "e 的负 i omega t 次方", "e 的负 iωt 次方"],
  // the Greek letter names and their variants on the equation toolbar
  ["DE.Controllers.Toolbar.txtSymbol_about", "Approximately", "大约", "近似于"],
  ["DE.Controllers.Toolbar.txtSymbol_additional", "Complement", "补充", "补集"],
  ["DE.Controllers.Toolbar.txtSymbol_aleph", "Alef", "Alef", "阿列夫"],
  ["DE.Controllers.Toolbar.txtSymbol_alpha", "Alpha", "Αlpha", "阿尔法"],
  ["DE.Controllers.Toolbar.txtSymbol_beta", "Beta", "测试版", "贝塔"],
  ["DE.Controllers.Toolbar.txtSymbol_beth", "Bet", "确信", "贝特"],
  ["DE.Controllers.Toolbar.txtSymbol_chi", "Chi", "Chi", "西"],
  ["DE.Controllers.Toolbar.txtSymbol_delta", "Delta", "Delta", "得尔塔"],
  ["DE.Controllers.Toolbar.txtSymbol_epsilon", "Epsilon", "Epsilon", "艾普西隆"],
  ["DE.Controllers.Toolbar.txtSymbol_eta", "Eta", "Eta", "伊塔"],
  ["DE.Controllers.Toolbar.txtSymbol_forall", "For all", "全部", "任意"],
  ["DE.Controllers.Toolbar.txtSymbol_gamma", "Gamma", "Gamma", "伽马"],
  ["DE.Controllers.Toolbar.txtSymbol_in", "Element of", "元素", "属于"],
  ["DE.Controllers.Toolbar.txtSymbol_iota", "Iota", "Iota", "约塔"],
  ["DE.Controllers.Toolbar.txtSymbol_kappa", "Kappa", "Kappa", "卡帕"],
  ["DE.Controllers.Toolbar.txtSymbol_lambda", "Lambda", "Lambda", "兰姆达"],
  ["DE.Controllers.Toolbar.txtSymbol_mu", "Mu", "Mu", "缪"],
  ["DE.Controllers.Toolbar.txtSymbol_not", "Not sign", "不签名", "非符号"],
  ["DE.Controllers.Toolbar.txtSymbol_nu", "Nu", "Nu", "纽"],
  ["DE.Controllers.Toolbar.txtSymbol_o", "Omicron", "Omicron", "奥米克戎"],
  ["DE.Controllers.Toolbar.txtSymbol_omega", "Omega", "Omega", "奥米伽"],
  ["DE.Controllers.Toolbar.txtSymbol_phi", "Phi", "Phi", "斐"],
  ["DE.Controllers.Toolbar.txtSymbol_pi", "Pi", "Pi", "派"],
  ["DE.Controllers.Toolbar.txtSymbol_psi", "Psi", "Psi", "普西"],
  ["DE.Controllers.Toolbar.txtSymbol_rho", "Rho", "Rho", "柔"],
  ["DE.Controllers.Toolbar.txtSymbol_sigma", "Sigma", "Sigma", "西格玛"],
  ["DE.Controllers.Toolbar.txtSymbol_tau", "Tau", "Tau", "陶"],
  ["DE.Controllers.Toolbar.txtSymbol_theta", "Theta", "Theta", "西塔"],
  ["DE.Controllers.Toolbar.txtSymbol_upsilon", "Upsilon", "Upsilon", "宇普西隆"],
  ["DE.Controllers.Toolbar.txtSymbol_varepsilon", "Epsilon variant", "Epsilon变体", "艾普西隆变体"],
  ["DE.Controllers.Toolbar.txtSymbol_varphi", "Phi variant", "Phi 变体", "斐变体"],
  ["DE.Controllers.Toolbar.txtSymbol_varpi", "Pi variant", "π变量", "派变体"],
  ["DE.Controllers.Toolbar.txtSymbol_varrho", "Rho variant", "Rho 变量", "柔变体"],
  ["DE.Controllers.Toolbar.txtSymbol_varsigma", "Sigma variant", "Sigma变量", "西格玛变体"],
  ["DE.Controllers.Toolbar.txtSymbol_vartheta", "Theta variant", "Theta 变量", "西塔变体"],
  // traditional characters left in the simplified text of labels
  ["DE.Controllers.Toolbar.txtSymbol_vdots", "Vertical ellipsis", "垂直省略號", "垂直省略号"],
  // the Greek letter names and their variants on the equation toolbar
  ["DE.Controllers.Toolbar.txtSymbol_xsi", "Xi", "Xi", "克西"],
  ["DE.Controllers.Toolbar.txtSymbol_zeta", "Zeta", "Zeta", "泽塔"],
  // traditional characters left in the simplified text of labels
  ["DE.Views.CompareSettingsDialog.textWord", "Word level", "字級", "字级"],
  ["DE.Views.DocumentHolder.txtScriptsBefore", "Scripts before text", "文字前的腳本", "文字前的脚本"],
  ["DE.Views.DocumentHolder.vertAlignText", "Vertical alignment", "垂直對齊", "垂直对齐"],
  ["DE.Views.FormSettings.textScale", "When to scale", "何時縮放", "何时缩放"],
  ["DE.Views.ImageSettingsAdvanced.strMargins", "Text padding", "文字內边距", "文字内边距"],
  ["DE.Views.ImageSettingsAdvanced.textWeightArrows", "Weights & Arrows", "權重與箭頭", "权重与箭头"],
  ["DE.Views.PageMarginsDialog.textInside", "Inside", "內部", "内部"],
  ["DE.Views.ParagraphSettingsAdvanced.strMargins", "Paddings", "內距", "内距"],
  ["DE.Views.PrintWithPreview.txtLandscape", "Landscape", "橫向", "横向"],
  ["DE.Views.ShapeSettings.txtWood", "Wood", "木頭", "木头"],
  ["DE.Views.SignatureSettings.txtContinueEditing", "Edit anyway", "仍要編輯", "仍要编辑"],
  ["DE.Views.SignatureSettings.txtRequestedSignatures", "This document needs to be signed.", "此文件需要簽名。", "此文件需要签名。"],
  ["DE.Views.Statusbar.tipSetLang", "Set text language", "設定文字語言", "设置文字语言"],
  ["DE.Views.Toolbar.textLandscape", "Landscape", "橫向", "横向"],
  // the Greek letter names and their variants on the equation toolbar
  ["DE.Views.Toolbar.textLetterPi", "Greek Small Letter Pi", "希腊文小字母 Pi", "希腊文小字母派"],
  // traditional characters left in the simplified text of labels
  ["DE.Views.Toolbar.textNewColor", "More colors", "更多顏色", "更多颜色"],
  ["DE.Views.Toolbar.tipControls", "Insert content controls", "插入內容控件", "插入内容控件"],
  ["DE.Views.Toolbar.tipInsertShape", "Insert shape", "插入形狀", "插入形状"],
  ["DE.Views.ViewTab.textZoom", "Zoom", "縮放", "缩放"],
  // the export-video path of the presentation
  ["PE.Controllers.LeftMenu.textExportNotSupported", "This export format is not supported by your browser.", "This export format is not supported by your browser.", "当前浏览器不支持此导出格式。"],
  ["PE.Controllers.LeftMenu.textExporting", "Exporting...", "Exporting...", "导出中..."],
  ["PE.Controllers.Main.animatedExportTextText", "Exporting...", "Exporting...", "正在导出..."],
  ["PE.Controllers.Main.animatedExportTitleText", "Exporting", "Exporting", "正在导出"],
  // traditional characters left in the simplified text of labels
  ["PE.Controllers.Main.errorAnimatedExport", "An error occurred while exporting the presentation.", "An error occurred while exporting the presentation.", "导出演示文稿时出错。"],
  // the export-video path of the presentation
  ["PE.Controllers.Main.errorAnimatedExportMemory", "There is not enough memory to complete the export.", "There is not enough memory to complete the export.", "内存不足，无法完成导出。"],
  // traditional characters left in the simplified text of labels
  ["PE.Controllers.Main.errorInconsistentExtPdf", "An error has occurred while opening the file.<br>The file content corresponds to one of the following formats: pdf/djvu/xps/oxps, but the file has the inconsistent extension: %1.", "打开文件时出错<br>文件内容对应于以下格式之一：pdf/djvu/xps/oxfs，但文件的扩展名不一致：%1。", "打开文件时出错<br>文件内容对应于以下格式之一：pdf/djvu/xps/oxps，但文件的扩展名不一致：%1。"],
  ["PE.Controllers.Main.txtShape_flowChartProcess", "Flowchart: Process", "流程圖：流程", "流程图：流程"],
  // the equation tooltips: wrong senses and traditional characters
  ["PE.Controllers.Toolbar.txtAccent_Check", "Check", "检查", "勾号"],
  ["PE.Controllers.Toolbar.txtAccent_CurveBracketBot", "Underbrace", "底括号", "下大括号"],
  ["PE.Controllers.Toolbar.txtAccent_Custom_3", "x XOR y with overbar", "x异或非y", "x 异或 y 带有上横线"],
  ["PE.Controllers.Toolbar.txtAccent_Grave", "Grave", "重音符号", "抑音符"],
  ["PE.Controllers.Toolbar.txtLargeOperator_CoProd", "Co-product", "副产品", "余积"],
  ["PE.Controllers.Toolbar.txtLargeOperator_CoProd_CenterSub", "Co-product with lower limit", "具有下限的共同产品", "带下限的余积"],
  ["PE.Controllers.Toolbar.txtLargeOperator_CoProd_CenterSubSup", "Co-product with limits", "有限制的副产品", "带上下限的余积"],
  ["PE.Controllers.Toolbar.txtLargeOperator_CoProd_Sub", "Co-product with subscript lower limit", "具有下标下限的共同产品", "带下标下限的余积"],
  ["PE.Controllers.Toolbar.txtLargeOperator_CoProd_SubSup", "Co-product with subscript/superscript limits", "具有下标/上标限制的共同产品", "带下标/上标极限的余积"],
  // the Greek letter names and their variants on the equation toolbar
  ["PE.Controllers.Toolbar.txtSymbol_chi", "Chi", "Chi", "西"],
  ["PE.Controllers.Toolbar.txtSymbol_delta", "Delta", "Delta", "得尔塔"],
  ["PE.Controllers.Toolbar.txtSymbol_eta", "Eta", "Eta", "伊塔"],
  ["PE.Controllers.Toolbar.txtSymbol_iota", "Iota", "Iota", "约塔"],
  ["PE.Controllers.Toolbar.txtSymbol_lambda", "Lambda", "Lambda", "兰姆达"],
  ["PE.Controllers.Toolbar.txtSymbol_mu", "Mu", "亩", "缪"],
  ["PE.Controllers.Toolbar.txtSymbol_not", "Not sign", "沒有签名", "非符号"],
  ["PE.Controllers.Toolbar.txtSymbol_nu", "Nu", "Nu", "纽"],
  ["PE.Controllers.Toolbar.txtSymbol_o", "Omicron", "奥米克", "奥米克戎"],
  ["PE.Controllers.Toolbar.txtSymbol_omega", "Omega", "Omega", "奥米伽"],
  ["PE.Controllers.Toolbar.txtSymbol_phi", "Phi", "Phi", "斐"],
  ["PE.Controllers.Toolbar.txtSymbol_pi", "Pi", "Pi", "派"],
  ["PE.Controllers.Toolbar.txtSymbol_sigma", "Sigma", "Sigma", "西格玛"],
  ["PE.Controllers.Toolbar.txtSymbol_tau", "Tau", "Tau", "陶"],
  ["PE.Controllers.Toolbar.txtSymbol_theta", "Theta", "Theta", "西塔"],
  ["PE.Controllers.Toolbar.txtSymbol_upsilon", "Upsilon", "Upsilon", "宇普西隆"],
  ["PE.Controllers.Toolbar.txtSymbol_varepsilon", "Epsilon variant", "Epsilon变体", "艾普西隆变体"],
  ["PE.Controllers.Toolbar.txtSymbol_varphi", "Phi variant", "Phi 变体", "斐变体"],
  ["PE.Controllers.Toolbar.txtSymbol_varpi", "Pi variant", "Pi变体", "派变体"],
  ["PE.Controllers.Toolbar.txtSymbol_varrho", "Rho variant", "Rho 变量", "柔变体"],
  ["PE.Controllers.Toolbar.txtSymbol_varsigma", "Sigma variant", "Sigma变量", "西格玛变体"],
  ["PE.Controllers.Toolbar.txtSymbol_vartheta", "Theta variant", "Theta 变量", "西塔变体"],
  ["PE.Controllers.Toolbar.txtSymbol_xsi", "Xi", "Xi", "克西"],
  // traditional characters left in the simplified text of labels
  ["PE.Views.DocumentHolder.txtChangeTheme", "Change theme", "更换主題", "更换主题"],
  ["PE.Views.DocumentHolder.txtPasteDestFormat", "Use destination theme", "套用目标主題", "应用目标主题"],
  // the export-video path of the presentation
  ["PE.Views.ExportAnimatedDialog.textAnimation", "Animation", "Animation", "动画"],
  ["PE.Views.ExportAnimatedDialog.textCancel", "Cancel", "Cancel", "取消"],
  ["PE.Views.ExportAnimatedDialog.textExport", "Export", "Export", "导出"],
  ["PE.Views.ExportAnimatedDialog.textExportRange", "Export range", "Export range", "导出范围"],
  ["PE.Views.ExportAnimatedDialog.textExtraLarge", "Extra Large (1080p)", "Extra Large (1080p)", "特大 (1080p)"],
  ["PE.Views.ExportAnimatedDialog.textFormat", "Format", "Format", "格式"],
  ["PE.Views.ExportAnimatedDialog.textFrameRate", "Frame rate", "Frame rate", "帧率"],
  ["PE.Views.ExportAnimatedDialog.textFullHD", "Full HD (1080p)", "Full HD (1080p)", "全高清 (1080p)"],
  ["PE.Views.ExportAnimatedDialog.textHD", "HD (720p)", "HD (720p)", "高清 (720p)"],
  ["PE.Views.ExportAnimatedDialog.textLarge", "Large (720p)", "Large (720p)", "大 (720p)"],
  ["PE.Views.ExportAnimatedDialog.textMedium", "Medium (480p)", "Medium (480p)", "中 (480p)"],
  ["PE.Views.ExportAnimatedDialog.textResolution", "Resolution", "Resolution", "分辨率"],
  ["PE.Views.ExportAnimatedDialog.textSmall", "Small (240p)", "Small (240p)", "小 (240p)"],
  ["PE.Views.ExportAnimatedDialog.textStandard", "Standard (480p)", "Standard (480p)", "标准 (480p)"],
  ["PE.Views.ExportAnimatedDialog.textTiming", "Timing", "Timing", "计时"],
  ["PE.Views.ExportAnimatedDialog.textTimingHint", "Seconds to spend on each slide without a set timing", "Seconds to spend on each slide without a set timing", "未设置计时的每张幻灯片停留的秒数"],
  ["PE.Views.ExportAnimatedDialog.textTransparent", "Export with transparent background", "Export with transparent background", "以透明背景导出"],
  ["PE.Views.ExportAnimatedDialog.textUltraHD", "Ultra HD (4K)", "Ultra HD (4K)", "超高清 (4K)"],
  ["PE.Views.ExportAnimatedDialog.textVideo", "Video", "Video", "视频"],
  ["PE.Views.ExportAnimatedDialog.txtAllSlides", "All slides", "All slides", "所有幻灯片"],
  ["PE.Views.ExportAnimatedDialog.txtCurrentSlide", "Current slide", "Current slide", "当前幻灯片"],
  ["PE.Views.ExportAnimatedDialog.txtCustomSlides", "Custom slides", "Custom slides", "自定义幻灯片"],
  ["PE.Views.ExportAnimatedDialog.txtRangeInvalid", "Slide number invalid", "Slide number invalid", "幻灯片编号无效"],
  ["PE.Views.ExportAnimatedDialog.txtSelectedSlides", "Selected slides", "Selected slides", "所选幻灯片"],
  ["PE.Views.FileMenu.btnExportCaption", "Export", "Export", "导出"],
  // traditional characters left in the simplified text of labels
  ["PE.Views.ImageSettings.textCropFit", "Fit", "適應大小", "适应大小"],
  ["PE.Views.ShapeSettingsAdvanced.strMargins", "Text padding", "文字內边距", "文字内边距"],
  ["PE.Views.SlideSizeSettings.strLandscape", "Landscape", "橫向", "横向"],
  ["PE.Views.SlideSizeSettings.txtB5", "B5 (ICO) Paper (176x250 mm)", "B5（ICO）纸（176x250毫米)", "B5（ICO）纸（176x250毫米）"],
  ["PE.Views.SlideSizeSettings.txtBanner", "Banner", "橫幅", "横幅"],
  ["PE.Views.SlideSizeSettings.txtLetter", "Letter Paper (8.5x11 in)", "信纸（8.5x11 英寸)", "信纸（8.5x11 英寸）"],
  ["PE.Views.TableSettings.txtTable_ThemedStyle", "Themed Style", "主題风格", "主题风格"],
  // the Greek letter names and their variants on the equation toolbar
  ["PE.Views.Toolbar.textLetterPi", "Greek Small Letter Pi", "希腊文小字母 Pi", "希腊文小字母派"],
  // the spreadsheet: messages and dialogs
  // The spreadsheet's advanced-settings pane shows "Keyboard Shortcuts / Customize" in English: the
  // package translates them under SSE.Views.FileMenuPanels.Settings.*, but its view class is called
  // MainSettingsGeneral, so the translation never reaches it. The two keys are added under the name the
  // class actually merges (the package's own zh.json gets them appended, nothing else moves).
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.strKeyboardShortcuts", "Keyboard Shortcuts", "", "键盘快捷键", ['spreadsheeteditor']],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtCustomize", "Customize", "", "自定义", ['spreadsheeteditor']],
  ["SSE.Controllers.Main.confirmXlsFormatLimit", "This workbook contains data outside the row and column limits of the XLS format (65,536 rows, 256 columns). This data will be lost when saving.", "This workbook contains data outside the row and column limits of the XLS format (65,536 rows, 256 columns). This data will be lost when saving.", "此工作簿包含的数据超出了 XLS 格式的行数和列数上限（65,536 行、256 列）。保存时这些数据将丢失。"],
  ["SSE.Controllers.Main.errorCopyRangeTooLarge", "This selected range is too large to be copied in full.<br>Only a part of it has been placed on the clipboard. Select a smaller range and try again.", "This selected range is too large to be copied in full.<br>Only a part of it has been placed on the clipboard. Select a smaller range and try again.", "选中的区域过大，无法完整复制。<br>剪贴板中只放入了其中一部分。请选择一个更小的区域，然后重试。"],
  ["SSE.Controllers.Main.errorDependentsNoFormulas", "The Trace Dependents command found no formulas that refer to the active cell.", "Trace Dependents命令未找到引用活动单元格的公式。", "“追踪从属单元格”命令未找到引用活动单元格的公式。"],
  ["SSE.Controllers.Main.errorInconsistentExtPdf", "An error has occurred while opening the file.<br>The file content corresponds to one of the following formats: pdf/djvu/xps/oxps, but the file has the inconsistent extension: %1.", "打开文件时出错<br>文件内容对应于以下格式之一：pdf/djvu/xps/oxfs，但文件的扩展名不一致：%1。", "打开文件时出错<br>文件内容对应于以下格式之一：pdf/djvu/xps/oxps，但文件的扩展名不一致：%1。"],
  ["SSE.Controllers.Main.errorPrecedentsNoValidRef", "The Trace Precedents command requires that the active cell contain a formula which includes a valid references.", "“追踪先例”命令要求活动单元格包含包含有效引用的公式。", "“追踪引用单元格”命令要求活动单元格包含带有有效引用的公式。"],
  ["SSE.Controllers.Main.txtShape_flowChartMerge", "Flowchart: Merge", "流程圖：合併", "流程图：合并"],
  ["SSE.Controllers.Main.txtShape_star4", "4-Point Star", "4 點星形", "4 点星形"],
  ["SSE.Controllers.Main.txtShape_star6", "6-Point Star", "6 點星形", "6 点星形"],
  ["SSE.Controllers.Main.txtShape_star7", "7-Point Star", "7 點星形", "7 点星形"],
  // the equation tooltips: wrong senses and traditional characters
  ["SSE.Controllers.Toolbar.txtAccent_Check", "Check", "检查", "勾号"],
  ["SSE.Controllers.Toolbar.txtAccent_CurveBracketBot", "Underbrace", "底括号", "下大括号"],
  ["SSE.Controllers.Toolbar.txtAccent_Custom_3", "x XOR y with overbar", "x异或非y", "x 异或 y 带有上横线"],
  ["SSE.Controllers.Toolbar.txtAccent_Grave", "Grave", "严重", "抑音符"],
  ["SSE.Controllers.Toolbar.txtFunction_1_Sec", "Inverse secant function", "反正割函數", "反正割函数"],
  ["SSE.Controllers.Toolbar.txtFunction_Cot", "Cotangent function", "余切函數", "余切函数"],
  ["SSE.Controllers.Toolbar.txtFunction_Csc", "Cosecant function", "余割函數", "余割函数"],
  ["SSE.Controllers.Toolbar.txtIntegral_dtheta", "Differential theta", "差分θ", "微分θ"],
  ["SSE.Controllers.Toolbar.txtIntegral_dx", "Differential x", "差分x", "微分x"],
  ["SSE.Controllers.Toolbar.txtIntegral_dy", "Differential y", "差分y", "微分y"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_CoProd", "Co-product", "联产品", "余积"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_CoProd_CenterSub", "Co-product with lower limit", "具有下限的共同产品", "带下限的余积"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_CoProd_CenterSubSup", "Co-product with limits", "有限制的共同产品", "带上下限的余积"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_CoProd_Sub", "Co-product with subscript lower limit", "具有下标下限的共同产品", "带下标下限的余积"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_CoProd_SubSup", "Co-product with subscript/superscript limits", "具有下标/上标限制的共同产品", "带下标/上标极限的余积"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_Custom_1", "Summation over k of n choose k", "求和", "n取k（k从0到n）的求和"],
  ["SSE.Controllers.Toolbar.txtLargeOperator_Custom_3", "Summation example using two indices", "使用两个索引的求和示例", "使用两个下标的求和示例"],
  ["SSE.Controllers.Toolbar.txtLimitLog_Custom_1", "Limit example", "限制范例", "极限示例"],
  ["SSE.Controllers.Toolbar.txtLimitLog_Custom_2", "Maximum example", "最大范例", "最大值示例"],
  ["SSE.Controllers.Toolbar.txtLimitLog_Lim", "Limit", "限制", "极限"],
  ["SSE.Controllers.Toolbar.txtMatrix_3_3", "3x3 empty matrix", "3x3 空矩陣", "3x3 空矩阵"],
  ["SSE.Controllers.Toolbar.txtMatrix_Flat_Round", "Sparse matrix in parentheses", "括号中的稀疏矩阵", "圆括号中的稀疏矩阵"],
  ["SSE.Controllers.Toolbar.txtMatrix_Flat_Square", "Sparse matrix in brackets", "括号中的稀疏矩阵", "方括号中的稀疏矩阵"],
  ["SSE.Controllers.Toolbar.txtOperator_Custom_1", "Yields", "收益", "产生"],
  ["SSE.Controllers.Toolbar.txtOperator_Custom_2", "Delta yields", "Delta 收益", "Delta 产生"],
  ["SSE.Controllers.Toolbar.txtOperator_UnitOfMeasure", "Measured by", "测量者", "计量单位"],
  ["SSE.Controllers.Toolbar.txtScriptCustom_2", "e to the minus i omega t", "e 的负 i omega t 次方", "e 的负 iωt 次方"],
  // the Greek letter names and their variants on the equation toolbar
  ["SSE.Controllers.Toolbar.txtSymbol_aleph", "Alef", "Alef", "阿列夫"],
  ["SSE.Controllers.Toolbar.txtSymbol_chi", "Chi", "Chi", "西"],
  ["SSE.Controllers.Toolbar.txtSymbol_delta", "Delta", "Delta", "得尔塔"],
  ["SSE.Controllers.Toolbar.txtSymbol_epsilon", "Epsilon", "Epsilon", "艾普西隆"],
  ["SSE.Controllers.Toolbar.txtSymbol_eta", "Eta", "Eta", "伊塔"],
  ["SSE.Controllers.Toolbar.txtSymbol_gamma", "Gamma", "Gamma", "伽马"],
  ["SSE.Controllers.Toolbar.txtSymbol_iota", "Iota", "Iota", "约塔"],
  ["SSE.Controllers.Toolbar.txtSymbol_kappa", "Kappa", "Kappa", "卡帕"],
  ["SSE.Controllers.Toolbar.txtSymbol_lambda", "Lambda", "Lambda", "兰姆达"],
  ["SSE.Controllers.Toolbar.txtSymbol_mu", "Mu", "Mu", "缪"],
  ["SSE.Controllers.Toolbar.txtSymbol_nu", "Nu", "Nu", "纽"],
  ["SSE.Controllers.Toolbar.txtSymbol_o", "Omicron", "Omicron", "奥米克戎"],
  ["SSE.Controllers.Toolbar.txtSymbol_omega", "Omega", "Omega", "奥米伽"],
  ["SSE.Controllers.Toolbar.txtSymbol_phi", "Phi", "Phi", "斐"],
  ["SSE.Controllers.Toolbar.txtSymbol_pi", "Pi", "Pi", "派"],
  ["SSE.Controllers.Toolbar.txtSymbol_sigma", "Sigma", "Sigma", "西格玛"],
  ["SSE.Controllers.Toolbar.txtSymbol_tau", "Tau", "Tau", "陶"],
  ["SSE.Controllers.Toolbar.txtSymbol_theta", "Theta", "Theta", "西塔"],
  ["SSE.Controllers.Toolbar.txtSymbol_upsilon", "Upsilon", "Upsilon", "宇普西隆"],
  ["SSE.Controllers.Toolbar.txtSymbol_varepsilon", "Epsilon variant", "Epsilon变体", "艾普西隆变体"],
  ["SSE.Controllers.Toolbar.txtSymbol_varphi", "Phi variant", "Phi 变体", "斐变体"],
  ["SSE.Controllers.Toolbar.txtSymbol_varpi", "Pi variant", "π变量", "派变体"],
  ["SSE.Controllers.Toolbar.txtSymbol_varrho", "Rho variant", "Rho 变量", "柔变体"],
  ["SSE.Controllers.Toolbar.txtSymbol_varsigma", "Sigma variant", "Sigma变量", "西格玛变体"],
  ["SSE.Controllers.Toolbar.txtSymbol_vartheta", "Theta variant", "Theta 变量", "西塔变体"],
  ["SSE.Controllers.Toolbar.txtSymbol_xsi", "Xi", "Xi", "克西"],
  // traditional characters left in the simplified text of labels
  ["SSE.Views.CellSettings.textRadial", "Radial", "放射狀", "放射状"],
  // the spreadsheet: messages and dialogs
  ["SSE.Views.ChartSettingsDlg.textInvalidTimeFormat", "Invalid time format. Example: ", "Invalid time format. Example: ", "时间格式无效。示例："],
  // traditional characters left in the simplified text of labels
  ["SSE.Views.DocumentHolder.txtValueFieldSettings", "Value field settings", "值字段設置", "值字段设置"],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtCs", "Czech", "捷克語", "捷克语"],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtDe", "German", "德語", "德语"],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtHu", "Hungarian", "匈牙利語", "匈牙利语"],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtSk", "Slovak", "斯洛伐克語", "斯洛伐克语"],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtStrictTip", "Use the \"Save\" button to sync the changes you and others make", "使用「儲存」按鈕同步您和其他人所做的更改", "使用“保存”按钮同步您和其他人所做的更改"],
  ["SSE.Views.FileMenuPanels.MainSettingsGeneral.txtSv", "Swedish", "瑞典語", "瑞典语"],
  ["SSE.Views.FormatRulesEditDlg.fillColor", "Fill color", "填充顏色", "填充颜色"],
  ["SSE.Views.FormatRulesEditDlg.textNewColor", "More colors", "更多顏色", "更多颜色"],
  ["SSE.Views.PrintSettings.strLandscape", "Landscape", "橫向", "横向"],
  ["SSE.Views.PrintSettings.textPageSize", "Page size", "頁面大小", "页面大小"],
  ["SSE.Views.RightMenu.txtSlicerSettings", "Slicer settings", "切片器設置", "切片器设置"],
  ["SSE.Views.ShapeSettings.textRadial", "Radial", "放射狀", "放射状"],
  ["SSE.Views.ShapeSettingsAdvanced.strMargins", "Text padding", "文字內边距", "文字内边距"],
  ["SSE.Views.Statusbar.CopyDialog.itemMoveToEnd", "(Move to end)", "（移至結尾）", "（移至结尾）"],
  ["SSE.Views.TextArtSettings.textRadial", "Radial", "放射狀", "放射状"],
  // the Greek letter names and their variants on the equation toolbar
  ["SSE.Views.Toolbar.textLetterPi", "Greek Small Letter Pi", "希腊文小字母 Pi", "希腊文小字母派"],
  // traditional characters left in the simplified text of labels
  ["SSE.Views.Toolbar.tipInsertShape", "Insert shape", "插入形狀", "插入形状"],
  ["SSE.Views.Toolbar.tipPrColor", "Fill color", "填充顏色", "填充颜色"],
  ["SSE.Views.Toolbar.txtDateTime", "Date & Time", "日期和時間", "日期和时间"],
]


const SYMBOL_RANGES: [english: string, chinese: string][] = [
  ['Basic Latin', '基本拉丁字母'],
  ['Latin 1 Supplement', '拉丁字母补充-1'],
  ['Latin Extended A', '拉丁字母扩充-A'],
  ['Latin Extended B', '拉丁字母扩充-B'],
  ['Latin Extended C', '拉丁字母扩充-C'],
  ['Latin Extended Additional', '拉丁字母扩充附加'],
  ['IPA Extensions', '国际音标扩充'],
  ['Spacing Modifier Letters', '间距修饰字母'],
  ['Combining Diacritical Marks', '组合附加符号'],
  ['Greek and Coptic', '希腊字母和科普特字母'],
  ['Greek Extended', '希腊字母扩充'],
  ['Cyrillic', '西里尔字母'],
  ['Cyrillic Supplement', '西里尔字母补充'],
  ['Armenian', '亚美尼亚字母'],
  ['Hebrew', '希伯来字母'],
  ['Arabic', '阿拉伯字母'],
  ['Arabic Supplement', '阿拉伯字母补充'],
  ['Arabic Extended A', '阿拉伯字母扩充-A'],
  ['Devanagari', '天城文'],
  ['Bengali', '孟加拉文'],
  ['Tamil', '泰米尔文'],
  ['Telugu', '泰卢固文'],
  ['Thai', '泰文'],
  ['Lao', '老挝文'],
  ['Tibetan', '藏文'],
  ['Myanmar', '缅甸文'],
  ['Georgian', '格鲁吉亚字母'],
  ['Hangul Jamo', '谚文字母'],
  ['Mongolian', '蒙古文'],
  ['Khmer', '高棉文'],
  ['General Punctuation', '常用标点符号'],
  ['Supplemental Punctuation', '补充标点'],
  ['Superscripts and Subscripts', '上标和下标'],
  ['Currency Symbols', '货币符号'],
  ['Letterlike Symbols', '类字母符号'],
  ['Number Forms', '数字形式'],
  ['Arrows', '箭头符号'],
  ['Supplemental Arrows A', '补充箭头-A'],
  ['Supplemental Arrows B', '补充箭头-B'],
  ['Mathematical Operators', '数学运算符号'],
  ['Supplemental Mathematical Operators', '补充数学运算符'],
  ['Miscellaneous Technical', '杂项技术符号'],
  ['Control Pictures', '控制图片'],
  ['Optical Character Recognition', '光学字符识别'],
  ['Enclosed Alphanumerics', '带圈字母数字'],
  ['Box Drawing', '制表符'],
  ['Block Elements', '方块元素'],
  ['Geometric Shapes', '几何图形'],
  ['Miscellaneous Symbols', '杂项符号'],
  ['Miscellaneous Symbols and Arrows', '杂项符号和箭头'],
  ['Miscellaneous Mathematical Symbols A', '杂项数学符号-A'],
  ['Miscellaneous Mathematical Symbols B', '杂项数学符号-B'],
  ['Dingbats', '装饰符号'],
  ['CJK Radicals Supplement', '中日韩部首补充'],
  ['Kangxi Radicals', '康熙部首'],
  ['CJK Symbols and Punctuation', '中日韩符号和标点'],
  ['Hiragana', '平假名'],
  ['Katakana', '片假名'],
  ['Bopomofo', '注音符号'],
  ['CJK Strokes', '中日韩笔画'],
  ['Enclosed CJK Letters and Months', '带圈中日韩字母和月份'],
  ['CJK Compatibility', '中日韩兼容字符'],
  ['CJK Unified Ideographs Extension', '中日韩统一表意文字扩充'],
  ['CJK Unified Ideographs', '中日韩统一表意文字'],
  ['Yi Syllables', '彝文音节'],
  ['Halfwidth and Fullwidth Forms', '半角和全角形式']
]

const EDITORS = ['documenteditor', 'spreadsheeteditor', 'presentationeditor']

const [apps, ...flags] = process.argv.slice(2)
if (!apps || flags.some((flag) => flag !== '--check')) {
  console.error('usage: fix-zh-labels.ts <web-apps/apps directory> [--check]')
  process.exit(2)
}
const check = flags.includes('--check')

type Labels = Record<string, string>

const english = new Map<string, Labels>()
const chinese = new Map<string, Labels>()
for (const editor of EDITORS) {
  const directory = path.join(apps, editor, 'main', 'locale')
  english.set(editor, JSON.parse(readFileSync(path.join(directory, 'en.json'), 'utf8')))
  const zhText = readFileSync(path.join(directory, 'zh.json'), 'utf8')
  const zh = JSON.parse(zhText)
  // The file is written back as the package writes it — one line, the keys in their order — which is what
  // makes a corrected file differ from the package's in the listed values and nothing else.
  if (JSON.stringify(zh) !== zhText) {
    console.error(`error: ${editor}/main/locale/zh.json is not written the way the package writes it; it would be reformatted`)
    process.exit(1)
  }
  chinese.set(editor, zh)
}

const problems: string[] = []
const missing = new Set<string>()
let changed = 0
let inPlace = 0
const corrected = new Map<string, Labels>()

for (const [key, expected, inPackage, here, scope] of ROWS) {
  let known = false
  for (const editor of scope || EDITORS) {
    const en = english.get(editor)!
    const zh = corrected.get(editor) || { ...chinese.get(editor)! }
    if (inPackage === '') {
      // A row that adds a key the package lacks: the editor's en.json must not have it either (the English
      // column is the hard-coded default of the view the key reaches, and must match if upstream adds the
      // key), and the key is appended at the end of zh.json.
      if (key in en) {
        if (en[key] !== expected) problems.push(`${editor}: ${key} appeared in the package saying "${en[key]}" in English, not "${expected}" as the table says`)
        else if (zh[key] === here) inPlace++
        else if (zh[key] === undefined) {
          zh[key] = here
          corrected.set(editor, zh)
          changed++
        } else problems.push(`${editor}: ${key} is already in the package's zh.json saying "${zh[key]}"`)
      } else if (zh[key] === here) {
        inPlace++
      } else if (zh[key] === undefined) {
        zh[key] = here
        corrected.set(editor, zh)
        changed++
        if (check) problems.push(`${editor}: ${key} is not added yet`)
      } else {
        problems.push(`${editor}: ${key} says "${zh[key]}" in the package's zh.json, not "${here}" as the table says`)
      }
      known = true
      continue
    }
    if (!(key in en)) continue
    known = true
    if (en[key] !== expected) {
      problems.push(`${editor}: ${key} says "${en[key]}" in English in the package, not "${expected}" as the table says`)
    } else if (zh[key] === here) {
      inPlace++
    } else if (zh[key] === inPackage) {
      zh[key] = here
      corrected.set(editor, zh)
      changed++
      if (check) problems.push(`${editor}: ${key} is still "${zh[key] === here ? inPackage : zh[key]}"`)
    } else {
      problems.push(`${editor}: ${key} says "${zh[key]}" in the package, not "${inPackage}" as the table says`)
    }
  }
  if (!known) missing.add(key)
}

for (const key of missing) problems.push(`${key} is in no editor of this package: the row is out of date`)

// The symbol-table dialog's Unicode range names: the package ships no Simplified Chinese translation, so
// the dropdown falls back to English. Each Chinese name is written only while its English name is still
// what the dialog source lists; a renamed range stops the run instead of silently keeping a stale name.
const symboltable = JSON.stringify(Object.fromEntries(SYMBOL_RANGES))
for (const editor of EDITORS) {
  const source = readFileSync(path.join(apps, editor, 'main', 'code.js'), 'utf8')
  for (const [name] of SYMBOL_RANGES) {
    if (!source.includes(`'${name}'`)) problems.push(`${editor}: the symbol table no longer has the Unicode range "${name}"`)
  }
  const file = path.join(apps, editor, 'main', 'resources', 'symboltable', 'zh.json')
  if (existsSync(file) && readFileSync(file, 'utf8') === symboltable) {
    inPlace++
  } else if (!check) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, symboltable)
    changed++
  } else {
    problems.push(`${editor}: main/resources/symboltable/zh.json is missing or not what this tool writes`)
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`error: ${problem}`)
  console.error('error: the Chinese labels of this package are not what tools/fix-zh-labels.ts expects')
  process.exit(1)
}
if (check) {
  console.log(`fix-zh-labels: all ${ROWS.length} rows and ${SYMBOL_RANGES.length} symbol-table names are in place`)
  process.exit(0)
}
for (const [editor, labels] of corrected) writeFileSync(path.join(apps, editor, 'main', 'locale', 'zh.json'), JSON.stringify(labels))
console.log(`fix-zh-labels: ${changed} labels corrected, ${inPlace} already in place, ${ROWS.length} rows`)
