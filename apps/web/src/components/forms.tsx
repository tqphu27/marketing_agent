'use client';

import { type UploadRequest } from '@campaign/shared';
import { Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { uploadFile } from '@/lib/api';
import { Button, ErrorText } from './ui';

export function UploadField({ label, purpose, accept, onFile, selection, hint }: {
  label: string; purpose: UploadRequest['purpose']; accept: string; onFile: (id: string) => void; selection?: string; hint: string;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File>();
  const [percentage, setPercentage] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const controller = useRef<AbortController>(null);
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!file?.type.startsWith('image/') && !file?.type.startsWith('video/')) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => () => controller.current?.abort(), []);

  async function send(next: File) {
    setFile(next);
    setName(next.name);
    setError(undefined);
    setPending(true);
    setPercentage(0);
    const upload = new AbortController();
    controller.current = upload;
    try { onFile(await uploadFile(next, purpose, setPercentage, upload.signal)); }
    catch (failure) { if (!upload.signal.aborted) setError(failure); }
    finally { setPending(false); }
  }

  return <div className="grid gap-2">
    <label htmlFor={id} className="text-sm font-semibold">{label}</label>
    <input id={id} type="file" accept={accept} disabled={pending} className="control text-sm file:mr-2 file:border-0 file:bg-transparent file:font-semibold file:text-ink"
      aria-describedby={`${id}-hint`} onChange={(event) => {
        const picked = event.currentTarget.files?.[0];
        if (picked) { onFile(''); void send(picked); }
      }} />
    <small id={`${id}-hint`} className="text-muted">{hint}</small>
    {preview && file?.type.startsWith('image/') && <img alt="Xem trước ảnh tải lên" src={preview} className="max-h-36 max-w-full rounded-md object-contain" />}
    {preview && file?.type.startsWith('video/') && <video aria-label="Xem trước video tải lên" controls src={preview} className="max-h-48 max-w-full" />}
    {pending && <div className="flex items-center gap-3">
      <progress className="h-1.5 w-full accent-primary" aria-label="Tiến độ tải tệp" value={percentage} max={100} />
      <Button onClick={() => controller.current?.abort()}>Huỷ tải</Button>
    </div>}
    {!pending && selection && <p className="text-sm text-success">Đã tải lên{name ? ` · ${name}` : ''}</p>}
    <ErrorText error={error} />
    {!!error && file && <Button className="justify-self-start" onClick={() => void send(file)}><Upload className="size-4" />Thử tải lại</Button>}
  </div>;
}

export const imageAccept = 'image/jpeg,image/png,image/webp';
export const imageHint = 'Ảnh JPEG, PNG hoặc WebP, tối đa 10 MB.';
