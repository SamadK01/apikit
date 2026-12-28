import { ApiRequestConfig, ApiResponse, UploadProgress } from '../types';

export interface UploadOptions extends Partial<ApiRequestConfig> {
  onProgress?: (progress: UploadProgress) => void;
}

export function uploadFile<T = any>(
  url: string,
  formData: any,
  options: UploadOptions = {}
): { promise: Promise<ApiResponse<T>>; cancel: () => void } {
  let xhr: XMLHttpRequest | null = typeof XMLHttpRequest !== 'undefined' ? new XMLHttpRequest() : null;
  let cancelled = false;

  const cancel = () => {
    if (xhr && !cancelled) {
      cancelled = true;
      xhr.abort();
    }
  };

  const promise = new Promise<ApiResponse<T>>((resolve, reject) => {
    if (!xhr) {
      return reject({ message: 'XMLHttpRequest is not available' });
    }

    let settled = false;
    const onAbortSignal = () => {
      cancel();
      finishReject({ message: 'Upload cancelled', isNetworkError: false });
    };

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbortSignal);
    };

    const finishResolve = (value: ApiResponse<T>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (reason: any) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(reason);
    };

    xhr.open(options.method || 'POST', url);

    // Timeout
    if (options.timeout && options.timeout > 0) {
      xhr.timeout = options.timeout;
    }

    // Set custom headers (omit Content-Type for FormData so boundary is generated automatically)
    if (options.headers) {
      Object.entries(options.headers).forEach(([key, val]) => {
        if (key.toLowerCase() !== 'content-type' && val !== undefined) {
          xhr?.setRequestHeader(key, String(val));
        }
      });
    }

    // Listen to signal
    if (options.signal) {
      if (options.signal.aborted) {
        cancel();
        return finishReject({ message: 'Upload cancelled', isNetworkError: false });
      }
      options.signal.addEventListener('abort', onAbortSignal, { once: true });
    }

    // Progress listener (supports both onUploadProgress from ApiRequestConfig and onProgress)
    const progressHandler = options.onUploadProgress || options.onProgress;
    if (xhr.upload && progressHandler) {
      xhr.upload.onprogress = (event: ProgressEvent) => {
        if (event.lengthComputable && event.total > 0) {
          const percent = Math.round((event.loaded / event.total) * 100);
          progressHandler({
            loaded: event.loaded,
            total: event.total,
            percent,
          });
        }
      };
    }

    xhr.onload = () => {
      if (!xhr) return;
      const status = xhr.status;
      let data: any = xhr.response;

      // Parse JSON if possible
      try {
        if (typeof xhr.responseText === 'string' && xhr.responseText.trim()) {
          data = JSON.parse(xhr.responseText);
        } else if (xhr.responseText === '') {
          data = null;
        }
      } catch {
        data = xhr.responseText || xhr.response;
      }

      // Parse headers
      const rawHeaders = typeof xhr.getAllResponseHeaders === 'function' ? xhr.getAllResponseHeaders() || '' : '';
      const headers: Record<string, string> = {};
      rawHeaders.trim().split(/[\r\n]+/).forEach(line => {
        if (!line) return;
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) return;
        const headerName = line.slice(0, colonIdx).trim();
        const value = line.slice(colonIdx + 1).trim();
        if (headerName) headers[headerName.toLowerCase()] = value;
      });

      if (status >= 200 && status < 300) {
        finishResolve({
          data,
          status,
          headers,
          raw: xhr,
        });
      } else {
        finishReject({
          message: `Upload failed with status ${status}`,
          status,
          details: data,
          headers,
          raw: xhr,
          isUnauthorized: status === 401,
          isRateLimited: status === 429,
        });
      }
    };

    xhr.onerror = () => {
      finishReject({
        message: 'Network request failed during upload',
        isNetworkError: true,
      });
    };

    xhr.ontimeout = () => {
      finishReject({
        message: 'Upload timed out',
        isTimeout: true,
      });
    };

    xhr.onabort = () => {
      finishReject({
        message: 'Upload cancelled',
        isNetworkError: false,
      });
    };

    xhr.send(formData);
  });

  return { promise, cancel };
}
