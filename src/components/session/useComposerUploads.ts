// 附件上传域（批H3 自 Composer.tsx 拆出）：点选/拖拽/粘贴三条入口共用同一条
// 「先传后绑」通道——选中即传（antd Upload 手动接管），成功进待发芯片、失败保留
// 原因提示；pendingFiles 为待发列表（发送成功才清）。DOM 与行为逐字未动。
import { App as AntApp } from 'antd';
import { useState } from 'react';
import type { ClipboardEvent, DragEvent } from 'react';
import { uploadFile, type UploadFileView } from '../../api/files';
import { errMsg } from '../../api/client';

export function useComposerUploads() {
  const { message } = AntApp.useApp();
  const [pendingFiles, setPendingFiles] = useState<UploadFileView[]>([]);
  const [uploading, setUploading] = useState(false);
  // 拖拽/粘贴上传（批次628）：日志/截图场景不必再点回形针——整块输入区可拖入，
  // 输入框可粘贴文件（图片/日志）；复用 pickOne 的单文件上传与待发芯片。
  const [dragOver, setDragOver] = useState(false);

  // antd Upload 手动上传：multiple 选择时 beforeUpload 逐文件各触发一次（携带同一
  // fileList）——此处单文件处理，杜绝整批重复上传；beforeUpload 返回 LIST_IGNORE
  // 阻断默认列表，进度走待发芯片。
  const pickOne = async (f: File) => {
    setUploading(true);
    try {
      const att = await uploadFile(f);
      setPendingFiles((prev) =>
        prev.some((p) => p.file_id === att.file_id) ? prev : [...prev, att],
      );
    } catch (e) {
      message.error(errMsg(e, `上传失败：${f.name}`));
    } finally {
      setUploading(false);
    }
  };

  // 拖拽/粘贴上传（批次628）：多文件逐个走 pickOne（与点选上传同一校验/芯片路径）。
  const uploadFiles = (files: File[]) => {
    for (const f of files) void pickOne(f);
  };
  const onDragOver = (e: DragEvent) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) {
      e.preventDefault();
      setDragOver(true);
    }
  };
  const onDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    uploadFiles(Array.from(e.dataTransfer?.files ?? []));
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      uploadFiles(files);
    }
  };

  const removeFile = (fileID: string) => {
    setPendingFiles((prev) => prev.filter((p) => p.file_id !== fileID));
  };
  const clearPendingFiles = () => setPendingFiles([]);

  return {
    pendingFiles,
    uploading,
    dragOver,
    pickOne,
    removeFile,
    clearPendingFiles,
    onDragOver,
    onDragLeave,
    onDrop,
    onPaste,
  };
}