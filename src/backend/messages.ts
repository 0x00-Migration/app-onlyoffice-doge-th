// Every user-facing message of the backend's /api, in the language of the page that asks for it.
//
// The list page and the editors follow the system's language; the backend is told which language a
// request is for by its Accept-Language header (public/documents.js sets it). A request without the
// header — an older page, a hand-written call — is answered in the system's language, as before.
// A message is identified by a stable code and may carry parameters; the Chinese text of every code is
// exactly what the backend said about it before there were two languages.

export type Lang = 'zh' | 'en'

type Make = (params: Record<string, string> | undefined, lang: Lang) => string

const ZH: Record<string, Make> = {
  'invalid-id': () => '文档 id 不合法',
  'no-such-document': (p) => `文档不存在：${p?.id ?? ''}`,
  'document-file-missing': () => '文档文件不存在',
  'bad-kind': () => 'kind 必须是 docx、xlsx 或 pptx',
  'name-required': () => '缺少文件名',
  'file-too-large': () => '文件超过 200 MB',
  'unsupported-file-type': (p) => `不支持的文件类型，只能是 docx/doc、xlsx/xls、pptx/ppt、odt/ods/odp、rtf、txt、csv：${p?.name ?? ''}`,
  'invalid-name': () => '文件名不能为空、不能超过 200 个字符，也不能包含 \\ / : * ? " < > | 或控制字符',
  'name-taken': () => '已经有同名文档，请换一个名字',
  'body-too-large': () => '请求内容太大',
  'body-not-json': () => '请求内容不是合法的 JSON',
  'no-such-api': () => '没有这个接口',
  'method-not-allowed': () => '不支持的请求方法',
  'note-needs-origin-and-document': () => '请求里要有打开方的窗口和要打开的文档',
  'note-needs-window': () => '请求里要有被打开的窗口',
  'chart-data-needs-data': () => '请求里要有图表的数据',
  'chart-data-title': () => '图表数据',
  'document-open-elsewhere': () => '文档正在编辑或正在保存，请先关闭它的编辑器窗口，再删除',
  'editor-window-closed': () => '这个编辑器窗口已经关闭',
  'save-request-expired': () => '这个保存请求已经失效',
  'save-not-settled': (p, lang) => `文档还没有保存完成：${nested(p, lang)}`,
  'internal-error': () => '服务器内部错误',
  'session-failure': () => '上一次编辑会话没有成功保存；为避免使用旧文件，这份文档暂时不能打开或导出',
  'window-closed-before-confirm': () => '一个编辑器窗口在确认保存前关闭了',
  'session-final-save-failed': () => '编辑会话的最后保存失败了',
  'session-ended-before-confirm': () => '编辑会话在确认保存前结束了',
  'service-not-started': () => '文档服务还没有启动',
  'editor-flush-timeout': () => '等待编辑器提交修改超时',
  'save-request-timeout': () => '文档服务的保存请求超时',
  'service-save-failed': (p) => `文档服务不能保存文档（错误 ${p?.code ?? ''}）`,
  'save-state-timeout': () => '读取文档保存状态超时',
  'no-save-generation': () => '文档服务没有给出这次保存的编号',
  'save-report-timeout': () => '等待这次文档保存完成超时',
  'previous-session-timeout': () => '等待上一个编辑会话结束超时',
  'previous-session-failed': () => '上一个编辑会话没有成功保存',
}

const EN: Record<string, Make> = {
  'invalid-id': () => 'Invalid document id',
  'no-such-document': (p) => `No such document: ${p?.id ?? ''}`,
  'document-file-missing': () => 'The file of the document is missing',
  'bad-kind': () => 'kind must be docx, xlsx or pptx',
  'name-required': () => 'Missing file name',
  'file-too-large': () => 'The file is over 200 MB',
  'unsupported-file-type': (p) =>
    `Unsupported file type; only docx/doc, xlsx/xls, pptx/ppt, odt/ods/odp, rtf, txt, csv are supported: ${p?.name ?? ''}`,
  'invalid-name': () =>
    'The file name cannot be empty, cannot be longer than 200 characters, and cannot contain \\ / : * ? " < > | or control characters',
  'name-taken': () => 'A document with this name already exists; choose another',
  'body-too-large': () => 'The request is too large',
  'body-not-json': () => 'The request body is not valid JSON',
  'no-such-api': () => 'There is no such API',
  'method-not-allowed': () => 'Unsupported request method',
  'note-needs-origin-and-document': () => 'The request must name the opening window and the document to open',
  'note-needs-window': () => 'The request must name the opened window',
  'chart-data-needs-data': () => 'The request must carry the data of the chart',
  'chart-data-title': () => 'Chart data',
  'document-open-elsewhere': () => 'This document is open in an editor or being saved; close its editor window first, then delete it',
  'editor-window-closed': () => 'This editor window has already closed',
  'save-request-expired': () => 'This save request has already expired',
  'save-not-settled': (p, lang) => `The document has not finished saving: ${nested(p, lang)}`,
  'internal-error': () => 'Internal server error',
  'session-failure': () =>
    'The previous editing session did not save successfully; to avoid falling back to an older file, this document cannot be opened or exported for the moment',
  'window-closed-before-confirm': () => 'An editor window closed before confirming the save',
  'session-final-save-failed': () => 'The final save of the editing session failed',
  'session-ended-before-confirm': () => 'The editing session ended before confirming the save',
  'service-not-started': () => 'The document service has not started yet',
  'editor-flush-timeout': () => 'Timed out waiting for the editors to submit their changes',
  'save-request-timeout': () => 'The save request of the document service timed out',
  'service-save-failed': (p) => `The document service could not save the document (error ${p?.code ?? ''})`,
  'save-state-timeout': () => 'Timed out reading the save state of the document',
  'no-save-generation': () => 'The document service did not report the number of this save',
  'save-report-timeout': () => 'Timed out waiting for this save to be completed',
  'previous-session-timeout': () => 'Timed out waiting for the previous editing session to end',
  'previous-session-failed': () => 'The previous editing session did not save successfully',
}

// A message may carry the code of the message it was caused by ("文档还没有保存完成：<原因>").
function nested(p: Record<string, string> | undefined, lang: Lang): string {
  if (!p) return ''
  if (p.code && p.code in ZH) {
    let inner: Record<string, string> | undefined
    try {
      inner = p.params ? (JSON.parse(p.params) as Record<string, string>) : undefined
    } catch {
      inner = undefined
    }
    return t(lang, p.code, inner)
  }
  return p.text ?? ''
}

export function t(lang: Lang, code: string, params?: Record<string, string>): string {
  const make = (lang === 'en' ? EN : ZH)[code] ?? ZH[code]
  return make ? make(params, lang) : code
}

/** `en` unless the header names Chinese (or nothing, and the system is Chinese). */
export function langOf(acceptLanguage: string | undefined, systemIsChinese: boolean): Lang {
  if (acceptLanguage === undefined || acceptLanguage.trim() === '') return systemIsChinese ? 'zh' : 'en'
  for (const part of acceptLanguage.split(',')) {
    const tag = part.split(';')[0].trim().toLowerCase()
    if (tag === '') continue
    return tag.startsWith('zh') ? 'zh' : 'en'
  }
  return systemIsChinese ? 'zh' : 'en'
}
