import type {
  AssetRecord,
  EnvironmentCapabilities,
  ExportPdfOptions,
  ExportValidationReport,
  FontRecord,
  ProjectDocument,
  ProjectSummary,
} from '../types/document';

const API_BASE = '/api';

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || body.message || detail;
    } catch {
      detail = (await res.text()) || detail;
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export async function fetchCapabilities(): Promise<EnvironmentCapabilities> {
  const res = await fetch(`${API_BASE}/capabilities`);
  return handleJson<EnvironmentCapabilities>(res);
}

export async function listBackendProjects(): Promise<ProjectSummary[]> {
  const res = await fetch(`${API_BASE}/projects`);
  const data = await handleJson<{ projects: ProjectSummary[] }>(res);
  return data.projects || [];
}

export async function fetchBackendProject(projectId: string): Promise<ProjectDocument> {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}`);
  return handleJson<ProjectDocument>(res);
}

export async function saveBackendProject(project: ProjectDocument): Promise<ProjectDocument> {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  });
  return handleJson<ProjectDocument>(res);
}

export async function deleteBackendProject(projectId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to delete project (${res.status})`);
  }
}

export async function duplicateBackendProject(
  projectId: string,
  name?: string
): Promise<ProjectDocument> {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}/duplicate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return handleJson<ProjectDocument>(res);
}

export async function importDocumentFiles(
  files: File[],
  options: { projectName?: string; pagePreset?: string; runOcr?: boolean } = {}
): Promise<ProjectDocument> {
  const form = new FormData();
  for (const f of files) {
    form.append('files', f, f.name);
  }
  if (options.projectName) form.append('projectName', options.projectName);
  if (options.pagePreset) form.append('pagePreset', options.pagePreset);
  form.append('runOcr', String(options.runOcr ?? true));

  const res = await fetch(`${API_BASE}/import`, {
    method: 'POST',
    body: form,
  });
  return handleJson<ProjectDocument>(res);
}

export async function uploadProjectAsset(
  projectId: string,
  file: File,
  kind: 'image' | 'background' = 'image'
): Promise<AssetRecord> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('kind', kind);

  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}/assets`, {
    method: 'POST',
    body: form,
  });
  return handleJson<AssetRecord>(res);
}

export async function uploadProjectFont(
  projectId: string,
  file: File
): Promise<{ font: FontRecord; asset: AssetRecord }> {
  const form = new FormData();
  form.append('file', file, file.name);

  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}/fonts`, {
    method: 'POST',
    body: form,
  });
  return handleJson<{ font: FontRecord; asset: AssetRecord }>(res);
}

export async function extractBackgroundRegion(
  projectId: string,
  payload: {
    sourceAssetId: string;
    xRatio: number;
    yRatio: number;
    wRatio: number;
    hRatio: number;
    inpaintBackground: boolean;
  }
): Promise<{ regionAsset: AssetRecord; inpaintedBackgroundAsset: AssetRecord | null }> {
  const res = await fetch(
    `${API_BASE}/projects/${encodeURIComponent(projectId)}/extract-region`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  return handleJson(res);
}

export async function exportProjectPdf(
  project: ProjectDocument,
  options: ExportPdfOptions,
  inlineAssets: Record<string, string> = {}
): Promise<{ blob: Blob; validation: ExportValidationReport | null }> {
  const res = await fetch(`${API_BASE}/export/pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, options, inlineAssets }),
  });
  if (!res.ok) {
    let detail = `Export failed (${res.status})`;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  const validationHeader = res.headers.get('X-PageStudio-Validation');
  let validation: ExportValidationReport | null = null;
  if (validationHeader) {
    try {
      validation = JSON.parse(validationHeader) as ExportValidationReport;
    } catch {
      /* ignore */
    }
  }
  const blob = await res.blob();
  return { blob, validation };
}

export async function exportProjectIllustrator(
  project: ProjectDocument,
  options: ExportPdfOptions,
  inlineAssets: Record<string, string> = {}
): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`${API_BASE}/export/illustrator`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, options, inlineAssets }),
  });
  if (!res.ok) {
    let detail = `Illustrator export failed (${res.status})`;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const fallback =
    project.pages.length > 1
      ? `${project.name || 'pagestudio'}_Illustrator_SVG.zip`
      : `${project.name || 'pagestudio'}_Illustrator.svg`;
  const blob = await res.blob();
  return { blob, filename: match?.[1] || fallback };
}

export async function downloadProjectArchiveBlob(project: ProjectDocument): Promise<Blob> {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(project.id)}/archive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  });
  if (!res.ok) {
    throw new Error(`Failed to export .pagesstudio archive (${res.status})`);
  }
  return res.blob();
}

export async function importArchiveFile(file: File): Promise<ProjectDocument> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await fetch(`${API_BASE}/projects/import-archive`, {
    method: 'POST',
    body: form,
  });
  return handleJson<ProjectDocument>(res);
}
