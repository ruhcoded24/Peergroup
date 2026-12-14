import { getActiveFirebaseIdToken } from '../lib/firebase';
import type { HydratedWorkspacePayload } from '../server/bootstrap';
import type {
  CertificateEvaluation,
  CertificateExtractedDetails,
} from '../utils/certificateRubric';

// Held strictly in JS memory (never written to localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;

export function setSessionAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getSessionAuthToken(): string | null {
  return inMemoryAuthToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function buildAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'X-PeerGroup-Client': 'web',
    ...extra,
  };
  let token = inMemoryAuthToken;
  if (!token) {
    token = await getActiveFirebaseIdToken();
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    tokenOverride?: string;
  } = {}
): Promise<T> {
  const headers = await buildAuthHeaders(
    options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined
  );
  if (options.tokenOverride) {
    headers.Authorization = `Bearer ${options.tokenOverride}`;
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof json.error === 'string'
        ? json.error
        : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }

  return json as T;
}

export async function uploadMediaFile(
  file: File,
  kind:
    | 'avatar'
    | 'cover'
    | 'resource'
    | 'attachment'
    | 'dm-attachment'
    | 'certificate'
    | 'recording'
): Promise<{ url: string; name: string; mimeType: string; sizeBytes: number }> {
  const headers = await buildAuthHeaders();
  const formData = new FormData();
  formData.append('kind', kind);
  formData.append('file', file);

  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: formData,
  });

  const data = (await res.json()) as {
    url?: string;
    name?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };
  if (!res.ok || !data.url) {
    throw new ApiError(data.error || 'File upload failed.', res.status);
  }
  return {
    url: data.url,
    name: data.name || file.name,
    mimeType: data.mimeType || file.type,
    sizeBytes: data.sizeBytes || file.size,
  };
}

export async function fetchWorkspaceBootstrap(): Promise<HydratedWorkspacePayload> {
  return apiRequest<HydratedWorkspacePayload>('/api/bootstrap');
}

export interface CertificateEvalResponse {
  ok: boolean;
  file?: { url: string; name: string; mimeType: string; sizeBytes: number };
  extracted: CertificateExtractedDetails;
  evaluation: CertificateEvaluation;
  contentFingerprint?: string;
}

export async function evaluateCertificateWithProgress(params: {
  file: File;
  departmentOrCourse?: string;
  learnerName?: string;
  title?: string;
  issuer?: string;
  issuedDate?: string;
  durationHours?: number | null;
  certificateId?: string;
  credentialUrl?: string;
  onProgress?: (pct: number) => void;
}): Promise<CertificateEvalResponse> {
  const headers = await buildAuthHeaders();
  const formData = new FormData();
  formData.append('file', params.file);
  if (params.departmentOrCourse) formData.append('departmentOrCourse', params.departmentOrCourse);
  if (params.learnerName) formData.append('learnerName', params.learnerName);
  if (params.title) formData.append('title', params.title);
  if (params.issuer) formData.append('issuer', params.issuer);
  if (params.issuedDate) formData.append('issuedDate', params.issuedDate);
  if (params.durationHours !== undefined && params.durationHours !== null) {
    formData.append('durationHours', String(params.durationHours));
  }
  if (params.certificateId) formData.append('certificateId', params.certificateId);
  if (params.credentialUrl) formData.append('credentialUrl', params.credentialUrl);

  return new Promise<CertificateEvalResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/certificates/evaluate');
    xhr.withCredentials = true;
    for (const [key, val] of Object.entries(headers)) {
      xhr.setRequestHeader(key, val);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && params.onProgress) {
        params.onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as Partial<CertificateEvalResponse> & {
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.evaluation && parsed.extracted) {
          resolve(parsed as CertificateEvalResponse);
        } else {
          reject(
            new ApiError(
              parsed.error || 'Could not evaluate certificate. Please check the file and try again.',
              xhr.status || 500
            )
          );
        }
      } catch {
        reject(new ApiError('Invalid response from certificate evaluator.', xhr.status || 500));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error while uploading certificate.', 0));
    };

    xhr.send(formData);
  });
}

export async function reEvaluateCertificateDetails(params: {
  certId: string;
  fileUrl: string;
  fileName: string;
  mimeType: string;
  departmentOrCourse?: string;
  learnerName?: string;
  title?: string;
  issuer?: string;
  issuedDate?: string;
  durationHours?: number | null;
  certificateId?: string;
  credentialUrl?: string;
  assessmentType?: string;
}): Promise<CertificateEvalResponse> {
  return apiRequest<CertificateEvalResponse>('/api/certificates/evaluate', {
    method: 'POST',
    body: params,
  });
}

export function trackAnalyticsEvent(
  eventName: string,
  category = 'engagement',
  metadata?: Record<string, string | number>
): void {
  apiRequest('/api/analytics/event', {
    method: 'POST',
    body: { eventName, category, metadata },
  }).catch(() => {
    // Non-blocking analytics
  });
}
