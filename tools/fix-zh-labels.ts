// Some labels of the package's Chinese translation are wrong or were never translated: the spreadsheet's
// Sort says "分类", the presentation's View tab and its two master tabs are in English, the prompt over
// the speaker notes says "批注" (a comment). They are corrected here by key, when the files are taken from
// the package (tools/vendor-onlyoffice.sh); the package's own files are not rewritten.
//
// Usage: fix-zh-labels.ts <web-apps/apps directory> [--check]
//   Corrects the three editors' zh.json in place. They must be the package's or already corrected: a row
//   is applied only where the English is what the row translates and the Chinese is what the row says the
//   package has (or already what it says here). Anything else stops the run, so that this can never
//   overwrite a translation the package has changed since.
//   --check: changes nothing and fails if a row is not in place (the committed files are what this makes).
//
// A row is: the key, the English it translates, what the package says, and what it says here. Where the
// package has no translation, the third is the English. A key is looked for in each editor that has it.

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

type Row = [key: string, english: string, inPackage: string, here: string]

const ROWS: Row[] = [
  // The spreadsheet: Sort is 排序 everywhere else in the same file, and so is scrolling the sheet list.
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

  // The presentation: its View tab, and the two master tabs it opens. The package itself says 讲义母版 and
  // 备注母版 for the masters and 备注 for the notes elsewhere.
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

  // The document: as the spreadsheet says them (横线 is the package's own word for a horizontal line).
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

  // What the three have in common; each file has the keys of its own editor.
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

for (const [key, expected, inPackage, here] of ROWS) {
  let known = false
  for (const editor of EDITORS) {
    const en = english.get(editor)!
    if (!(key in en)) continue
    known = true
    const zh = corrected.get(editor) || { ...chinese.get(editor)! }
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
if (problems.length > 0) {
  for (const problem of problems) console.error(`error: ${problem}`)
  console.error('error: the Chinese labels of this package are not what tools/fix-zh-labels.ts expects')
  process.exit(1)
}
if (check) {
  console.log(`fix-zh-labels: all ${ROWS.length} rows are in place`)
  process.exit(0)
}
for (const [editor, labels] of corrected) writeFileSync(path.join(apps, editor, 'main', 'locale', 'zh.json'), JSON.stringify(labels))
console.log(`fix-zh-labels: ${changed} labels corrected, ${inPlace} already in place, ${ROWS.length} rows`)
