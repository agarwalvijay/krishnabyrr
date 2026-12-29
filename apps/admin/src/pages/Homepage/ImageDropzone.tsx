import { useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import toast from 'react-hot-toast';
import { api, imageUrl } from '../../lib/api';

/** Uploads at once for a saved block; for a new one, hands the file back to be uploaded after the first save. */
// ── Image Dropzone ──────────────────────────────────────────────────────────

export interface ImageDropzoneProps {
  label: string;
  currentPath?: string;
  blockId: string | null;
  field: 'image_desktop' | 'image_mobile';
  onFileReady: (file: File) => void;
  onUploaded?: (path: string) => void;
  onRemoved?: () => void;
}

export default function ImageDropzone({ label, currentPath, blockId, field, onFileReady, onUploaded, onRemoved }: ImageDropzoneProps) {
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<string | null>(() =>
    currentPath ? imageUrl(currentPath) : null
  );
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const originalPreview = currentPath ? imageUrl(currentPath) : null;

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      const file = acceptedFiles[0];
      if (!file) return;
      setPreview(URL.createObjectURL(file));
      if (blockId) {
        // Existing block: upload immediately
        setUploading(true);
        try {
          const fd = new FormData();
          fd.append('image', file);
          const res = await api.post<{ path: string }>(
            `/admin/homepage/blocks/${blockId}/image?field=${field}`,
            fd
          );
          toast.success('Image uploaded');
          queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
          onUploaded?.(res.data.path);
        } catch {
          toast.error('Image upload failed');
          setPreview(originalPreview);
        } finally {
          setUploading(false);
        }
      } else {
        // New block: stage the file for two-phase upload after save
        onFileReady(file);
      }
    },
    [blockId, field, originalPreview, queryClient, onFileReady]
  );

  const handleRemove = useCallback(async () => {
    if (!blockId) {
      setPreview(null);
      onRemoved?.();
      return;
    }
    setRemoving(true);
    try {
      await api.delete(`/admin/homepage/blocks/${blockId}/image?field=${field}`);
      setPreview(null);
      queryClient.invalidateQueries({ queryKey: ['admin-homepage-blocks'] });
      onRemoved?.();
      toast.success('Image removed');
    } catch {
      toast.error('Failed to remove image');
    } finally {
      setRemoving(false);
    }
  }, [blockId, field, queryClient, onRemoved]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'image/jpeg': [], 'image/png': [], 'image/webp': [] },
    maxSize: 5 * 1024 * 1024,
    multiple: false,
    disabled: uploading,
  });

  return (
    <div>
      <label className="block text-xs text-kb-muted mb-1">{label}</label>
      {preview ? (
        <div className="space-y-1">
          <div className="relative group">
            <img
              src={preview}
              alt=""
              className="w-full h-28 object-cover rounded-md border border-gray-200"
            />
            <div
              {...getRootProps()}
              className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-md cursor-pointer"
            >
              <input {...getInputProps()} />
              {uploading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <span className="text-white text-xs font-medium">Replace image</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleRemove}
            disabled={removing}
            className="text-xs text-red-500 hover:text-red-700 disabled:opacity-50"
          >
            {removing ? 'Removing…' : 'Remove image'}
          </button>
        </div>
      ) : (
        <div
          {...getRootProps()}
          className={[
            'border-2 border-dashed rounded-md p-4 text-center cursor-pointer transition-colors',
            isDragActive ? 'border-kb-teal bg-teal-50' : 'border-gray-200 hover:border-gray-300',
            uploading ? 'opacity-50 cursor-not-allowed' : '',
          ].join(' ')}
        >
          <input {...getInputProps()} />
          {uploading ? (
            <p className="text-xs text-kb-muted">Uploading…</p>
          ) : (
            <>
              <p className="text-xs text-kb-muted">
                {isDragActive ? 'Drop here' : 'Drop image or click to upload'}
              </p>
              <p className="text-xs text-gray-400 mt-1">JPG, PNG, WebP · max 5MB</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
